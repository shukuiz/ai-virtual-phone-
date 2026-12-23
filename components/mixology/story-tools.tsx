import { useEffect, useState } from "react";
import { simpleLLMCall } from "@/lib/api-helpers";
import { forkStory, resolveMixApiConfig } from "@/lib/mixology/engine";
import {
  getMixMaterial,
  getMixSession,
  loadMixSessions,
  saveMixSession,
} from "@/lib/mixology/storage";
import { mixSlotFirstId, type MixSession } from "@/lib/mixology/types";

export async function requestSideChat(
  s: MixSession,
  draft: string,
  auto: boolean,
  signal?: AbortSignal,
) {
  const api = resolveMixApiConfig(s);
  if (!api) throw Error("请先配置接口");
  const chat = s.sideChat ?? [];
  const card = getMixMaterial(
    mixSlotFirstId(s.recipe.slots, "character") ?? "",
  );
  const persona =
    card?.kind === "character"
      ? [card.baseInfo, card.personality, card.background]
          .filter(Boolean)
          .join("\n")
      : "";
  const recent = s.turns
    .slice(-8)
    .map((t) => t.role + " " + t.text)
    .join("\n")
    .slice(-5000);
  const history = auto
    ? chat
    : [...chat, { role: "user" as const, content: draft.trim() }];
  const result = await simpleLLMCall(
    api,
    [
      {
        role: "system",
        content:
          "你是" +
          s.charName +
          "，正在给" +
          (s.userName || "玩家") +
          "发手机消息。简短自然，只写消息。设定：" +
          persona +
          "\n近期剧情供参考：" +
          recent,
      },
      ...history.slice(-20),
      ...(auto
        ? [
            {
              role: "user" as const,
              content: "结合刚发生的剧情，主动发来一条新消息。",
            },
          ]
        : []),
    ],
    { signal },
  );
  if (!result.content) throw Error(result.error || "空回复");
  return [...history, { role: "assistant" as const, content: result.content }];
}

export function WaitClock() {
  const [seconds, set] = useState(0);
  useEffect(() => {
    const start = Date.now();
    const timer = setInterval(
      () => set(Math.floor((Date.now() - start) / 1000)),
      1000,
    );
    return () => clearInterval(timer);
  }, []);
  return <small aria-label="等待时间">{seconds}s</small>;
}

export function StoryTools({
  s,
  point,
  close,
  jump,
  update,
  copy,
  toast,
}: {
  s: MixSession;
  point: string;
  close: () => void;
  jump: (id: string) => void;
  update: (s: MixSession) => void;
  copy: (v: string) => void;
  toast: (v: string) => void;
}) {
  const [tab, select] = useState(point ? "节点" : "世界树");
  const [draft, edit] = useState("");
  const [pending, set] = useState(false);
  const [name, rename] = useState("");
  const api = resolveMixApiConfig(s);
  const chat = s.sideChat ?? [],
    clues = s.clues ?? [];
  const family = loadMixSessions().filter(
    (x) => (x.tree?.root ?? x.id) === (s.tree?.root ?? s.id),
  );
  const turn = s.turns.find((t) => t.id === point);
  function patch(change: Partial<MixSession>) {
    const current = getMixSession(s.id);
    if (!current) throw Error("酒局已删除");
    const next = { ...current, ...change };
    saveMixSession(next);
    update(next);
  }
  function fork(independent: boolean) {
    try {
      jump(
        forkStory(
          s.id,
          point || undefined,
          name.trim() ||
            (independent ? "快照 · " : "支线 · ") + new Date().toLocaleString(),
          independent,
        ),
      );
    } catch (e) {
      toast(String(e));
    }
  }
  async function send(auto: boolean) {
    if (!api || pending) return;
    set(true);
    try {
      patch({
        sideChat: await requestSideChat(
          s,
          draft,
          auto,
          AbortSignal.timeout(90000),
        ),
      });
      if (!auto) edit("");
    } catch (e) {
      toast(String(e));
    } finally {
      set(false);
    }
  }
  return (
    <div className="story-shade" onClick={() => !pending && close()}>
      <section
        role="dialog"
        aria-label="故事工具"
        onClick={(e) => e.stopPropagation()}
      >
        <style>{`
 .story-shade{position:absolute;inset:0;z-index:900;background:#0006;display:flex;align-items:flex-end}
 .story-shade section{background:#f6f7fa;color:#252a34;width:100%;max-height:80%;overflow:auto;overscroll-behavior:contain;border-radius:22px 22px 0 0;padding:18px 16px calc(22px + env(safe-area-inset-bottom));font-size:14px;line-height:1.6;overflow-wrap:anywhere}
 .story-shade button,.story-shade input{background:white;color:inherit;border:1px solid #dedfe5;padding:9px 12px;border-radius:13px;margin:3px;white-space:pre-wrap;text-align:left;max-width:98%}
 .story-shade button:disabled{opacity:.45}
 .story-shade input{width:96%;font-size:16px}
 .story-shade button[aria-pressed=true]{background:#30394d;color:white}
 .story-shade p{margin:10px 4px;white-space:pre-wrap}
 `}</style>
        <button disabled={pending} style={{ float: "right" }} onClick={close}>
          关闭
        </button>
        {(turn ? ["节点"] : ["世界树", "聊天室", "伏笔", "诊断"]).map((t) => (
          <button
            disabled={pending}
            key={t}
            aria-pressed={tab === t}
            onClick={() => {
              select(t);
              edit("");
            }}
          >
            {t}
          </button>
        ))}
        {tab === "世界树" &&
          family.map((x) => (
            <div key={x.id}>
              <button
                aria-pressed={x.id === s.id}
                onClick={() => x.id !== s.id && jump(x.id)}
              >
                {x.note || x.charName} · {x.turns.length} 条<br />
                <small>
                  {x.tree
                    ? "从 " +
                      (family.find((y) => y.id === x.tree?.parent)?.note ||
                        family.find((y) => y.id === x.tree?.parent)?.charName ||
                        "已删除的酒局") +
                      " 第 " +
                      x.tree.end +
                      " 条分出"
                    : "主线"}
                </small>
              </button>
            </div>
          ))}
        {(tab === "世界树" || turn) && (
          <>
            <p>
              {turn
                ? "保留至所选消息。中途分叉只带入完整的历史记忆，清空旁聊和伏笔，无历史快照的机括会重置。"
                : "快照会另存为独立酒局，可从酒局列表打开。"}
            </p>
            <input
              placeholder="名称或备注（可选）"
              value={name}
              onChange={(e) => rename(e.target.value)}
            />
            <button onClick={() => fork(false)}>分叉并进入</button>
            <button onClick={() => fork(true)}>独立快照并进入</button>
            {!turn && (
              <button
                disabled={!name.trim()}
                onClick={() => {
                  patch({ note: name.trim() });
                  rename("");
                }}
              >
                修改本线名称
              </button>
            )}
            {turn && (
              <>
                <p>点选段落复制</p>
                {turn.text
                  .split(/\n+/)
                  .filter(Boolean)
                  .map((p, i) => (
                    <div key={i}>
                      <button onClick={() => copy(p)}>{p}</button>
                    </div>
                  ))}
              </>
            )}
          </>
        )}
        {tab === "伏笔" && (
          <>
            <p>未回收的伏笔会随下一轮发给模型。</p>
            {clues.map((c, i) => (
              <div key={i}>
                <button
                  onClick={() =>
                    patch({
                      clues: clues.map((v, j) =>
                        i === j ? { ...v, done: !v.done } : v,
                      ),
                    })
                  }
                >
                  {c.done ? "✓ 已回收" : "○ 待回收"} · {c.text}
                </button>
                <button
                  onClick={() =>
                    patch({ clues: clues.filter((_, j) => i !== j) })
                  }
                >
                  删除
                </button>
              </div>
            ))}
            <input
              maxLength={500}
              value={draft}
              placeholder="记下一个细节"
              onChange={(e) => edit(e.target.value)}
            />
            <button
              disabled={!draft.trim()}
              onClick={() => {
                patch({
                  clues: [...clues, { text: draft.trim(), done: false }],
                });
                edit("");
              }}
            >
              添加
            </button>
          </>
        )}
        {tab === "聊天室" && (
          <>
            <p>
              使用本局接口和最近 8 条剧情，旁聊单独保存。
              {!api && "请先配置接口。"}
            </p>
            <button
              disabled={pending}
              onClick={() => patch({ proactiveChat: !s.proactiveChat })}
            >
              剧情回复后主动联系 · {s.proactiveChat ? "开" : "关"}
              （每次额外请求一次）
            </button>
            {chat.map((m, i) => (
              <p key={i}>
                <b>{m.role === "user" ? "我" : s.charName}　</b>
                {m.content}
              </p>
            ))}
            <input
              value={draft}
              disabled={pending}
              placeholder="写消息…"
              onChange={(e) => edit(e.target.value)}
            />
            <button
              disabled={pending || !api || !draft.trim()}
              onClick={() => void send(false)}
            >
              发送
            </button>
            <button disabled={pending || !api} onClick={() => void send(true)}>
              让角色主动联系
            </button>
            {pending && <WaitClock />}
          </>
        )}
        {tab === "诊断" && (
          <>
            <p>
              {api?.defaultModel || "接口未配置"} · {s.turns.length} 条消息 ·{" "}
              {s.turns.reduce((n, t) => n + t.text.length, 0)} 字
            </p>
            <button
              onClick={() => patch({ streamReply: s.streamReply === false })}
            >
              流式输出　{s.streamReply === false ? "关" : "开"}
            </button>
          </>
        )}
      </section>
    </div>
  );
}
