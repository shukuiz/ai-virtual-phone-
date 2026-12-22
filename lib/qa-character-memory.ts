import { loadMemoryEntries, saveMemoryEntry } from "./memory-storage";

const KEY = "ai_phone_qa_character_memory";
export type QaMemoryBinding = { characterId: string; mode: "off" | "read" | "shared" };
export function readQaMemoryBinding(): QaMemoryBinding {
    try {
        const value = JSON.parse(localStorage.getItem(KEY) || "{}");
        if (typeof value.characterId === "string" && ["read", "shared"].includes(value.mode)) return value;
    } catch { /* no stored binding */ }
    return { characterId: "", mode: "off" };
}
export function writeQaMemoryBinding(binding: QaMemoryBinding): void {
    localStorage.setItem(KEY, JSON.stringify(binding));
}
export async function readQaBoundMemories(binding: QaMemoryBinding): Promise<string> {
    if (binding.mode === "off" || !binding.characterId) return "";
    const entries = await loadMemoryEntries(binding.characterId);
    return entries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 12).map(entry => entry.content).join("\n").slice(0, 12000);
}
export async function writeQaBoundMemory(binding: QaMemoryBinding, user: string, reply: string): Promise<void> {
    if (binding.mode !== "shared" || !binding.characterId || !user.trim() || !reply.trim()) return;
    const now = new Date().toISOString();
    await saveMemoryEntry({ id: crypto.randomUUID(), characterId: binding.characterId, sourceApp: "chat", type: "long_term", content: "用户与小坊的对话：\n用户：" + user.slice(0, 1000) + "\n小坊：" + reply.slice(0, 1000), importance: 0.5, createdAt: now, updatedAt: now, metadata: { source: "qa" } });
}
