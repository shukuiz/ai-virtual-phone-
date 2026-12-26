import { kvGet, kvSet } from "./kv-db";
import {
    createStickerPack,
    loadStickerPacks,
    writePacks,
    getPackAssignments,
    togglePackAssignment,
} from "./custom-sticker-storage";
import { allowed, frequency, preferences, recall } from "./reaction-recall";
import type { ChatMessage } from "./chat-storage";
import faces from "@/data/kaomoji.json";
export const options = {
    learn: false,
    notice: false,
    imitate: false,
    stickers: "自然",
    faces: "自然",
    style: "自由发挥",
    cooldown: 5,
    preferred: "",
};
export function policy(id: string): typeof options {
    try {
        return { ...options, ...JSON.parse(kvGet("float.sticker.policy." + id) || "{}") };
    } catch {
        return options;
    }
}
export function setPolicy(id: string, p: typeof options) {
    kvSet("float.sticker.policy." + id, JSON.stringify(p));
}
export const reports = new Map<string, string>();
function source(msg?: ChatMessage, id?: string) {
    if (msg?.role !== "user" || msg.mediaType !== "sticker" || !msg.mediaData?.stickerItemId) return;
    const pack = loadStickerPacks().find((p) => p.stickers.some((s) => s.id === msg.mediaData?.stickerItemId));
    if (
        !pack ||
        pack.noLearn ||
        pack.access === "private" ||
        pack.access === "role" ||
        (!pack.access && !getPackAssignments(pack.id).length)
    )
        return;
    if (id && !allowed(pack.access, getPackAssignments(pack.id).includes(id))) return;
    return pack;
}
export function candidates(members: { id: string; name: string }[], history: ChatMessage[]) {
    const last = history.at(-1);
    if (!last) return "";
    const query = last.mediaType === "sticker" ? last.mediaData?.label || "" : last.content;
    const packs = loadStickerPacks().map((p) => ({ ...p, assigned: getPackAssignments(p.id) }));

    const limits = preferences();
    let count = 0,
        faceCount = 0,
        output = "";
    const bytes = (str: string) => new TextEncoder().encode(str).length;
    for (const member of members) {
        const id = member.id,
            p = policy(id),
            seed = id + last.id;
        const recent = history
            .slice(-1 - p.cooldown, -1)
            .map((x) => x.mediaData?.label || x.content)
            .join("\n");
        const favorites = new Set(
            p.imitate
                ? history
                      .slice(-80)
                      .filter((x) => x.role === "user")
                      .map((x) => x.mediaData?.label)
                : [],
        );
        const entries = packs
            .filter((pack) => allowed(pack.access, pack.assigned.includes(id)))
            .flatMap((pack) =>
                pack.stickers
                    .filter((s) => !recent.includes(s.name) && !/[\[\]{}\r\n]/.test(s.name))
                    .map((s) => ({
                        name: s.name,
                        tags: s.tags,
                        owner: "",
                        boost: 1 + Number(p.preferred === pack.id) + Number(favorites.has(s.name)),
                    })),
            );
        const prefix = members.length > 1 ? member.name + "：" : "";
        const learn =
            p.learn &&
            source(last, id) &&
            !packs.some(
                (x) => x.learnedBy === id && x.stickers.some((s) => s.sourceId === last.mediaData?.stickerItemId),
            )
                ? "喜欢用户刚发的表情包可在回复末尾加[收藏此表情]。"
                : "";
        const style = p.style === "自由发挥" ? "" : "表情" + p.style + "。";
        const budget = limits.budget - bytes(output + prefix + learn + style + "\n\n");
        const result = recall(query, recent, entries, faces, {
            budget,
            stickers: frequency(p.stickers, seed + "s") ? limits.stickers - count : 0,
            faces: frequency(p.faces, seed + "f") ? limits.faces - faceCount : 0,
        });
        const line = prefix + (result ? style + result + "\n" : "") + learn;
        if ((result || learn) && bytes(output + line + "\n") <= limits.budget) {
            output += line + "\n";
            count += result.match(/可选表情包（仅限对应角色）：([^\n]+)/)?.[1].split("，").length || 0;
            faceCount += result.match(/可选颜文字：([^\n]+)/)?.[1].split(" ").length || 0;
            reports.set(
                id,
                line +
                    "\n候选预算占用 ≤ " +
                    bytes(line) +
                    " tk（按字节保守估算）\n" +
                    entries
                        .filter((e) => result.includes(e.name))
                        .slice(0, 10)
                        .map(
                            (e) =>
                                e.name +
                                " · " +
                                (query.includes(e.name) ? "名称匹配" : "情绪或关键词") +
                                (e.boost > 1 ? " · 偏好加权" : ""),
                        )
                        .join("\n"),
            );
        } else reports.set(id, "本轮无候选，可能因语境、频率、冷却或预算过滤。");
    }
    return output.trim();
}
export function consume(text: string, id: string, msg?: ChatMessage) {
    if (!text.includes("[收藏此表情]")) return text;
    const clean = text.replaceAll("[收藏此表情]", "").trim();
    try {
        const p = policy(id),
            pack = source(msg, id);
        const item = pack?.stickers.find((x) => x.id === msg?.mediaData?.stickerItemId);
        if (!p.learn || !item || !clean) return clean;
        let packs = loadStickerPacks(),
            dest = packs.find((x) => x.learnedBy === id);
        if (!dest) {
            const created = createStickerPack("偷来的表情包");
            togglePackAssignment(created.id, id);
            packs = loadStickerPacks();
            dest = packs.find((x) => x.id === created.id)!;
            dest.learnedBy = id;
            dest.access = "role";
            dest.noLearn = true;
        }
        if (dest.stickers.some((s) => s.sourceId === item.id)) return clean;
        dest.stickers.push({ ...item, id: crypto.randomUUID(), sourceId: item.id });
        writePacks(packs);
        if (p.notice) window.dispatchEvent(new Event("float-sticker-learned"));
    } catch {
        /* Storage failure must not interrupt a reply. */
    }
    return clean;
}
