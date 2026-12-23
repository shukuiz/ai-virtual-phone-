"use client";
import { useState } from "react";
import { updateBookRows } from "@/lib/mixology/storage";
import { createMixId, type MixMaterial } from "@/lib/mixology/types";

export function BookShelf({items, refresh, edit}: {items: MixMaterial[]; refresh: () => void; edit: (m: MixMaterial) => void}) {
    const [query, search] = useState("");
    const [chosen, select] = useState<string[]>([]);
    const [dest, move] = useState("");
    const [batch, manage] = useState(false);
    const cards = items.filter(m => m.kind === "character");
    const groups = [...cards.map(m => ({id:m.id,name:m.name})), {id:"shared",name:"通用世界书"}, {id:"lost",name:"未分类"}, {id:"legacy",name:"从旧风味中整理"}];
    const rows = items.filter(m => m.kind === "flavor");
    function group(m: MixMaterial) {
        if (!m.book) return "legacy";
        if (!m.book.owner) return "shared";
        return cards.some(c => c.id === m.book?.owner) ? m.book.owner : "lost";
    }
    const key = query.trim().toLowerCase();
    function change(ids: string[], enabled?: boolean) {
        if (!ids.length || (enabled === undefined && !dest)) return;
        updateBookRows(ids, row => ({...row, book: {
            owner: enabled === undefined ? (dest === "shared" ? null : dest) : row.book?.owner ?? null,
            enabled: enabled ?? row.book?.enabled ?? true
        }}));
        refresh();
        if (enabled === undefined || ids.length > 1) select([]);
    }
    return <div className="mx-books">
        <style>{`
        .mx-books{padding:4px 0 100px;display:grid;gap:12px;--line:color-mix(in srgb,currentColor 10%,transparent)}
        .mx-books details,.mx-books input[type=search],.mx-books select{border:1px solid var(--line);border-radius:16px;background:color-mix(in srgb,currentColor 4%,transparent);color:inherit;min-width:0}
        .mx-books summary,.mx-books .br{display:flex;align-items:center;gap:10px;padding:10px 14px;min-height:54px}
        .mx-books summary{cursor:pointer;font-weight:600;list-style:none}
        .mx-books summary:before{content:"›";font-size:21px;opacity:.6}
        .mx-books details[open] summary:before{transform:rotate(90deg)}
        .mx-books .br{border-top:1px solid var(--line)}
        .mx-books button{background:none;border:0;color:inherit;font:inherit;padding:7px 0;cursor:pointer}
        .mx-books .grow{flex:1;text-align:left;overflow-wrap:anywhere;min-width:0}
        .mx-books small{opacity:.65;font-weight:400}
        .mx-books .actions{display:flex;gap:12px;align-items:center;flex-wrap:wrap;color:var(--mix-accent,#9582f8)}
        .mx-books input[type=search],.mx-books select{padding:12px;font-size:16px;flex:1;color:inherit}
        .mx-books input[type=checkbox]{accent-color:#8468ed;width:20px;height:20px}
        .mx-books button:disabled{opacity:.4}
        `}</style>
        <div className="actions"><input type="search" placeholder="搜索角色或条目" value={query} onChange={e=>search(e.target.value)}/>
        <button onClick={()=>{manage(!batch);select([])}}>{batch?"完成":"批量管理"}</button></div>
        {batch && <div className="actions">
            <select aria-label="移动到" value={dest} onChange={e=>move(e.target.value)}><option value="">移动到…</option>{groups.slice(0,-2).map(g=><option key={g.id} value={g.id}>{g.name}</option>)}</select>
            <button disabled={!chosen.length||!dest} onClick={()=>change(chosen)}>移动 ({chosen.length})</button>
            {chosen.length>0 && !rows.some(m=>chosen.includes(m.id)&&!m.book) && <><button onClick={()=>change(chosen,true)}>启用</button><button onClick={()=>change(chosen,false)}>停用</button></>}
        </div>}
        {groups.map(g=>{
            const list=rows.filter(m=>group(m)===g.id && (g.name+" "+m.name).toLowerCase().includes(key));
            if (!list.length && (key || g.id==="lost" || g.id==="legacy")) return null;
            const ids=list.filter(m=>!m.imported).map(m=>m.id);
            const all=ids.every(id=>chosen.includes(id));
            return <details key={g.id+":"+!!key} open={key?true:undefined}>
                <summary><span className="grow">{g.name}</span><small>{g.id==="legacy"?"":list.filter(m=>m.book?.enabled).length+"/"}{list.length}</small></summary>
                {g.id==="legacy" && <div className="br"><small>旧版没有记录来源。用批量管理选出世界书条目并移动，其他文风会留在原处。</small></div>}
                {batch && ids.length>0 && <button style={{marginLeft:14}} onClick={()=>select(all?chosen.filter(id=>!ids.includes(id)):[...new Set([...chosen,...ids])])}>{all?"取消全选":"全选本组"}</button>}
                {list.map(m=><div className="br" key={m.id}>
                    {batch && <input type="checkbox" aria-label={m.name} disabled={m.imported} checked={chosen.includes(m.id)} onChange={e=>select(e.target.checked?[...chosen,m.id]:chosen.filter(id=>id!==m.id))}/>}
                    <button className="grow" disabled={m.imported} onClick={()=>edit(m)}>{m.name}</button>
                    {m.book && !batch && <input type="checkbox" role="switch" aria-label={m.name} disabled={m.imported} checked={m.book.enabled} onChange={e=>change([m.id],e.target.checked)}/>}
                </div>)}
                {!batch && !["lost","legacy"].includes(g.id) && <button style={{margin:"6px 14px",color:"#9582f8"}} onClick={()=>edit({id:createMixId("mixmat"),kind:"flavor",name:"",content:"",createdAt:Date.now(),updatedAt:Date.now(),book:{owner:g.id==="shared"?null:g.id,enabled:true}})}>＋ 新增条目</button>}
            </details>
        })}
    </div>;
}
