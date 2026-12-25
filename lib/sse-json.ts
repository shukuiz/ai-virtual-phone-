// ── 容错 SSE-JSON 解析器 ─────────────────────────────
// 非规范中转站会把超长 JSON data 行从中间冲刷切开（典型症状：JSON Parse error:
// Unterminated string），甚至在断口处插入空行使其被切成两个"事件"。
// 这里做碎片重组：解析失败的记录先暂存（carry），与后续片段直接拼接再试；
// 拼接后仍失败但新片段自身可解析时，判定旧暂存为垃圾（keepalive 等）丢弃。
// 三条流式路径（主聊天文本流 / 原生工具流 / 工坊文本流）共用。

const MAX_CARRY_CHARS = 8_000_000;

export type SseJsonParser = {
    /** 喂入一个完整 SSE 事件的文本（已按空行切分），返回解析出的 JSON 值列表 */
    pushEvent: (eventText: string) => unknown[];
    /** 流结束：清算残留暂存（可解析则返回，否则丢弃） */
    flush: () => unknown[];
};

export function createSseJsonParser(strict = false): SseJsonParser {
    let carry = "";

    const tryParse = (text: string): { ok: true; value: unknown } | { ok: false } => {
        try {
            return { ok: true, value: JSON.parse(text) as unknown };
        } catch {
            return { ok: false };
        }
    };

    const consumeRecord = (record: string, out: unknown[]): void => {
        if (!record || record === "[DONE]") {
            if (strict && carry && record === "[DONE]") throw new Error("流式回复数据不完整。");
            if (record === "[DONE]") carry = "";
            return;
        }
        if (carry) {
            const joined = tryParse(carry + record);
            if (joined.ok) {
                carry = "";
                out.push(joined.value);
                return;
            }
            const alone = tryParse(record);
            if (alone.ok) {
                if (strict) throw new Error("流式回复数据损坏。");
                // 新片段自身完整：旧暂存是拼不回去的垃圾，丢弃止损
                carry = "";
                out.push(alone.value);
                return;
            }
            if (strict && carry.length + record.length > MAX_CARRY_CHARS) throw new Error("流式片段过长。");
            carry = carry.length + record.length > MAX_CARRY_CHARS ? "" : carry + record;
            return;
        }
        const alone = tryParse(record);
        if (alone.ok) {
            out.push(alone.value);
            return;
        }
        if (strict && record.length > MAX_CARRY_CHARS) throw new Error("流式片段过长。");
        carry = record.length > MAX_CARRY_CHARS ? "" : record;
    };

    return {
        pushEvent(eventText: string): unknown[] {
            const out: unknown[] = [];
            const records: string[] = [];
            for (const line of eventText.split("\n")) {
                if (line.startsWith("data:")) {
                    // SSE 规范：冒号后至多一个空格是分隔符；不能用 trim，
                    // 否则会破坏被切开的 JSON 字符串里的边界空格
                    records.push(line.slice(5).replace(/^ /, ""));
                } else if (/^(event:|id:|retry:|:)/.test(line)) {
                    continue; // SSE 字段/注释行（keepalive）
                } else if (line) {
                    // 无 data: 前缀的裸行：中转把长行切开产生的延续片段
                    if (records.length > 0) records[records.length - 1] += line;
                    else records.push(line);
                }
            }
            for (const record of records) consumeRecord(record, out);
            return out;
        },
        flush(): unknown[] {
            if (!carry) return [];
            const last = tryParse(carry);
            if (strict && !last.ok) throw new Error("流式回复数据不完整。");
            carry = "";
            return last.ok ? [last.value] : [];
        },
    };
}

// Some OpenAI-compatible relays ignore stream=false and even mislabel the
// content type. Consume the original response exactly once, never retry a POST.
type ChatFragment = {
    content?: string | { text?: string }[];
    reasoning_content?: string;
    reasoning?: string;
    thinking?: string;
    tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[];
};
type ChatFrame = {
    error?: unknown;
    usage?: Record<string, unknown>;
    choices?: { index?: number; delta?: ChatFragment; message?: ChatFragment; text?: string; finish_reason?: string }[];
};

export async function readChatResponse(response: Response, kind: string): Promise<Record<string, unknown>> {
    const body = (await response.text()).trim();
    if (!body) throw new Error("接口返回了空内容，请先检查用量再重试。");
    if (body.startsWith("<")) throw new Error("接口返回了网页，请检查 API 地址或中转站状态。");
    if (kind !== "openai-compatible" || !/^(?:data:|event:|id:|retry:|:)/m.test(body)) {
        try {
            const json = JSON.parse(body);
            if (json && typeof json === "object") return json;
        } catch { /* Never echo private response contents in diagnostics. */ }
        throw new Error("接口返回的 JSON 不完整或格式异常，请检查中转站。");
    }

    const parser = createSseJsonParser(true);
    const tools = new Map<number, { id: string; type: string; function: { name: string; arguments: string } }>();
    let content = "", reasoning = "", finish: string | undefined;
    let usage: Record<string, unknown> | undefined;
    let done = false;
    function append(frame: ChatFrame) {
        if (frame?.error) throw new Error("中转站在流式回复中返回了错误。");
        if (frame?.usage) usage = { ...usage, ...frame.usage };
        const choice = frame?.choices?.find(c => !c.index);
        if (!choice) return;
        finish = choice.finish_reason || finish;
        const part = choice.delta ?? choice.message;
        const text = part?.content ?? choice.text ?? "";
        content += Array.isArray(text) ? text.map(p => p.text ?? "").join("") : text;
        reasoning += part?.reasoning_content ?? part?.reasoning ?? part?.thinking ?? "";
        part?.tool_calls?.forEach((call, position) => {
            const index = call.index ?? position;
            const tool = tools.get(index) ?? { id: "", type: "function", function: { name: "", arguments: "" } };
            if (call.id) tool.id = call.id;
            tool.function.name += call.function?.name ?? "";
            tool.function.arguments += call.function?.arguments ?? "";
            tools.set(index, tool);
        });
    }
    for (const event of body.replace(/\r\n?/g, "\n").split("\n\n")) {
        for (const frame of parser.pushEvent(event)) append(frame as ChatFrame);
        if (/^data:\s*\[DONE\]\s*$/m.test(event)) { done = true; break; }
    }
    for (const frame of parser.flush()) append(frame as ChatFrame);
    if (!content && !reasoning && !tools.size) throw new Error("流式回复中没有可读取的消息或工具调用。");
    const calls = [...tools].sort(([a], [b]) => a - b).map(([, tool]) => tool);
    if (calls.length && ((!done && !finish) || finish === "length" || calls.some(t => !t.function.name))) {
        throw new Error("工具调用未完整接收，已停止执行。");
    }
    const message = { role: "assistant", content, reasoning_content: reasoning, tool_calls: calls };
    return { choices: [{ index: 0, message, finish_reason: finish }], usage };
}
