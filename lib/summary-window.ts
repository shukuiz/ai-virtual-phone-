import { cacheOptions } from "./prompt-cache";
import type { MemoryEntry } from "./memory-types";
import type { UnifiedRecentItem } from "./short-term-assembler";

type Row = { id:string; sessionId:string; role:string; content:string; isRetracted?:boolean; userThought?:unknown; userReaction?:unknown; mediaType?:string };
export type SummaryRef = { id:string; session:string; signature:number };

// Compare original messages, before timestamps, names or prompt transforms are added.
export function summaryRef(row:Row):SummaryRef {
    const text = JSON.stringify([row.role,row.content,row.userThought,row.userReaction,row.mediaType || null,row.isRetracted === true]);
    let signature = 2166136261;
    for (let i=0;i<text.length;i++) signature = Math.imul(signature ^ text.charCodeAt(i),16777619);
    return {id:row.id, session:row.sessionId, signature:signature>>>0};
}

export type SummaryWindow = { ids:Set<string>; required:string[] };
export function summaryWindow(memories:MemoryEntry[] | null, rows:Row[], source:string):SummaryWindow | undefined {
    const prefs = cacheOptions();
    if (!prefs.enabled || !prefs.followSummary || !memories?.length || rows.length <= 5) return;
    const byId = new Map(rows.map(row=>[row.id,row]));
    const covered = new Map<string,string>();
    for (const memory of memories) {
        const refs = memory.metadata?.summaryRefs as SummaryRef[] | undefined;
        if (memory.metadata?.summarySource !== source || !memory.content.trim() || !Array.isArray(refs) || !refs.length) continue;
        if (memory.metadata.summaryText !== summaryRef({id:"",sessionId:"",role:"summary",content:memory.content}).signature) continue;
        // Never infer coverage from a timestamp. Missing, edited, or recalled messages
        // invalidate the whole batch. Mixed group sessions cannot trim each other.
        if (!refs.every(ref=>{
            const row = byId.get(ref?.id);
            return row && !row.isRetracted && row.sessionId === ref.session && summaryRef(row).signature === ref.signature;
        })) continue;
        for (const ref of refs) covered.set(ref.id,memory.content.trim());
    }
    const eligible = rows.filter(r=>covered.has(r.id));
    const cut = eligible.slice(0,-5);
    if (cut.at(-1)?.id.endsWith("_user") && eligible.at(-5)?.id.endsWith("_assistant")) cut.pop();
    if (!cut.length) return;
    return { ids:new Set(cut.map(r=>r.id)), required:[...new Set(cut.map(r=>covered.get(r.id)!))] };
}

// Filter only the chronological view. Leave the source array, history indices,
// world-book activation, and the existing token budget untouched.
export function applySummaryWindow<T extends {
    history:{id:string}[]; unifiedRecentItems?:UnifiedRecentItem[]; summaryWindow?:SummaryWindow;
}, R extends {content:unknown; _debugMeta?:{marker?:string}}[]>(input:T, assemble:(args:T)=>R):R {
    const window = input.summaryWindow;
    const items = input.unifiedRecentItems;
    if (!window || !items?.length) return assemble(input);
    const kept = items.filter(item=>item.kind!=="history" || !window.ids.has(input.history[item.historyIndex]?.id));
    if (kept.length===items.length || !kept.some(i=>i.kind==="history")) return assemble(input);
    const result = assemble({...input,unifiedRecentItems:kept});
    // The preset or a regex may have suppressed a retrieved memory.
    if (!window.required.every(text=>result.some(m=>typeof m.content==="string" && m.content.includes(text)))) {
        return assemble(input);
    }
    const first = result[0];
    first._debugMeta = {...first._debugMeta, marker:(first._debugMeta?.marker ?? "") + " | summary-window:" + (items.length-kept.length)};
    return result;
}
