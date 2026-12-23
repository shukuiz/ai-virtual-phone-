import type { MixFilterRule } from "./types";

export function readCardRules(extensions: unknown): MixFilterRule[] {
    const list = (extensions as { regex_scripts?: unknown } | null)?.regex_scripts;
    if (!Array.isArray(list)) return [];
    const rules: MixFilterRule[] = [];
    for (const r of list) {
        if (!r || typeof r.findRegex !== "string" || !r.findRegex || r.promptOnly) continue;
        const match = r.findRegex.match(/^\/([\s\S]*)\/([gimsu]*)$/);
        const find = match?.[1] ?? r.findRegex;
        const flags = match?.[2].replace(/g/g, "") || "";
        try { new RegExp(find, flags); } catch { continue; }
        rules.push({
            mode: "display", find, flags,
            replace: typeof r.replaceString === "string" ? r.replaceString : "",
            cardName: String(r.scriptName || "未命名规则"),
            disabled: !!r.disabled,
            placement: Array.isArray(r.placement) ? r.placement.map(Number) : [2],
            minDepth: Number.isInteger(r.minDepth) ? r.minDepth : undefined,
            maxDepth: Number.isInteger(r.maxDepth) ? r.maxDepth : undefined,
        });
    }
    return rules;
}

export function visibleCardRules(rules: MixFilterRule[] | undefined, role: number, depth: number) {
    return (rules ?? []).filter(r => !r.disabled && (r.placement ?? [2]).includes(role)
        && depth >= (r.minDepth ?? 0) && (r.maxDepth == null || r.maxDepth < 0 || depth <= r.maxDepth));
}
