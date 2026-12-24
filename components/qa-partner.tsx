"use client";
import { createPortal } from "react-dom";

import { useEffect, useState } from "react";
import { BookOpen, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { deleteMemoryEntry, loadMemoryEntries, saveMemoryEntry } from "@/lib/memory-storage";
import type { MemoryEntry } from "@/lib/memory-types";
import { qaPartnerBinding, selectQaPartner } from "@/lib/qa-chat-store";
import { qaResults, indexExperience, type QaMemoryBinding } from "@/lib/qa-character-memory";
import "./qa-partner.css";

type Partner = ReturnType<typeof loadCharacters>[number];
export function usePartner() {
  const [, refresh] = useState(0);
  const binding = qaPartnerBinding();
  const character = loadCharacters().find(c => c.id === binding.characterId);
  useEffect(() => {
    const update = () => refresh(n => n+1);
    const timer = window.setInterval(() => {
      if (document.hidden || !binding.characterId) return;
      const latest = loadCharacters().find(c => c.id === binding.characterId);
      if (latest?.avatar !== character?.avatar || latest?.name !== character?.name) update();
    }, 1500);
    window.addEventListener("qa-partner-change",update);
    window.addEventListener("storage",update);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("qa-partner-change",update);
      window.removeEventListener("storage",update);
    };
  },[binding.characterId,character?.avatar,character?.name]);
  return {binding, character, name:character?.name || (binding.characterId ? "重新选择" : "小坊")};
}

export function Avatar({person}:{person?:Partner}) {
  return person?.avatar ? <img className="qp-avatar" alt="" src={person.avatar} referrerPolicy="no-referrer"/> :
    <span className="qp-avatar">{person?.name?.slice(0,1) || "坊"}</span>;
}

export function PartnerPanel({initial,close}:{initial:"pick"|"mem";close:()=>void}) {
  const {binding,character,name} = usePartner();
  const [error,setError] = useState("");
  const [items,setItems] = useState<MemoryEntry[]|null>(null);
  const [edit,setEdit] = useState<MemoryEntry|null>(null);
  const [busy,setBusy] = useState(false);
  const id = binding.characterId;
  const result=id && qaResults.get(id);
  useEffect(() => {
    if (!id || initial !== "mem") return;
    let seq = 0;
    const read = () => {
      const n = ++seq;
      void loadMemoryEntries(id).then(rows => {
        if (seq === n) setItems(rows.filter(m => m.metadata?.kind === "experience" && m.metadata?.source === "qa")
          .sort((a,b) => b.createdAt.localeCompare(a.createdAt)));
      }).catch(() => {if(seq === n) setError("无法读取共同经历");});
    };
    read();
    window.addEventListener("qa-experience-change",read);
    return () => { seq++; window.removeEventListener("qa-experience-change",read); };
  },[initial,id]);
  function choose(next:QaMemoryBinding) {
    try {
      if (selectQaPartner(next)) close();
      else setError("请等当前任务结束后再切换。");
    } catch { setError("无法保存工作伙伴设置"); }
  }
  async function change(m:MemoryEntry, remove=false) {
    if (busy || m.characterId !== id || (remove && !window.confirm("删除这段经历？工坊对话会保留。"))) return;
    setBusy(true);
    try {
      if (remove) await deleteMemoryEntry(m.id);
      else await saveMemoryEntry(await indexExperience({...m,content:m.content.trim(),updatedAt:new Date().toISOString()},binding.mode==="shared"));
      setEdit(null);
      window.dispatchEvent(new Event("qa-experience-change"));
    } catch {setError("操作失败，请重试");}
    finally {setBusy(false);}
  }
  return createPortal(<div className="qp-panel" role="dialog" aria-modal="true" onClick={e=>e.stopPropagation()}>
    <header><button type="button" disabled={busy} aria-label="返回" onClick={close}><ChevronLeft/></button>
      {initial==="pick"?"工作伙伴":"共同经历"}</header>
    {initial!=="pick" && binding.mode==="shared" && result && <p role="status">{result.label} {result.retry && <button onClick={result.retry}>重试</button>}</p>}
    {error && <p role="alert">{error}</p>}
    {initial==="pick" ? <>
      <small>更换伙伴会保留原有对话，另开新会话。</small>
      {[undefined,...loadCharacters()].map(c => {
        const key = c?.id ?? "";
        return <button className="qp-row" type="button" key={key} onClick={()=>key===id?close():choose({characterId:key,mode:"off"})}>
          <Avatar person={c}/><span>{c?.name ?? "小坊"}</span>{id===key && <Check size={18}/>}
        </button>;
      })}
    </> : <>
      <div className="qp-row"><Avatar person={character}/>{name}</div>
      {!items ? <small>读取中…</small> : !items.length && <small>还没有共同经历</small>}
      {items?.map(m=><article key={m.id}>
        <small>{new Date(m.createdAt).toLocaleString("zh-CN")}</small>
        {edit?.id===m.id ? <>
          <textarea maxLength={200} value={edit.content} onChange={e=>setEdit({...edit,content:e.target.value})}/>
          <button disabled={busy || !edit.content.trim()} onClick={()=>void change(edit)}>保存</button>
          <button disabled={busy} onClick={()=>setEdit(null)}>取消</button>
        </> : <>
          <p>{m.content}</p>
          <button disabled={busy||!!edit} onClick={()=>setEdit(m)}>编辑</button>
          <button disabled={busy||!!edit} onClick={()=>void change(m,true)}>删除</button>
        </>}
      </article>)}
    </>}
  </div>,document.body);
}

export function PartnerSettings() {
  const {binding,character,name}=usePartner();
  const [panel,setPanel]=useState<"pick"|"mem"|null>(null);
  const [error,setError]=useState("");
  function toggle() {
    try {
      const mode=binding.mode==="shared"?"off":"shared";
      setError(selectQaPartner({...binding,mode})?"":"请在任务结束后更改");
    } catch {setError("无法保存设置");}
  }
  return <>
    <button className="qp-row" onClick={()=>setPanel("pick")}><Avatar person={character}/><span>工作伙伴 · {name}</span><ChevronRight size={16}/></button>
    {character && <>
      <button role="switch" aria-checked={binding.mode==="shared"} className="qp-row" onClick={toggle}>
        <span>共享记忆</span><i className="qp-switch"/>
      </button>
      <small>{binding.mode==="read"?"沿用原来的只读设置。":""}开启后按需回忆，并额外调用当前模型提炼共同经历。请勿发送敏感资料。</small>
      <button className="qp-row" onClick={()=>setPanel("mem")}><BookOpen size={18}/><span>共同经历</span><ChevronRight size={16}/></button>
    </>}
    {error && <small role="alert">{error}</small>}
    {panel && <PartnerPanel initial={panel} close={()=>setPanel(null)}/>}
  </>;
}
