"use client";
import { useState, useMemo } from "react";
import { Toggle } from "@/components/ui/form";
import type { MemoryConfig } from "@/lib/memory-types";
import { defaultBridge, interval, sceneDefaults, sources, sourceKeys, type Scene, type Source } from "@/lib/scene-memory";
import { pendingBySource } from "@/lib/memory-summarizer";

function Count({ value, label, placeholder, save }: {
    value?: number; label: string; placeholder: number; save: (n?: number) => void;
}) {
    return <input key={String(value)} aria-label={label} type="text" inputMode="numeric"
        className="w-16 rounded-xl bg-black/5 p-2 text-center dark:bg-white/10"
        defaultValue={value} placeholder={String(placeholder)}
        onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
        onBlur={e => {
            const raw = e.target.value.trim();
            if (!raw) return save(undefined);
            if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
                e.target.value = String(value ?? "");
                return;
            }
            e.target.value = String(Number(raw));
            save(Number(raw));
        }} />;
}

export function SceneSettings({ config, save, id, busy, summarize }: {
    config: MemoryConfig; save: (patch: Partial<MemoryConfig>) => void;
    id?: string; busy: boolean; summarize: (key: Source) => void;
}) {
    const [open, setOpen] = useState(false);
    const pending = useMemo(() => open && id && !busy ? pendingBySource(id) : null, [open, id, busy]);
    return <>
        <p className="menu-group-desc mx-2">跨应用实时上下文</p>
        <div className="menu-group">
            <div className="menu-item">
                <span className="menu-label flex-1">接续其他场景的对话</span>
                <Toggle checked={config.bridgeEnabled !== false} onChange={v => save({ bridgeEnabled:v })} />
            </div>
            {config.bridgeEnabled !== false && <>
                {(Object.keys(sceneDefaults) as Scene[]).map(key =>
                    <div className="menu-item" key={key}>
                        <span className="menu-label flex-1">{sources[key]}</span>
                        <Count label={sources[key]+"同步数量"} value={config.bridgeCounts?.[key] ?? sceneDefaults[key]}
                            placeholder={sceneDefaults[key]} save={n => save({bridgeCounts:{...config.bridgeCounts,[key]:n}})} />
                        <span>{key === "chat" ? "条" : "轮"}</span>
                    </div>)}
                <details className="px-4 py-3">
                    <summary>衔接提示词</summary>
                    <textarea aria-label="衔接提示词" rows={8} className="my-3 w-full rounded-xl bg-black/5 p-3 dark:bg-white/10"
                        value={config.bridgePrompt ?? defaultBridge} onChange={e => save({bridgePrompt:e.target.value})} />
                    <button className="text-blue-500" onClick={() => save({bridgePrompt:undefined})}>恢复默认</button>
                </details>
            </>}
        </div>
        <p className="menu-group-desc mx-2">{config.bridgeEnabled === false ? "已恢复原有短期记忆规则。" :
            "切换场景时额外带入最近原文，0 表示不带入。每轮包括双方的一次对话。数量越大，消耗的上下文越多。番外不写入。"}</p>
        <details className="menu-group" onToggle={e => setOpen(e.currentTarget.open)}>
            <summary className="px-4 py-4">分应用总结间隔</summary>
            <p className="menu-group-desc px-4">留空跟随默认间隔。关闭开关仅暂停自动总结。线下和正篇按有摘要的轮次计算。</p>
            {open && sourceKeys.map(key => {
                const rule = config.sourceRules?.[key];
                const update = (patch: typeof rule) => save({sourceRules:{...config.sourceRules,[key]:{...rule,...patch}}});
                const count = pending?.get(key)?.length ?? 0;
                return <div key={key} className="menu-item flex-wrap">
                    <div className="menu-label-group">
                        <span className="menu-label">{sources[key]}</span>
                        {id && <button className="text-left text-xs text-blue-500 disabled:opacity-50"
                            disabled={busy || !count} onClick={() => summarize(key)}>
                            {busy ? "总结中…" : count + "/" + interval(config,key) + " · 立即总结"}
                        </button>}
                    </div>
                    <Count label={sources[key]+"总结间隔"} value={rule?.interval} placeholder={config.summarizationEventInterval}
                        save={n => update({interval:n || undefined})} />
                    <span>{key === "offline" || key === "story" ? "轮" : "条"}</span>
                    <Toggle checked={rule?.enabled !== false} onChange={v => update({enabled:v})} />
                </div>;
            })}
        </details>
    </>;
}
