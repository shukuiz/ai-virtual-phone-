"use client";

import { useState, useEffect, useMemo } from "react";
import { loadStickerPacksForCharacters, resolvePackStickerMap, type StickerPack } from "@/lib/custom-sticker-storage";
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

interface StickerPanelProps {
    onSend: (name: string, stickerUrl?: string) => void;
    characterId?: string;
    characterIds?: string[];
}

export function StickerPanel({ onSend, characterId, characterIds }: StickerPanelProps) {
    const [stickerPacks, setStickerPacks] = useState<StickerPack[]>([]);
    const [activePackId, setActivePackId] = useState<string | null>(null);
    const [packUrlMap, setPackUrlMap] = useState<Record<string, string>>({});

    useEffect(() => {
        const ids = characterIds && characterIds.length > 0 ? characterIds : characterId ? [characterId] : [];
        if (ids.length === 0) {
            setStickerPacks([]);
            setActivePackId(null);
            setPackUrlMap({});
            return;
        }
        let cancelled = false;
        const packs = loadStickerPacksForCharacters(ids).filter(pack => pack.stickers.length > 0);
        setStickerPacks(packs);
        setActivePackId(prev => (prev && packs.some(pack => pack.id === prev) ? prev : packs[0]?.id ?? null));
        Promise.all(packs.map(async pack => [pack.id, await resolvePackStickerMap(pack)] as const)).then(entries => {
            if (cancelled) return;
            const next: Record<string, string> = {};
            for (const [packId, map] of entries) {
                for (const [name, url] of Object.entries(map)) {
                    next[`${packId}:${name}`] = url;
                }
            }
            setPackUrlMap(next);
        });
        return () => { cancelled = true; };
    }, [characterId, characterIds]);

    const activePack = stickerPacks.find(pack => pack.id === activePackId) ?? stickerPacks[0] ?? null;

    return (
        <div className="h-[220px] flex flex-col">
            {stickerPacks.length > 0 && (
                <div className="flex gap-0.5 px-2 py-1 overflow-x-auto shrink-0 hide-scrollbar">
                    {stickerPacks.map(pack => (
                        <button
                            key={pack.id}
                            onClick={() => setActivePackId(pack.id)}
                            className="emoji-category-pill"
                            {...(activePack?.id === pack.id ? { "data-active": "" } : {})}
                        >
                            {pack.name}
                        </button>
                    ))}
                </div>
            )}
            <div className="flex-1 overflow-auto p-2 grid grid-cols-5 gap-1 content-start hide-scrollbar">
                {!activePack && (
                    <div className="col-span-5 flex items-center justify-center text-[var(--c-text-muted)] ts-12 py-8">
                        暂无表情包，请在角色设置里上传或绑定。
                    </div>
                )}
                {activePack?.stickers.map(sticker => {
                    const url = packUrlMap[`${activePack.id}:${sticker.name}`];
                    return (
                        <button
                            key={`${activePack.id}:${sticker.id}`}
                            onClick={() => onSend(sticker.name, url)}
                            title={sticker.name}
                            className="border-none bg-transparent cursor-pointer p-1 rounded-lg flex flex-col items-center justify-start gap-0.5 min-h-[62px] min-w-0 overflow-hidden"
                        >
                            <div className="w-9 h-9 flex items-center justify-center shrink-0">
                                {url ? (
                                    <img src={url} alt={sticker.name} className="w-9 h-9 object-contain" />
                                ) : (
                                    <span className="ts-9 text-[var(--c-text)] max-w-full truncate">{sticker.name}</span>
                                )}
                            </div>
                            <span className="ts-9 leading-tight text-[var(--c-text)] opacity-75 w-full text-center truncate">
                                {sticker.name}
                            </span>
                        </button>
                    );
                })}
            </div>
        </div>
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
