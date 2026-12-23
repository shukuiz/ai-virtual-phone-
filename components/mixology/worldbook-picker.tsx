"use client";

import { useState } from "react";
import { BookOpen, X } from "lucide-react";
import { mixEntryFor, mixSlotEntries, mixSlotFirstId, type MixMaterial, type MixSlotsRaw, type MixSlotEntry } from "@/lib/mixology/types";
import { isMixBookAutoAttached } from "@/lib/mixology/storage";

export const MIX_BOOK_SLOT = "worldbook" as const;

export function mixBookSelection(items: MixMaterial[], slots: MixSlotsRaw) {
    const card = items.find(m => m.id === mixSlotFirstId(slots, "character"));
    const selected = new Set(mixSlotEntries(slots, "flavor").map(e => e.materialId));
    return items.filter(m => m.kind === "flavor" && m.book).map(row => ({
        row,
        explicit: selected.has(row.id),
        automatic: isMixBookAutoAttached(row, card),
    }));
}

export function MixBookSlot({items, slots, onClick}: {
    items: MixMaterial[]; slots: MixSlotsRaw; onClick: () => void;
}) {
    const selected = mixBookSelection(items, slots).filter(({row, explicit, automatic}) => row.book?.enabled && (explicit || automatic));
    return <div className="mix-slot" data-filled={selected.length ? "true" : undefined} onClick={onClick}>
        <div className="mix-slot-kind"><b>世界书</b><i>可留空</i></div>
        <div className="mix-slot-body">
            <div className="mix-slot-glyph"><BookOpen size={34}/></div>
            <div className="mix-slot-name">{selected.length ? `已挂载 ${selected.length} 条` : "选择世界书"}</div>
            <div className="mix-slot-hook">{selected.length ? selected.map(({row})=>row.name).slice(0,3).join(" · ") : "角色条目自动挂载，可另选通用及其他角色条目"}</div>
        </div>
    </div>;
}

export function MixBookPicker({items, slots, onChange, onClose}: {
    items: MixMaterial[]; slots: MixSlotsRaw; onChange: (entries:MixSlotEntry[]) => void; onClose:()=>void;
}) {
    const [query, search] = useState("");
    const rows = mixBookSelection(items, slots);
    const byOwner = new Map<string|null, typeof rows>();
    for (const row of rows) {
        const owner = row.row.book?.owner ?? null;
        const name = items.find(m=>m.id===owner)?.name ?? (owner ? "未分类" : "通用世界书");
        if (!(name+" "+row.row.name).toLowerCase().includes(query.trim().toLowerCase())) continue;
        const group = byOwner.get(owner) ?? [];
        group.push(row); byOwner.set(owner, group);
    }
    return <div className="mix-sheet-mask" onClick={onClose}>
        <div className="mix-sheet" role="dialog" aria-label="选择世界书" onClick={e=>e.stopPropagation()}>
            <div className="mix-sheet-head">
                <div className="mix-sheet-title">世界书</div>
                <button type="button" className="mix-icon-btn" aria-label="关闭" onClick={onClose}><X size={18}/></button>
            </div>
            <div className="mix-sheet-body">
                <div className="mix-struct-note">本角色启用的条目默认挂载。额外条目只加入当前配方或对局，保留原有生效条件。已停用条目请先在酒柜启用。</div>
                <input type="search" className="mix-input" placeholder="搜索角色或条目" value={query} onChange={e=>search(e.target.value)}/>
                {!byOwner.size && <div className="mix-empty">{rows.length ? "没有匹配的条目" : "请先到酒柜 → 世界书新增或整理条目"}</div>}
                {[...byOwner].map(([owner, group])=><div key={owner??"shared"}>
                    <div className="mix-section-title">{items.find(m=>m.id===owner)?.name ?? (owner ? "未分类" : "通用世界书")}</div>
                    {group.map(({row, explicit, automatic})=><label className="mix-mat-row" key={row.id} style={{cursor:"pointer"}}>
                        <input type="checkbox" checked={explicit || automatic}
                            disabled={!explicit && (!row.book?.enabled || automatic)}
                            onChange={e=>{
                                const entries = mixSlotEntries(slots,"flavor");
                                onChange(e.target.checked ? [...entries.filter(x=>x.materialId!==row.id), mixEntryFor(row)] : entries.filter(x=>x.materialId!==row.id));
                            }}/>
                        <div className="mix-mat-info">
                            <div className="mix-mat-name">{row.name}</div>
                            <div className="mix-mat-hook">{!row.book?.enabled ? "已停用" : automatic ? (explicit ? "自动挂载 · 同时已手动加入" : "自动挂载") : explicit ? "已手动加入" : "可加入"}</div>
                        </div>
                    </label>)}
                </div>)}
                <button type="button" className="mix-brew-btn" onClick={onClose}>完成</button>
            </div>
        </div>
    </div>;
}
