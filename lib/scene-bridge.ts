import { loadChatOfflineTurns } from "./chat-offline-storage";
import { loadChatSessions } from "./chat-storage";
import { findMainStorySession, loadStoryMessages } from "./story-storage";
import { defaultBridge, latestItems, sceneDefaults, sources, visibleText, type Scene } from "./scene-memory";
import type { MemoryConfig } from "./memory-types";
import type { NativeTimelineEntry, UnifiedRecentItem } from "./short-term-assembler";

export function bridgeItems(id: string, target: Scene, config: MemoryConfig, timeline: NativeTimelineEntry[]): UnifiedRecentItem[] {
    const items: UnifiedRecentItem[] = [];
    const counts = { ...sceneDefaults, ...config.bridgeCounts };
    function add(scene: Scene, timestamp: string, text: string) {
        if (!text.trim()) return;
        items.push({ kind: "event", timestamp, sourceApp: scene === "story" ? "story" : "chat",
            sourceTag: "scene_" + scene, text: "【" + sources[scene] + "】" + text });
    }
    if (target !== "chat" && config.shortTermAllowedSources?.chat !== false) {
        for (const e of latestItems(timeline.filter(e => e.sourceDetail === "direct"), counts.chat))
            add("chat", e.timestamp, e.content);
    }
    if (target !== "offline" && counts.offline && config.shortTermAllowedSources?.chat !== false) {
        const session = loadChatSessions().find(s => !s.isGroup && s.contactId === id);
        if (session) for (const turn of latestItems(loadChatOfflineTurns(session.id), counts.offline)) {
            add("offline", turn.createdAt, "用户：" + turn.userContent + "\n角色：" + visibleText(turn.assistantContent));
        }
    }
    const main = findMainStorySession(id);
    if (main && target !== "story" && counts.story && config.shortTermAllowedSources?.story !== false) {
        const rounds: {timestamp:string; text:string}[] = [];
        let pending: string[] = [];
        for (const message of loadStoryMessages(main.id)) {
            if (message.role === "system") continue;
            if (message.role === "user") pending.push("用户：" + message.rawContent);
            else {
                const body = visibleText(message.renderedContent || message.rawContent);
                if (body) rounds.push({timestamp:message.createdAt, text:[...pending, "角色：" + body].join("\n")});
                pending = [];
            }
        }
        for (const round of latestItems(rounds, counts.story)) add("story", round.timestamp, round.text);
    }
    items.sort((a,b) => a.timestamp.localeCompare(b.timestamp));
    const first = items[0];
    if (first?.kind === "event") first.text = "【当前场景：" + sources[target] + "】\n" +
        (config.bridgePrompt?.trim() || defaultBridge) + "\n" + first.text;
    return items;
}
