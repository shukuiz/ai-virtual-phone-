"use client";
import { useState } from "react";
import { loadCharacters } from "@/lib/character-storage";
import { loadApiConfigs } from "@/lib/settings-storage";
import { kvGet, kvSet } from "@/lib/kv-db";
import { policy, setPolicy, reports } from "@/lib/reaction-policy";
import { descriptionKey, type Access } from "@/lib/reaction-recall";
import {
    getPackAssignments,
    loadStickerPacks,
    writePacks,
    resolveCustomStickerUrl,
    removeStickerFromPack,
    updateStickerTags,
    type StickerPack,
    type StickerItem,
} from "@/lib/custom-sticker-storage";
import { saveThemeAssetFromBlob } from "@/lib/theme-storage";
import type { ChatMessage } from "@/lib/chat-storage";

async function src(s: StickerItem) {
    return s.externalUrl || (await resolveCustomStickerUrl(s.assetId)) || "";
}
async function blobFor(s: StickerItem) {
    const response = await fetch(await src(s), {
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error();
    const blob = await response.blob();
    if (!/^image\/(gif|webp|png|jpeg)/.test(blob.type) || blob.size > 10000000) throw Error();
    return blob;
}
export function ReactionSettings({ ids, packs, reload }: { ids: string[]; packs: StickerPack[]; reload: () => void }) {
    const [who, choose] = useState(ids[0] || "");
    const [chars] = useState(loadCharacters);
    const [apis] = useState(() => loadApiConfigs().filter((x) => x.enableImageRecognition));
    const [api, select] = useState(kvGet("float.sticker.vision") || "");
    const [progress, status] = useState("");
    const [busy, working] = useState(false);
    const [selected, pick] = useState<string[]>([]);
    const [groups, check] = useState<string[]>([]);
    const [dest, target] = useState("");
    const [page, more] = useState(30);
    const [, redraw] = useState(0);
    const p = policy(who);
    function save(change: Partial<typeof p>) {
        setPolicy(who, { ...p, ...change });
        redraw((n) => n + 1);
    }
    function change(fn: (pack: StickerPack) => void) {
        const all = loadStickerPacks();
        all.filter((x) => groups.includes(x.id)).forEach(fn);
        writePacks(all);
        reload();
    }
    const list = packs.filter((x) => groups.includes(x.id)).flatMap((pack) => pack.stickers.map((s) => ({ pack, s })));
    async function run(action: string) {
        const rows = list.filter(({ s }) => !selected.length || selected.includes(s.id));
        if (!rows.length) return;
        if (action === "删除" && !confirm("删除所选的 " + rows.length + " 张表情包？")) return;
        if (action === "补识" && !confirm("将用所选 API 识别缺少描述的图片，可能产生费用。继续吗？")) return;
        working(true);
        let failed = 0,
            done = 0;
        const problems: string[] = [],
            seen = new Set<string>();
        try {
            const zip = action === "导出" ? new (await import("jszip")).default() : null;
            for (const { pack, s } of rows) {
                status(action + " " + ++done + "/" + rows.length);
                try {
                    if (action === "删除") await removeStickerFromPack(pack.id, s.id);
                    else if (action === "移动" || action === "复制") {
                        const all = loadStickerPacks(),
                            to = all.find((x) => x.id === dest),
                            from = all.find((x) => x.id === pack.id);
                        if (!to || !from || from === to) continue;
                        if (action === "移动") from.stickers = from.stickers.filter((x) => x.id !== s.id);
                        to.stickers.push({ ...s, id: action === "移动" ? s.id : crypto.randomUUID() });
                        writePacks(all);
                    } else if (action === "补识") {
                        if (s.tags) continue;
                        const url = await src(s),
                            key = await descriptionKey(url);
                        const engine = await import("@/lib/chat-engine");
                        const profile = engine.stickerVision();
                        if (!profile) throw Error();
                        await engine.prepareVisionPromptImageMessage(
                            {
                                role: "user",
                                mediaType: "sticker",
                                mediaData: { stickerUrl: url, stickerItemId: s.id, label: s.name },
                            } as ChatMessage,
                            profile,
                            true,
                        );
                        const value = kvGet(key);
                        if (!value) throw Error();
                        updateStickerTags(s.id, value);
                    } else {
                        if ((action === "转存" || action === "检测") && !s.externalUrl) continue;
                        const blob = await blobFor(s);
                        if (action === "转存") {
                            const asset = await saveThemeAssetFromBlob(blob, "sticker");
                            const all = loadStickerPacks(),
                                item = all.flatMap((x) => x.stickers).find((x) => x.id === s.id);
                            if (item) {
                                item.assetId = asset;
                                delete item.externalUrl;
                                writePacks(all);
                            }
                        } else if (action === "重复") {
                            const key = Array.from(
                                new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer())),
                            ).join(".");
                            if (seen.has(key)) problems.push(s.id);
                            seen.add(key);
                        } else if (zip)
                            zip.file(
                                done + "-" + s.name.replace(/[^\p{L}\p{N}_-]/gu, "_") + "." + blob.type.split("/")[1],
                                await blob.arrayBuffer(),
                            );
                    }
                } catch {
                    failed++;
                    if (action !== "重复") problems.push(s.id);
                }
                if (done % 5 === 0) await new Promise((r) => setTimeout(r, 0));
            }
            if (zip) {
                const a = document.createElement("a");
                a.href = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
                a.download = "stickers.zip";
                a.click();
                setTimeout(() => URL.revokeObjectURL(a.href), 60000);
            }
            pick(problems);
            status(
                action +
                    "完成，检查 " +
                    done +
                    " 张，失败 " +
                    failed +
                    " 张。" +
                    (action === "重复"
                        ? "已选中重复项 " + problems.length + " 张，确认后可删除。"
                        : problems.length
                          ? "已选中失败项，可重试。"
                          : ""),
            );
        } catch {
            status("操作中断，请检查可用空间");
        } finally {
            working(false);
            reload();
        }
    }
    return (
        <fieldset disabled={busy} className="space-y-2 min-w-0 border-0 p-0">
            <details>
                <summary>角色表情习惯与召回调试</summary>
                <div className="grid grid-cols-2 gap-2 py-2">
                    <select value={who} onChange={(e) => choose(e.target.value)}>
                        {chars
                            .filter((x) => ids.includes(x.id))
                            .map((x) => (
                                <option key={x.id} value={x.id}>
                                    {x.name}
                                </option>
                            ))}
                    </select>
                    {(["learn", "notice", "imitate"] as const).map((k, i) => (
                        <label key={k}>
                            <input type="checkbox" checked={p[k]} onChange={(e) => save({ [k]: e.target.checked })} />
                            {["允许偷表情包", "收藏时提示", "模仿常用表情"][i]}
                        </label>
                    ))}
                    {(["stickers", "faces", "style"] as const).map((k, i) => (
                        <label key={k}>
                            {["表情包", "颜文字", "发送方式"][i]}
                            <select value={p[k]} onChange={(e) => save({ [k]: e.target.value })}>
                                {(i === 2
                                    ? ["自由发挥", "单独发送", "穿插文字"]
                                    : ["禁止", "偶尔", "自然", "频繁"]
                                ).map((v) => (
                                    <option key={v}>{v}</option>
                                ))}
                            </select>
                        </label>
                    ))}
                    <label>
                        冷却消息数
                        <input
                            className="w-12"
                            type="number"
                            min="0"
                            max="100"
                            value={p.cooldown}
                            onChange={(e) => save({ cooldown: Math.max(0, Math.min(100, +e.target.value)) })}
                        />
                    </label>
                    <select value={p.preferred} onChange={(e) => save({ preferred: e.target.value })}>
                        <option value="">无偏好分组</option>
                        {packs.map((x) => (
                            <option key={x.id} value={x.id}>
                                {x.name}
                            </option>
                        ))}
                    </select>
                </div>
                <p className="whitespace-pre-wrap break-all">{reports.get(who) || "本次打开应用后暂无召回记录"}</p>
            </details>
            <details>
                <summary>分组权限与批量整理</summary>
                <p>勾选分组后可批量修改。共享对象在「管理分组和角色绑定」选择。</p>
                {packs.map((x, i) => (
                    <div className="flex gap-1 py-1" key={x.id}>
                        <label className="flex-1">
                            <input
                                type="checkbox"
                                checked={groups.includes(x.id)}
                                onChange={(e) => {
                                    check(e.target.checked ? [...groups, x.id] : groups.filter((v) => v !== x.id));
                                    pick([]);
                                }}
                            />
                            {x.name} {chars.find((c) => c.id === x.learnedBy)?.name} · {x.stickers.length}
                        </label>
                        <span>
                            {
                                { all: "全局", role: "角色专属", shared: "共享", private: "私藏" }[
                                    x.access || (getPackAssignments(x.id).length ? "shared" : "private")
                                ]
                            }
                            {!x.access ? "（按绑定）" : ""}
                            {x.noLearn ? " · 禁偷" : ""}
                        </span>
                        {[-1, 1].map((d) => (
                            <button
                                key={d}
                                disabled={!packs[i + d]}
                                onClick={() => {
                                    const all = loadStickerPacks();
                                    all.splice(i + d, 0, ...all.splice(i, 1));
                                    writePacks(all);
                                    reload();
                                }}
                            >
                                {d === 1 ? "↓" : "↑"}
                            </button>
                        ))}
                    </div>
                ))}
                {groups.length > 0 && (
                    <>
                        <div className="flex flex-wrap gap-3 py-2">
                            {(["private", "role", "shared", "all"] as Access[]).map((a, i) => (
                                <button
                                    key={a}
                                    onClick={() => {
                                        if (a === "all" && !confirm("允许所有角色使用所选分组？")) return;
                                        change((x) => (x.access = a));
                                    }}
                                >
                                    {["我的私藏", "角色专属", "双方共享", "全局共享"][i]}
                                </button>
                            ))}
                            <button onClick={() => change((x) => (x.noLearn = true))}>禁止偷取</button>
                            <button onClick={() => change((x) => (x.noLearn = false))}>允许偷取</button>
                        </div>
                        <p>
                            已选 {selected.length} / {list.length} 张。未勾选图片时，检测、导出和补识处理所选分组。
                        </p>
                        <div className="flex flex-wrap gap-3 py-2">
                            <button onClick={() => pick(selected.length ? [] : list.map((x) => x.s.id))}>
                                {selected.length ? "清空选择" : "全选"}
                            </button>
                            <select value={dest} onChange={(e) => target(e.target.value)}>
                                <option value="">目标分组</option>
                                {packs
                                    .filter((x) => !groups.includes(x.id))
                                    .map((x) => (
                                        <option key={x.id} value={x.id}>
                                            {x.name}
                                        </option>
                                    ))}
                            </select>
                            {["移动", "复制", "删除", "导出", "重复", "检测", "转存", "补识"].map((a, i) => (
                                <button
                                    key={a}
                                    disabled={
                                        (i < 3 && !selected.length) ||
                                        (i < 2 && (!dest || groups.includes(dest))) ||
                                        (i === 7 && !api)
                                    }
                                    onClick={() => void run(a)}
                                >
                                    {
                                        [
                                            "移动",
                                            "复制",
                                            "删除",
                                            "导出 ZIP",
                                            "查重复",
                                            "检测外链",
                                            "外链转存",
                                            "补识缺失描述",
                                        ][i]
                                    }
                                </button>
                            ))}
                        </div>
                        {list.slice(0, page).map(({ s, pack }) => (
                            <div className="flex gap-2 py-1" key={s.id}>
                                <label className="flex-1">
                                    <input
                                        type="checkbox"
                                        checked={selected.includes(s.id)}
                                        onChange={(e) =>
                                            pick(
                                                e.target.checked
                                                    ? [...selected, s.id]
                                                    : selected.filter((v) => v !== s.id),
                                            )
                                        }
                                    />
                                    {s.name}
                                </label>
                                <button
                                    onClick={() =>
                                        change((x) => {
                                            if (x.id === pack.id) x.cover = s.id;
                                        })
                                    }
                                >
                                    {pack.cover === s.id ? "已设封面" : "设封面"}
                                </button>
                                {s.externalUrl && (
                                    <button
                                        onClick={() => {
                                            const u = prompt("更换图片链接", s.externalUrl);
                                            if (u && /^https?:\/\//i.test(u))
                                                change((x) => {
                                                    const row = x.stickers.find((v) => v.id === s.id);
                                                    if (row) {
                                                        row.externalUrl = u;
                                                        row.tags = "";
                                                    }
                                                });
                                        }}
                                    >
                                        修复链接
                                    </button>
                                )}
                            </div>
                        ))}
                        {page < list.length && <button onClick={() => more(page + 30)}>查看更多</button>}
                    </>
                )}
            </details>
            <details>
                <summary>独立识图 API 和模型</summary>
                <select
                    className="max-w-full"
                    value={api}
                    onChange={(e) => {
                        select(e.target.value);
                        kvSet("float.sticker.vision", e.target.value);
                        kvSet("float.sticker.model", "");
                    }}
                >
                    <option value="">跟随聊天配置</option>
                    {apis.map((x) => (
                        <option key={x.id} value={x.id}>
                            {x.name || x.defaultModel}
                        </option>
                    ))}
                </select>
                {api && (
                    <input
                        key={api}
                        placeholder="模型名，留空使用默认值"
                        defaultValue={kvGet("float.sticker.model") || ""}
                        onChange={(e) => kvSet("float.sticker.model", e.target.value.trim())}
                    />
                )}
                <p>仅列出开启识图的配置。批量补识需先指定 API，自动识图需聊天配置也开启识图。</p>
            </details>
            {progress && <p role="status">{progress}</p>}
        </fieldset>
    );
}
