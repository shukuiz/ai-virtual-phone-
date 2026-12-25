import type { MemoryConfig } from "./memory-types";
import type { NativeTimelineEntry } from "./short-term-assembler";

export const sources = {
    chat: "线上私聊", offline: "线下私聊", story: "正篇剧情", group_chat: "群聊",
    moments: "朋友圈", theater: "小剧场", game: "游戏", vn: "视觉小说", map: "地图",
    diary: "日记与便签", reading: "阅读", xiaohongshu: "小红书", interview_magazine: "访谈",
    cocreate: "共创", checkphone: "查手机", custom_app: "自定义应用",
};
export type Source = keyof typeof sources;
export const sourceKeys = Object.keys(sources) as Source[];
export const sceneDefaults = { chat: 20, offline: 5, story: 5 };
export type Scene = keyof typeof sceneDefaults;
export const defaultBridge = `以下记录来自同一段关系中不同场景的近期经历。把记录当作过去发生的事，按时间理解双方的对话、情绪、动作和约定。
自然接续尚未说完的话和未完成的事。话题已经结束时，无需强行延续。不要复述记录或解释记忆来源。
区分线上消息、线下面对面交流和正篇剧情。以当前场景和最新输入为准，不凭空补写转场，不假定双方已经见面或分开。保持自己的性格与表达习惯。`;

export function sourceOf(e: Pick<NativeTimelineEntry, "sourceApp" | "sourceDetail" | "groupSessionId">): Source {
    if (e.sourceDetail === "black_market_theater") return "theater";
    if (e.sourceApp !== "chat") return e.sourceApp;
    if (e.groupSessionId || e.sourceDetail === "group") return "group_chat";
    return e.sourceDetail === "chat_offline" ? "offline" : "chat";
}
export function interval(config: MemoryConfig, source: Source) {
    return config.sourceRules?.[source]?.interval ?? config.summarizationEventInterval;
}
export function latestItems<T>(items: T[], count: number) {
    return count > 0 ? items.slice(-count) : [];
}
export function visibleText(text: string) {
    return text.replace(/<(thinking|think|summary|details|script|style)\b[^>]*>[\s\S]*?(?:<\/\1>|$)/gi, "")
        .replace(/<[^>]+>/g, "").trim();
}
