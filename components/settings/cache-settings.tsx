"use client";
import { useState } from "react";
import { cacheOptions, saveCacheOptions } from "@/lib/prompt-cache";
import { days, dayKey, diagnosis, type Day } from "@/lib/cache-metrics";
import { getApiLogs,getQaApiLogs } from "@/lib/api-log-store";

function Summary({row}:{row?:Day}) {
    if(!row) return <p>暂无请求记录</p>;
    const items=[
        ["命中率",row.input ? (100*row.read/row.input).toFixed(1)+"%" : "未知"],
        ["缓存读取",row.measured ? row.read.toLocaleString() : "未知"],
        ["缓存写入",row.writes ? row.written.toLocaleString() : "未知"],
        ["未命中输入",row.measured ? (row.input-row.read).toLocaleString() : "未知"]
    ];
    return <>{items.map(([k,v])=><div key={k} className="flex justify-between py-2"><span>{k}</span><b>{v}</b></div>)}
        <small>共 {row.count} 次请求，{row.measured} 次可计算命中率，{row.writes} 次返回写入量。用量单位为 Token。</small></>;
}
export function CacheSettings(){
    const [prefs,setPrefs]=useState(cacheOptions);
    const [error,setError]=useState("");
    const [version,refresh]=useState(0);
    const data=days(),today=dayKey();
    const logs=[...getApiLogs(),...getQaApiLogs()].sort((a,b)=>b.timestamp.localeCompare(a.timestamp));
    function update(p:typeof prefs){
        try {saveCacheOptions(p);setPrefs(p);setError("");} catch {setError("本机存储不可用，未保存");}
    }
    const box="rounded-2xl p-4 bg-[var(--c-card,var(--c-surface,#fff))] text-[var(--c-text)]";
    return <div className="flex flex-col gap-4 pb-12 text-sm">
        <section className={box}>
            {([["enabled","智能缓存优化"],["stable","固定前缀缓存标记"],["late","动态内容后置"]] as const).map(([k,label])=>
              <label key={k} className="flex items-center justify-between py-3">{label}
                <input className="h-5 w-5 accent-blue-600" type="checkbox" role="switch" disabled={k!=="enabled"&&!prefs.enabled} checked={prefs[k]} onChange={e=>update({...prefs,[k]:e.target.checked})}/></label>)}
            <label className="flex items-center justify-between py-3">时间注入间隔
              <select disabled={!prefs.enabled} value={prefs.minutes} onChange={e=>update({...prefs,minutes:Number(e.target.value)})}>
                {[1,5,10,15,20,30,60].map(n=><option key={n} value={n}>{n} 分钟</option>)}
              </select></label>
            <small>当前时间按整点分段。固定前缀标记仅用于兼容的原生 Anthropic 请求。不会自动发送保温请求。</small>
            {error && <p role="alert">{error}</p>}
        </section>
        <section className={box}><div className="flex justify-between"><b>今日用量</b><button onClick={()=>refresh(version+1)}>刷新</button></div><Summary row={data[today]}/></section>
        <details className={box}><summary>历史统计 · 最近 30 个使用日</summary>
            {Object.keys(data).sort().reverse().map(d=><details key={d} className="py-2"><summary>{d}</summary><Summary row={data[d]}/></details>)}
        </details>
        <section className={box}><b>最近请求与变化分析</b>
            <p className="py-2 text-xs">按模型、角色名和来源对比前 256 段日志文本。变化位置仅作排查线索，实际命中由上游决定。</p>
            {!logs.length && <p>暂无调用日志</p>}
            {logs.slice(0,30).map(l=><details className="py-3 border-b break-words" key={l.id}>
              <summary>{new Date(l.timestamp).toLocaleString()} · {l.characterName || l.source || "请求"}</summary>
              <p>{l.model}</p><p>{diagnosis(l,logs)}</p>
              <small>输入 {l.usage?.prompt_tokens??"未知"} · 读取 {l.usage?.cached_tokens??"未知"} · 写入 {l.usage?.cache_write_tokens??"未知"}</small>
            </details>)}
        </section>
    </div>;
}
