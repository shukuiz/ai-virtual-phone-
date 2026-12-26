"use client";

import { useState, useEffect, useMemo, useRef } from "react";
import { loadStickerPacks, addStickerToPack, addStickerByUrlToPack, checkStickerBlob, createStickerPack, togglePackAssignment, resolveCustomStickerUrl, type StickerItem } from "@/lib/custom-sticker-storage";
import { BUILTIN_SCREEN_EFFECTS, loadBuiltinScreenEffectSettings } from "@/lib/chat-screen-effects";
import { isWhiteGlyphEmoji, stripEmojiVariation } from "@/lib/chat-reactions";
import KAOMOJI from "@/data/kaomoji.json";
import { getEmojiCategories } from "@/lib/emoji-support";

// ── 表情库 ─────────────────────────────
// 「常用」是手挑的一栏，放在最前面；后面是完整的标准表情库（lib/emoji-data.ts，从 Unicode 官方数据生成），
// 这台设备显示不了的新版本表情不显示（lib/emoji-support.ts）。

const COMMON_EMOJIS: string[] = [
    "😀", "😂", "🤣", "😊", "😍", "🥰", "😘", "😜", "🤔", "😏",
    "😅", "😭", "😤", "🥺", "😳", "🤗", "😴", "🤮", "👍", "👎",
    "👏", "🙏", "💪", "❤️", "💔", "🔥", "✨", "🎉", "😎", "🤡",
];

// ── Props ─────────────────────────────

/** ❕ ❔ 本身是白色的，白底上看不见：压暗显示（只影响显示，选中的还是原字符） */
export function EmojiGlyph({ emoji }: { emoji: string }) {
    return isWhiteGlyphEmoji(emoji) ? <span className="emoji-white-glyph">{emoji}</span> : <>{emoji}</>;
}

interface EmojiPanelProps {
    onSelect: (emoji: string) => void;
    /** 高亮这些表情（快捷回应里已经选上的） */
    highlighted?: readonly string[];
    /** 点击「特效」栏的特效表情：以该文本为消息内容直接发送并播放全屏特效 */
    onEffectSend?: (text: string) => void;
}

export function EmojiPanel({ onSelect, onEffectSend, highlighted }: EmojiPanelProps) {
    const highlightKeys = new Set((highlighted || []).map(stripEmojiVariation));
    const categories = useMemo(() => [{ name: "常用", emojis: COMMON_EMOJIS }, ...getEmojiCategories()], []);
    const [emojiCategory, setEmojiCategory] = useState(0);
    const kaomojiCategoryIndex = categories.length + 1;

    // 特效栏只显示启用中的内置特效；面板挂载时读取一次即可
    const [enabledEffects] = useState(() => {
        if (!onEffectSend) return [];
        const settings = loadBuiltinScreenEffectSettings();
        return BUILTIN_SCREEN_EFFECTS.filter(effect => settings[effect.type].enabled);
    });
    const effectCategoryIndex = categories.length;
    const showEffectTab = enabledEffects.length > 0;

    return (
        <div className="h-[220px] flex flex-col">
            <div className="flex gap-0.5 px-2 py-1 overflow-x-auto shrink-0 hide-scrollbar">
                {showEffectTab && (
                    <button
                        onClick={() => setEmojiCategory(effectCategoryIndex)}
                        className="emoji-category-pill"
                        {...(emojiCategory === effectCategoryIndex ? { "data-active": "" } : {})}
                    >特效</button>
                )}
                <button onClick={() => setEmojiCategory(kaomojiCategoryIndex)} className="emoji-category-pill" {...(emojiCategory === kaomojiCategoryIndex ? { "data-active": "" } : {})}>颜文字</button>
                {categories.map((cat, i) => (
                    <button
                        key={i}
                        onClick={() => setEmojiCategory(i)}
                        className="emoji-category-pill"
                        {...(emojiCategory === i ? { "data-active": "" } : {})}
                    >{cat.name}</button>
                ))}
            </div>
            {emojiCategory === kaomojiCategoryIndex ? (
                <Faces send={onSelect}/>
            ) : emojiCategory === effectCategoryIndex && showEffectTab ? (
                <div className="flex-1 overflow-auto px-2 py-1 grid grid-cols-4 gap-1.5 content-start hide-scrollbar">
                    {enabledEffects.map(effect => (
                        <button
                            key={effect.type}
                            onClick={() => onEffectSend?.(effect.icon)}
                            className="emoji-effect-tile"
                            title={effect.name}
                        >
                            <span className="emoji-effect-tile-icon">{effect.icon}</span>
                            <span className="emoji-effect-tile-name">{effect.name}</span>
                        </button>
                    ))}
                </div>
            ) : (
                <div className="flex-1 overflow-auto px-2 py-1 grid grid-cols-8 gap-0.5 content-start hide-scrollbar">
                    {categories[emojiCategory].emojis.map((emoji, i) => (
                        <button
                            key={i}
                            onClick={() => onSelect(emoji)}
                            className="emoji-panel-item border-none bg-transparent ts-18 cursor-pointer p-0.5 rounded-lg flex items-center justify-center aspect-square"
                            {...(highlightKeys.has(stripEmojiVariation(emoji)) ? { "data-selected": "" } : {})}
                        ><EmojiGlyph emoji={emoji} /></button>
                    ))}
                </div>
            )}
        </div>
    );
}

// ── Sticker Panel ─────────────────────────────

import { createPortal } from "react-dom";
import {ReactionSettings} from "./reaction-settings";
import {updateStickerTags} from "@/lib/custom-sticker-storage";
import { StickerManager } from "./sticker-manager";
import { kvSet, kvGet, kvRemove } from "@/lib/kv-db";
import { readFiles, type Candidate } from "./reaction-import";
import { descriptionKey, preferences, reactionKey } from "@/lib/reaction-recall";
interface StickerPanelProps {
    onFace: (face: string) => void;
    onSend: (name: string, stickerUrl?: string, stickerItemId?:string) => void;
    characterId?: string;
    characterIds?: string[];
}

export function StickerPanel({ onSend, onFace, characterId, characterIds }: StickerPanelProps) {
    const ids = characterIds?.length ? characterIds : characterId ? [characterId] : [];
    const [manager, manage] = useState(false);
    const [packs, refresh] = useState(loadStickerPacks);
    const [mode, tab] = useState("表情包");
    const [query, search] = useState("");
    const [opts, set] = useState(preferences);
    const [rows, review] = useState<Candidate[]>([]);
    const [busy, working] = useState(false);
    const [message, status] = useState("");
    const [group, select] = useState("");
    const [start, scroll] = useState(0);
    const [link, url] = useState("");
    const [share, assign] = useState(false);
    const [history, remember] = useState<{ recent: string[]; stars: string[] }>(() => {
        try {
            return JSON.parse(kvGet("float.sticker.history") || "null") || { recent: [], stars: [] };
        } catch {
            return { recent: [], stars: [] };
        }
    });
    const [preview, show] = useState<{ item: StickerItem; src: string } | null>(null);
    function save(next: typeof history) {
        remember(next);
        try {
            kvSet("float.sticker.history", JSON.stringify(next));
        } catch {
            status("本机空间不足");
        }
    }
    const items = useMemo(() => {
        const list = packs
            .filter((p) => p.access!=="role" && (!group || p.id === group))
            .flatMap((p) => p.stickers)
            .filter((s) => (s.name+" "+(s.tags||"")).toLowerCase().includes(query.toLowerCase()));
        if (mode === "最近" || mode === "收藏") {
            const map = new Map(list.map((s) => [s.id, s]));
            return (mode === "最近" ? history.recent : history.stars).flatMap((id) => map.get(id) || []);
        }
        return list;
    }, [packs, group, query, mode, history]);
    async function read(files: File[]) {
        working(true);
        try {
            const data = await readFiles(files);
            review(data);
            status(data.length ? "" : "没有找到支持的图片或链接");
        } catch (e) {
            status(String(e));
        } finally {
            working(false);
        }
    }
    async function commit() {
        working(true);
        let added = 0,
            skipped = 0,
            failed = 0;
        const seen = new Set(packs.flatMap((p) => p.stickers.map((s) => s.externalUrl || s.fingerprint)));
        const created = new Map<string, string>();
        let worker:Worker|undefined;
        try {worker=new Worker(new URL("./reaction-hash.worker.ts",import.meta.url))}catch{}
        async function hash(file:Blob){
            const w=worker;
            const result=w&&await new Promise<string|null>(resolve=>{
                w.onmessage=e=>resolve(e.data);
                w.onerror=()=>{w.terminate();worker=undefined;resolve(null)};
                w.postMessage(file)
            });
            return result||Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer()))).join(".");
        }
        try {
            for (const row of rows) {
                if (!row.name.replace(/[\[\]{}\r\n]/g, "").trim()) {
                    skipped++;
                    continue;
                }
                try {
                    if((added+skipped+failed)%8===0)await new Promise(r=>setTimeout(r,0));
                    const fingerprint=row.url||await hash(row.blob!);
                    if (seen.has(fingerprint)) {
                        skipped++;
                        continue;
                    }
                    if (row.blob && checkStickerBlob(row.blob)) {
                        failed++;
                        continue;
                    }
                    let id = created.get(row.group);
                    if (!id) {
                        id = createStickerPack(row.group || "导入").id;
                        created.set(row.group, id);
                        if (share) for (const who of new Set(ids)) togglePackAssignment(id, who);
                    }
                    const name = row.name.replace(/[\[\]{}\r\n]/g, " ").trim();
                    const item = row.url
                        ? addStickerByUrlToPack(id, name, row.url)
                        : await addStickerToPack(id, name, row.blob!, fingerprint);
                    if (!item) {
                        failed++;
                        continue;
                    }
                    added++;
                    seen.add(fingerprint);
                    if (row.description) {
                        updateStickerTags(item.id,row.description);
                        const src = row.url || (await resolveCustomStickerUrl(item.assetId));
                        if (src) kvSet(await descriptionKey(src), row.description);
                    }
                } catch {
                    failed++;
                }
            }
        } finally {
            worker?.terminate();
            refresh(loadStickerPacks());
            review([]);
            working(false);
            assign(false);
            url("");
            status("已导入 " + added + " 张，跳过 " + skipped + " 张，失败 " + failed + " 项");
        }
    }
    return (
        <div className="relative flex flex-col h-[280px] text-xs p-2 gap-2">
            <div className="flex justify-around">
                {["最近", "表情包", "收藏", "颜文字", "管理"].map((m) => (
                    <button
                        key={m}
                        disabled={busy}
                        className="emoji-category-pill"
                        data-active={mode === m ? "" : undefined}
                        onClick={() => {
                            tab(m);
                            scroll(0);
                            select("");
                            search("");
                        }}
                    >
                        {m}
                    </button>
                ))}
            </div>
            {mode === "颜文字" ? (
                <Faces send={onFace} />
            ) : mode === "管理" ? (
                <div className="overflow-auto space-y-2">
                    <button className="emoji-category-pill" disabled={busy} onClick={() => manage(true)}>
                        管理分组和角色绑定 ›
                    </button>
                    <ReactionSettings ids={ids} packs={packs} reload={()=>{refresh(loadStickerPacks());scroll(0)}}/>
                    {manager &&
                        createPortal(
                            <div className="fixed inset-0 z-[9999] bg-white">
                                <StickerManager
                                    onBack={() => {
                                        manage(false);
                                        refresh(loadStickerPacks());
                                        select("");
                                        scroll(0);
                                    }}
                                />
                            </div>,
                            document.body,
                        )}
                    <p>每轮 AI 候选 · 填 0 关闭对应项</p>
                    {(["stickers", "faces", "budget"] as const).map((key, i) => (
                        <label key={key} className="inline-flex flex-col mr-2">
                            {["表情包", "颜文字", "预算 (tk)"][i]}
                            <input
                                type="number"
                                className="w-20 rounded p-1"
                                min={0}
                                max={i === 2 ? 1000 : 10}
                                value={opts[key]}
                                onChange={(e) => {
                                    localStorage.setItem(
                                        reactionKey,
                                        JSON.stringify({ ...opts, [key]: Number(e.target.value) }),
                                    );
                                    set(preferences());
                                }}
                            />
                        </label>
                    ))}
                    <p>开启聊天识图后，首次发送可能额外调用模型。长按图片可编辑描述。</p>
                    <p>导入图片、TXT、JSON、DOCX 或 ZIP</p>
                    <input
                        type="file"
                        multiple
                        disabled={busy}
                        accept="image/*,.txt,.json,.zip,.docx"
                        onChange={(e) => {
                            void read(Array.from(e.target.files || []));
                            e.target.value = "";
                        }}
                    />
                    <div>
                        <input placeholder="粘贴图片链接" value={link} onChange={(e) => url(e.target.value)} />
                        <button disabled={busy || !link} onClick={() => read([new File([link], "链接.txt")])}>
                            读取
                        </button>
                    </div>
                    {message}
                    {!!rows.length && (
                        <>
                            <p>共 {rows.length} 张 · 左侧分组，右侧名称，清空名称跳过</p>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={share}
                                    disabled={busy}
                                    onChange={(e) => assign(e.target.checked)}
                                />
                                允许当前会话所有角色使用新分组
                            </label>
                            <button disabled={busy} onClick={commit}>
                                {busy ? "导入中…" : "确认导入"}
                            </button>
                            {rows.map((row, i) => (
                                <div key={i} className="flex gap-1">
                                    <Thumb row={row} />
                                    {(["group", "name"] as const).map((k) => (
                                        <input
                                            key={k}
                                            disabled={busy}
                                            className="w-2/5"
                                            value={row[k]}
                                            maxLength={36}
                                            onChange={(e) =>
                                                review(rows.map((r, j) => (j === i ? { ...r, [k]: e.target.value } : r)))
                                            }
                                        />
                                    ))}
                                </div>
                            ))}
                        </>
                    )}
                </div>
            ) : (
                <>
                    <div className="flex gap-2">
                        <select
                            className="max-w-[45%]"
                            value={group}
                            onChange={(e) => {
                                select(e.target.value);
                                scroll(0);
                            }}
                        >
                            <option value="">全部分组</option>
                            {packs.filter(p=>p.access!=="role").map((p) => (
                                <option key={p.id} value={p.id}>
                                    {p.name}
                                </option>
                            ))}
                        </select>
                        <input
                            className="min-w-0 flex-1 rounded px-2"
                            placeholder="搜索表情包"
                            value={query}
                            onChange={(e) => {
                                search(e.target.value);
                                scroll(0);
                            }}
                        />
                    </div>
                    <div
                        key={mode + group + query}
                        className="overflow-auto flex-1"
                        onScroll={(e) => scroll(Math.max(0, Math.floor(e.currentTarget.scrollTop / 80) - 1) * 4)}
                    >
                        {!items.length && <p className="text-center py-8">这里还没有表情包，可以到「管理」导入</p>}
                        <div
                            className="grid grid-cols-4"
                            style={{
                                paddingTop: (start / 4) * 80,
                                paddingBottom: Math.max(0, Math.ceil((items.length - start - 24) / 4)) * 80,
                            }}
                        >
                            {items.slice(start, start + 24).map((item) => (
                                <Tile
                                    key={item.id}
                                    item={item}
                                    preview={(src) => show({ item, src })}
                                    send={(src) => {
                                        save({
                                            ...history,
                                            recent: [item.id, ...history.recent.filter((id) => id !== item.id)].slice(0, 40),
                                        });
                                        onSend(item.name, src,item.id);
                                    }}
                                />
                            ))}
                        </div>
                    </div>
                </>
            )}
            {preview && (
                <div
                    className="absolute inset-0 flex flex-col items-center justify-center bg-white text-black gap-2"
                    onClick={() => show(null)}
                >
                    <img className="h-36 object-contain" src={preview.src} alt={preview.item.name} />
                    {preview.item.name}
                    <button
                        onClick={() =>
                            save({
                                ...history,
                                stars: history.stars.includes(preview.item.id)
                                    ? history.stars.filter((id) => id !== preview.item.id)
                                    : [preview.item.id, ...history.stars],
                            })
                        }
                    >
                        {history.stars.includes(preview.item.id) ? "取消收藏" : "加入收藏"}
                    </button>
                    <button
                        onClick={async () => {
                            const key = await descriptionKey(preview.src);
                            const value = prompt("描述留空，下次发送时重新识别", kvGet(key) || "");
                            if (value !== null) {
                                updateStickerTags(preview.item.id,value);refresh(loadStickerPacks());
                                if (value.trim()) kvSet(key, value.slice(0, 60));
                                else kvRemove(key);
                            }
                        }}
                    >
                        编辑描述
                    </button>
                </div>
            )}
        </div>
    );
}

function Thumb({ row }: { row: Candidate }) {
    const [src, set] = useState("");
    useEffect(() => {
        if (!row.blob) return;
        const u = URL.createObjectURL(row.blob);
        set(u);
        return () => URL.revokeObjectURL(u);
    }, [row.blob]);
    return src ? <img loading="lazy" className="w-8 h-8 object-contain" src={src} alt="" /> : <span>链接</span>;
}

const thumbnailCache=new Map<string,string>();
function Tile({ item, send, preview }: { item: StickerItem; send: (url: string) => void; preview: (url: string) => void }) {
    const [src, set] = useState(item.externalUrl || "");
    const [visible,visibleSet]=useState(false);
    const [thumb,paint]=useState("");
    useEffect(()=>{
        if(!src||!visible||!src.startsWith("data:image/")||src.startsWith("data:image/gif")||src.startsWith("data:image/webp"))return;
        const cached=thumbnailCache.get(item.assetId);
        if(cached){paint(cached);return}
        let active=true;
        const image=new Image();
        image.onload=()=>{
            if(!active)return;
            const canvas=document.createElement("canvas");
            const ratio=Math.min(1,112/Math.max(image.width,image.height));
            canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
            const ctx=canvas.getContext("2d");if(!ctx)return;
            ctx.drawImage(image,0,0,canvas.width,canvas.height);
            const data=canvas.toDataURL("image/webp",.82);
            if(thumbnailCache.size>=120)thumbnailCache.delete(thumbnailCache.keys().next().value!);
            thumbnailCache.set(item.assetId,data);paint(data)
        };
        image.src=src;return()=>{active=false}
    },[src,visible,item.assetId]);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const held = useRef(false);
    const element=useRef<HTMLButtonElement>(null);
    useEffect(()=>{
        if(!element.current||!window.IntersectionObserver){visibleSet(true);return}
        const observer=new IntersectionObserver(([entry])=>visibleSet(entry.isIntersecting));
        observer.observe(element.current);return()=>observer.disconnect()
    },[]);
    useEffect(() => {
        let active = true;
        if (!item.externalUrl)
            void resolveCustomStickerUrl(item.assetId)
                .then((url) => {
                    if (active && url) set(url);
                })
                .catch(() => {});
        return () => {
            active = false;
            clearTimeout(timer.current);
        };
    }, [item]);
    return (
        <button
            ref={element} className="h-20 min-w-0 select-none"
            disabled={!src}
            onContextMenu={(e) => e.preventDefault()}
            onPointerDown={() => {
                held.current = false;
                timer.current = setTimeout(() => {
                    held.current = true;
                    preview(src);
                }, 450);
            }}
            onPointerCancel={() => clearTimeout(timer.current)}
            onPointerLeave={() => clearTimeout(timer.current)}
            onPointerUp={() => clearTimeout(timer.current)}
            onClick={() => {
                if (!held.current) send(src);
            }}
        >
            {visible && src && (
                <img
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="pointer-events-none w-full h-14 object-contain"
                    src={thumb||src}
                    alt=""
                />
            )}
            <span className="block truncate">{item.name}</span>
        </button>
    );
}

type FaceData={recent:string[],counts:Record<string,number>,groups:Record<string,string[]>};
function Faces({send}:{send:(face:string)=>void}){
    const key="float.faces.v1";
    const [data,setData]=useState<FaceData>(()=>{try{return JSON.parse(localStorage.getItem(key)||"null")??{recent:[],counts:{},groups:{收藏:[]}}}catch{return {recent:[],counts:{},groups:{收藏:[]}}}});
    const [group,choose]=useState(data.recent.length?"常用":"可爱");
    const [picked,pick]=useState<string[]|null>(null);
    const frequent=Object.keys(data.counts).sort((a,b)=>data.counts[b]-data.counts[a]).slice(0,36);
    const all:Record<string,string[]>={常用:frequent,最近:data.recent,...data.groups,亲昵:Array.from(new Set([...KAOMOJI.喜欢,...KAOMOJI.害羞,...KAOMOJI.摸摸])),打气:Array.from(new Set([...KAOMOJI.加油,...KAOMOJI.应援])),...KAOMOJI};
    function save(d:FaceData){
        setData(d);
        try{localStorage.setItem(key,JSON.stringify(d))}catch{alert("本机空间不足，分组未保存")}
    }
    function move(to:string){
        if(!picked)return;
        const groups={...data.groups};
        if(groups[group] && group!=="收藏" && to!=="收藏")groups[group]=groups[group].filter(x=>!picked.includes(x));
        if(to)groups[to]=Array.from(new Set([...(groups[to]||[]),...picked]));
        save({...data,groups});pick(null);if(to)choose(to);
    }
    return <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex gap-1 px-2 py-1 overflow-x-auto shrink-0 hide-scrollbar">
            <button className="emoji-category-pill" onClick={()=>pick(picked?null:[])}>{picked?"取消":"多选"}</button>
            {Object.keys(all).map(g=><button key={g} className="emoji-category-pill" data-active={group===g?"":undefined} onClick={()=>{choose(g);pick(null)}}>{g}</button>)}
        </div>
        {picked && <div className="flex gap-2 shrink-0 overflow-x-auto whitespace-nowrap text-sm px-2">
            <button onClick={()=>{const g=prompt("新分组名称")?.trim();if(!g)return;if(g in all||/^\d+$/.test(g))return alert("换个组名吧");move(g)}}>＋新建组</button>
            {data.groups[group] && <button onClick={()=>move("")}>移出本组</button>}
            {Object.keys(data.groups).filter(g=>g!==group).map(g=><button key={g} onClick={()=>move(g)}>{g==="收藏"?"加入收藏":"移入 "+g}</button>)}
        </div>}
        <div key={group} className="flex-1 overflow-auto px-2 py-1 grid grid-cols-3 gap-2 content-start hide-scrollbar">
            {!all[group].length && <small className="col-span-3">发送后自动统计常用和最近，多选可加入收藏或新建分组。</small>}
            {all[group].map(face=><button key={face} className="emoji-panel-item p-2 text-sm break-all" style={{background:picked?.includes(face)?"#8080ff40":undefined}} onClick={()=>{
                if(picked)return pick(picked.includes(face)?picked.filter(x=>x!==face):[...picked,face]);
                save({...data,recent:[face,...data.recent.filter(x=>x!==face)].slice(0,36),counts:{...data.counts,[face]:(data.counts[face]||0)+1}});
                send(face);
            }}>{face}</button>)}
        </div>
    </div>
}
