import { summaryRef } from "./summary-window";
// lib/memory-summarizer.ts
// Auto-summarization engine: summarizes short-term events into long-term memories.
// Trigger: every N events (configurable). Short-term events are NOT deleted after summarization.

import type { MemoryEntry } from "./memory-types";
import { DEFAULT_SUMMARIZATION_PROMPT } from "./memory-types";
import {
    loadMemoryConfig,
    loadMemoryEntries,
    saveMemoryEntry,
    deleteMemoryEntries,

    getLastSummarizedTimestamp,
    setLastSummarizedTimestamp,
    incrementCoreMemoryCounter,
} from "./memory-storage";
import { resolveAuxiliaryApiConfig } from "./settings-storage";
import { loadNativeTimeline, formatTimelineForSummarization, filterTimelineByAllowedSources } from "./short-term-assembler";
import { generateEmbedding, resolveEmbeddingModel } from "./memory-embedding";
import { simpleLLMCall } from "./api-helpers";
import { maybeRunCoreMemoryPipeline } from "./core-memory-builder";

import { interval, sourceKeys, sourceOf, sources, type Source } from "./scene-memory";
import type { NativeTimelineEntry } from "./short-term-assembler";

type SummaryOptions = { force?: boolean; sinceTimestamp?: string; source?: Source; automatic?: boolean };
const queues = new Map<string, Promise<unknown>>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

// Read the previous shared cursor only as a migration baseline. Never advance it.
function cursor(id: string, source: Source) {
    return getLastSummarizedTimestamp(id + "/" + source) ?? getLastSummarizedTimestamp(id) ?? undefined;
}

export function pendingBySource(id: string, options: SummaryOptions = {}) {
    const config = loadMemoryConfig();
    const groups = new Map<Source, NativeTimelineEntry[]>();
    const keys = options.source ? [options.source] : sourceKeys;
    const dates = new Map(keys.map(key => [key, options.force ? undefined : options.sinceTimestamp ?? cursor(id, key)]));
    const stamps = Array.from(dates.values());
    const afterTimestamp = stamps.every(Boolean) ? stamps.sort()[0] : undefined;
    const entries = filterTimelineByAllowedSources(loadNativeTimeline(id, { afterTimestamp }), config.shortTermAllowedSources);
    for (const entry of entries) {
        const source = sourceOf(entry);
        if (!dates.has(source)) continue;
        const after = dates.get(source);
        if (after && entry.timestamp <= after) continue;
        const group = groups.get(source) ?? [];
        group.push(entry);
        groups.set(source, group);
    }
    return groups;
}

// Wait for the reply bubbles to be persisted. Recount from saved events, so
// editing, retrying or deleting a turn cannot inflate an in-memory counter.
export async function maybeRunSummarization(id: string, name: string) {
    if (!loadMemoryConfig().autoSummarizeEnabled) return;
    clearTimeout(timers.get(id));
    timers.set(id, setTimeout(() => {
        timers.delete(id);
        void runSummarizationPipeline(id, name, { automatic: true })
            .catch(error => console.warn("[Memory] summary failed", error));
    }, 1200));
}

export async function runSummarizationPipeline(characterId: string, characterName: string, options: SummaryOptions = {}) {
    const previous = queues.get(characterId) ?? Promise.resolve();
    const job = previous.catch(() => undefined).then(async () => {
        const config = loadMemoryConfig();
        const failures: string[] = [];
        let saved = 0;
        for (const [source, entries] of pendingBySource(characterId, options)) {
            if (options.automatic && (!config.autoSummarizeEnabled || config.sourceRules?.[source]?.enabled === false
                || entries.length < interval(config, source))) continue;
            try {
                const result = await summarizeSource(characterId, characterName, source, entries);
                if (result.success) saved++;
                else failures.push(sources[source] + "：" + result.error);
            } catch (error) {
                failures.push(sources[source] + "：" + String(error));
            }
        }
        if (failures.length) return { success:false, error:failures.join("；") };
        return { success:saved > 0, error:saved ? undefined : "没有可总结的新记录" };
    });
    queues.set(characterId, job);
    try { return await job; }
    finally { if (queues.get(characterId) === job) queues.delete(characterId); }
}

async function summarizeSource(characterId: string, characterName: string, source: Source, allEntries: NativeTimelineEntry[]) {
    const config = loadMemoryConfig();
    // Resolve API from auxiliary binding
    const apiConfig = resolveAuxiliaryApiConfig("memorySummaryApiConfigId");
    if (!apiConfig) {
        return { success: false, error: "未配置记忆总结 API（请在绑定配置 → 辅助API绑定中设置）" };
    }

    const formatted = formatTimelineForSummarization(allEntries);
    if (!formatted) return { success: false, error: "格式化事件数据失败" };

    const { eventsText, earliest, latest } = formatted;

    // Use user-editable prompt template from config, with placeholder substitution
    const promptTemplate = config.summarizationPrompt?.trim() || DEFAULT_SUMMARIZATION_PROMPT;
    const summaryPrompt = promptTemplate
        .replace(/\{\{char\}\}/gi, characterName)
        .replace(/\{\{earliest\}\}/gi, earliest)
        .replace(/\{\{latest\}\}/gi, latest)
        .replace(/\{\{events\}\}/gi, eventsText);

    // Call LLM for summarization — compatible with all providers
    // label 用于在「底层调用大模型日志」中标识这是记忆总结调用
    const result = await simpleLLMCall(
        apiConfig,
        [{ role: "user", content: summaryPrompt }],
        { temperature: 0.3, label: `记忆总结·${characterName}·${sources[source]}` },
    );

    if (!result.content) {
        return { success: false, error: result.error || "LLM 返回了空内容" };
    }

    if (result.wasTruncated) {
        console.warn("[MemorySummarizer] Summary generation truncated:", result.finishReason);
        return { success: false, error: "记忆总结结果疑似被截断，已取消入库，请稍后重试或提高模型输出上限" };
    }

    const summary = result.content;

    // Generate embedding for the summary (only if vector recall is enabled)
    let embedding: number[] | undefined;
    const embeddingApiConfig = config.vectorRecallEnabled ? resolveAuxiliaryApiConfig("embeddingApiConfigId") : null;
    if (embeddingApiConfig && resolveEmbeddingModel(embeddingApiConfig)) {
        try {
            const emb = await generateEmbedding(summary, embeddingApiConfig);
            if (emb) embedding = emb;
        } catch { /* ignore */ }
    }

    // Determine sourceApp: use the most common source among summarized entries
    const sourceCounts = new Map<string, number>();
    for (const e of allEntries) {
        sourceCounts.set(e.sourceApp, (sourceCounts.get(e.sourceApp) || 0) + 1);
    }
    let dominantSource = "chat";
    let maxCount = 0;
    for (const [src, count] of sourceCounts) {
        if (count > maxCount) { dominantSource = src; maxCount = count; }
    }
    const sourceSessionIds = Array.from(new Set(
        allEntries
            .map(entry => entry.sessionId)
            .filter((sessionId): sessionId is string => Boolean(sessionId)),
    ));

    // Save as long-term memory
    const now = new Date().toISOString();
    const longTermEntry: MemoryEntry = {
        id: `mem_lt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId,
        sourceApp: dominantSource as MemoryEntry["sourceApp"],
        type: "long_term",
        content: summary,
        embedding,
        importance: 0.8,
        createdAt: now,
        updatedAt: now,
        metadata: {
            summarySource: source,
            ...(promptTemplate.includes("{{events}}") ? {
                summaryRefs: allEntries.flatMap(e => e.summaryRefs ?? []),
                summaryText: summaryRef({id:"",sessionId:"",role:"summary",content:summary}).signature,
            } : {}),
            summarizedEvents: allEntries.length,
            timeSpan: `${earliest} ~ ${latest}`,
            sourceSessionIds,
        },
    };
    await saveMemoryEntry(longTermEntry);

    if (latest > (cursor(characterId, source) ?? "")) setLastSummarizedTimestamp(characterId + "/" + source, latest);

    // Enforce long-term limit
    const allLongTerm = await loadMemoryEntries(characterId);
    if (allLongTerm.length > config.maxLongTermEntries) {
        const excess = allLongTerm.slice(0, allLongTerm.length - config.maxLongTermEntries);
        await deleteMemoryEntries(excess.map(e => e.id));
    }

    incrementCoreMemoryCounter(characterId);
    await maybeRunCoreMemoryPipeline(characterId, characterName);

    console.log(`[MemorySummarizer] Summarized ${allEntries.length} entries → 1 long-term memory`);
    return { success: true };
}
