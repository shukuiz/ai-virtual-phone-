export const defaults = { stickers: 5, faces: 5, budget: 300 };
export const reactionKey = "float.reactions.v1";
export function preferences() {
    try {
        const saved = JSON.parse(localStorage.getItem(reactionKey) || "{}");
        const result = { ...defaults };
        for (const key of Object.keys(result) as (keyof typeof result)[]) {
            if (Number.isInteger(saved[key]))
                result[key] = Math.max(0, Math.min(key === "budget" ? 1000 : 10, saved[key]));
        }
        return result;
    } catch {
        return defaults;
    }
}

const moods = [
    "哭泣 难过 委屈 哭 伤心 难受 抱抱 安慰 摸摸 不开心",
    "开心 哈哈 高兴 快乐 嘻嘻 笑 微笑",
    "生气 气死 愤怒 哼 烦",
    "喜欢 想你 爱你 亲亲 贴贴 害羞",
    "困倦 睡觉 晚安 困 睡",
    "加油 应援 打气 考试",
    "吃东西 饿 好吃 吃饭",
    "惊讶 震惊 天啊",
    "可爱 萌 撒娇 软萌",
].map((row) => row.split(" "));

export function recall(
    text: string,
    recent: string,
    entries: { owner: string; name: string }[],
    groups: Record<string, string[]>,
    limits = preferences(),
) {
    const query = text.slice(-500).toLowerCase().replaceAll("不开心", "难过");
    const hits = moods.filter((words) => words.some((w) => query.includes(w)));
    const score = (name: string) => {
        if (!name || /[\[\]\r\n{}]/.test(name)) return 0;
        if (query.includes(name.toLowerCase())) return 3;
        if (hits.some((words) => words.some((w) => name.includes(w)))) return 2;
        return name.match(/[\p{L}]{2}/gu)?.some((w) => query.includes(w)) ? 1 : 0;
    };
    const ranked = entries
        .map((item) => ({ ...item, rank: score(item.name) * (recent.includes(item.name) ? 1 : 4) }))
        .filter((item) => item.rank)
        .sort((a, b) => b.rank - a.rank);
    const faces = Object.entries(groups)
        .filter(([key]) => score(key))
        .flatMap(([, values]) => values)
        .filter((face) => !recent.includes(face));
    // UTF-8 bytes conservatively bound byte-level tokenizers, including punctuation.
    const encoder = new TextEncoder();
    const stickers: string[] = [],
        selected: string[] = [];
    const render = () =>
        [
            stickers.length ? "可选表情包（仅限对应角色）：" + stickers.join("，") : "",
            selected.length ? "可选颜文字：" + selected.join(" ") : "",
        ]
            .filter(Boolean)
            .join("\n");
    function add(list: string[], value: string) {
        if (!value || list.includes(value)) return;
        list.push(value);
        if (encoder.encode(render()).length > limits.budget) list.pop();
    }
    for (let i = 0; i < Math.max(ranked.length, faces.length); i++) {
        if (stickers.length >= limits.stickers && selected.length >= limits.faces) break;
        const item = ranked[i];
        if (item && stickers.length < limits.stickers && !/[\r\n{}]/.test(item.owner))
            add(stickers, item.owner ? item.owner + "：" + item.name : item.name);
        if (faces[i] && selected.length < limits.faces) add(selected, faces[i]);
    }
    return render();
}

export async function descriptionKey(src: string) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(src));
    return "float.caption." + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}
