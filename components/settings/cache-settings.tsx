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
            {([
                ["enabled","智能缓存优化","尽量让每次发给 AI 的开头保持一致。是否省钱取决于服务商，不会额外发请求。"],
                ["stable","固定前缀缓存标记","使用 Claude 原生接口时，给较长的固定设定加上缓存标记。服务商不支持时可以关掉。"],
                ["late","动态内容后置","尽量把时间、日程和记忆放在固定设定后面，减少开头的变化。"],
                ["followSummary","跟随记忆总结更新聊天记录","沿用记忆管理里设置的总结频率。新总结保存并带进本次对话后，少发它已概括的旧消息，保留最近至少 5 条已总结原文。"]
            ] as const).map(([k,label,hint])=>
              <label key={k} className="flex items-center justify-between gap-4 py-3"><span>{label}<small className="block mt-1 opacity-70 leading-relaxed">{hint}</small></span>
                <input className="h-5 w-5 shrink-0 accent-blue-600" type="checkbox" role="switch" disabled={k!=="enabled"&&!prefs.enabled} checked={prefs[k]} onChange={e=>update({...prefs,[k]:e.target.checked})}/></label>)}
            <label className="flex items-center justify-between py-3">时间更新间隔
              <select disabled={!prefs.enabled} value={prefs.minutes} onChange={e=>update({...prefs,minutes:Number(e.target.value)})}>
                {[1,5,10,15,20,30,60].map(n=><option key={n} value={n}>{n} 分钟</option>)}
              </select></label>
            <small>间隔越长，发给 AI 的时间变化越少。跟随总结默认关闭，开启后从新总结开始生效。没有带上总结时照常发送，仍受原有长度上限限制。手机里的聊天记录不会删除。</small>
            {error && <p role="alert">{error}</p>}
        </section>
        <section className={box}><div className="flex justify-between"><b>今日用量</b><button onClick={()=>refresh(version+1)}>刷新</button></div><Summary row={data[today]}/></section>
        <details className={box}><summary>历史统计 · 最近 30 个使用日</summary>
            {Object.keys(data).sort().reverse().map(d=><details key={d} className="py-2"><summary>{d}</summary><Summary row={data[d]}/></details>)}
        </details>
        <section className={box}><b>最近的缓存情况</b>
            <p className="py-2 text-xs">点开一条记录，看看和上次相比哪里变了。只对比同一模型、角色和来源的前 256 段。内容变化不一定导致缓存失效。未知表示没有拿到数据。</p>
            {!logs.length && <p>暂无调用日志</p>}
            {logs.slice(0,30).map(l=><details className="py-3 border-b break-words" key={l.id}>
              <summary>{new Date(l.timestamp).toLocaleString()} · {l.characterName || l.source || "请求"}</summary>
              <p>{l.model}</p><p>{diagnosis(l,logs)}</p>
              <p>{l.reasoning?.replace(/[\s\u200B-\u200D\uFEFF]/g,"") ? "已记录思考摘要" : "这条记录没有可显示的思考摘要，无法判断模型是否思考。"}</p>
              {l.cacheTrace?.some(t=>t.marker?.includes("summary-window:")) && <p>本次已带上总结，少发了 {l.cacheTrace.map(t=>t.marker?.match(/summary-window:(\d+)/)?.[1]).find(Boolean)} 条旧消息。</p>}
              <small>输入 {l.usage?.prompt_tokens??"未知"} · 读取 {l.usage?.cached_tokens??"未知"} · 写入 {l.usage?.cache_write_tokens??"未知"}</small>
            </details>)}
        </section>
    </div>;
}
