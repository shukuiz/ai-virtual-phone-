"use client";
import {cacheKey,forgetLease,interval,lifetime,retryDelay,verifyLease} from "@/lib/invite-lease";
import {useRef,useEffect,useState,type ReactNode} from "react";

type Identity = {id:string;site:boolean;role:"none"|"member"|"admin";error?:string};
type RecordRow = {id:string;kind:"site"|"card";note:string;hint:string;claimed_by:string|null;claimed_at:string|null;expires_at:string;revoked_at:string|null};
const endpoint="/api/material-access";
async function send(body:object) {
  const res=await fetch(endpoint,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),cache:"no-store"});
  const result=await res.json();
  if(!res.ok) throw new Error(result.error||"请稍后重试");
  return result;
}
const styles=<style>{`
.float-invite{display:grid;gap:12px;min-width:0;font-size:14px;line-height:1.6;overflow-wrap:anywhere}
.float-invite input,.float-invite select,.float-invite textarea,.float-invite button{font:inherit;color:inherit;background:transparent;min-width:0;max-width:100%;padding:10px 12px;border:1px solid #8995a955;border-radius:12px}
.float-invite input,.float-invite textarea{font-size:16px;width:100%;box-sizing:border-box}
.float-invite button{cursor:pointer}.float-invite button:disabled{opacity:.5}
.float-invite button.primary{background:#344a54;color:white}
.float-invite summary{font-weight:600;cursor:pointer;padding:8px 0}
.float-invite small{opacity:.8;user-select:text;-webkit-user-select:text}
.float-invite .pair{display:flex;gap:8px;flex-wrap:wrap}
.float-invite .pair>*{flex:1}
`}</style>;

function Activate({site,done}:{site:boolean;done:()=>void}){
  const [code,set]=useState(""),[busy,wait]=useState(false),[error,warn]=useState("");
  return <form className="float-invite" onSubmit={async e=>{
    e.preventDefault();wait(true);warn("");
    try{await send({action:"claim",kind:site?"site":"card",code});done()}
    catch(err){warn(err instanceof Error?err.message:"请联网后重试")}finally{wait(false)}
  }}>
    <input aria-label={site?"全站邀请码":"酒馆卡授权码"} autoComplete="off" placeholder={site?"全站邀请码 · SITE-…":"酒馆卡授权码 · CARD-…"} value={code} onChange={e=>set(e.target.value)}/>
    <button className="primary" disabled={busy||!code.trim()}>{site?"激活并进入":"激活酒馆卡"}</button>
    {error&&<span role="alert">{error}</span>}
  </form>
}

export function InviteGate({children,logout,subject}:{children:ReactNode;logout?:()=>void;subject?:string}){
  const [me,set]=useState<Identity|null>(null);
  const trigger=useRef(()=>{});
  const check=()=>trigger.current();
  useEffect(()=>{
    let closed=false,busy=false,failures=0,due=0,expires=0;
    let timer:number,expiry:number;
    const controller=new AbortController();
    const error={id:"",site:false,role:"none" as const,error:"暂时无法验证，请联网后重试。"};
    const current=()=>subject||document.cookie.match(/(?:^|;\s*)float_subject=([^;]+)/)?.[1]||"";
    function schedule(at:number){
      due=at;
      clearTimeout(timer);
      timer=window.setTimeout(wake,Math.max(0,at-Date.now()));
    }
    function expire(){
      if(expires&&Date.now()>=expires){
        expires=0;forgetLease();set(error);
      }
    }
    function grant(id:string,issued:number){
      expires=issued+lifetime;
      set({id,site:true,role:"none"});
      clearTimeout(expiry);
      expiry=window.setTimeout(expire,Math.max(0,expires-Date.now()));
      failures=0;
      schedule(issued+interval);
    }
    function revoke(data:Identity){
      clearTimeout(timer);clearTimeout(expiry);
      expires=0;due=Infinity;failures=0;
      forgetLease();set(data);
    }
    async function verify(){
      if(closed||busy)return;
      busy=true;
      const request=new AbortController();
      const abort=()=>request.abort();
      controller.signal.addEventListener("abort",abort);
      const timeout=window.setTimeout(abort,12000);
      try{
        const r=await fetch(endpoint,{cache:"no-store",signal:request.signal});
        if(closed)return;
        if(r.status===401||r.status===403){
          revoke({...error,error:r.status===401?"请重新登录":"当前账号没有访问权限。"});return;
        }
        if(!r.ok)throw Error();
        const data=await r.json();
        if(closed)return;
        if(typeof data?.id!=="string"||!data.id||typeof data.site!=="boolean")throw Error();
        if(subject&&data.id!==subject){revoke({...error,error:"账号已变化，请重新登录。"});return}
        if(!data.site){revoke(data);return}
        grant(data.id,Date.now());
        try{
          if(data.lease)localStorage.setItem(cacheKey,JSON.stringify(data.lease));
          else forgetLease();
        }catch{}
      }catch{
        if(closed)return;
        expire();
        if(!expires)set(error);
        schedule(Date.now()+retryDelay(failures++));
      }finally{
        clearTimeout(timeout);controller.signal.removeEventListener("abort",abort);busy=false;
      }
    }
    function wake(){
      expire();
      if(!document.hidden&&Date.now()>=due)void verify();
    }
    function online(){if(failures)void verify();else wake()}
    function changed(event:StorageEvent){
      if(event.key===cacheKey&&!event.newValue){close();set(error);location.reload()}
    }
    function close(){closed=true;controller.abort();clearTimeout(timer);clearTimeout(expiry)}
    trigger.current=()=>void verify();
    const key=document.querySelector<HTMLMetaElement>('meta[name="float-lease-key"]')?.content||"";
    void (async()=>{
      let raw="";
      try{raw=localStorage.getItem(cacheKey)||""}catch{}
      const cached=await verifyLease(raw,key,current());
      if(closed||busy||expires||due)return;
      if(cached&&cached.id===current())grant(cached.id,cached.issued);
      else void verify();
    })();
    window.addEventListener("storage",changed);
    window.addEventListener("online",online);
    document.addEventListener("visibilitychange",wake);
    window.addEventListener("pageshow",wake);
    return ()=>{
      close();
      window.removeEventListener("storage",changed);
      window.removeEventListener("online",online);
      document.removeEventListener("visibilitychange",wake);
      window.removeEventListener("pageshow",wake);
    }
  },[subject]);
  if(me?.site)return <>{children}</>;
  return <main style={{position:"fixed",inset:0,zIndex:99999,overflowY:"auto",background:"#f6f8fa",color:"#263941",display:"grid",placeItems:"center",padding:24}}>
    {styles}
    <section className="float-invite" style={{width:"100%",maxWidth:340}}>
      <strong style={{fontSize:30}}>Float</strong>
      {!me?"正在验证…":me.error||"欢迎来做客，请输入全站邀请码。"}
      {me&&!me.error&&<Activate site done={check}/>}
      {me?.id&&<details><summary>查看授权 ID</summary><small>{me.id}</small></details>}
      {me&&<button onClick={check}>重新验证</button>}
      {logout&&<button onClick={()=>{forgetLease();logout()}}>切换账号</button>}
    </section>
  </main>
}

export function InviteSettings(){
  const [me,set]=useState<Identity>();
  const refresh=()=>fetch(endpoint,{cache:"no-store"}).then(r=>r.json()).then(set).catch(()=>set(undefined));
  useEffect(()=>{void refresh()},[]);
  if(!me?.site)return null;
  return <section className="g-card float-invite">
    {styles}
    {me.role==="admin"?<details><summary>管理中心 · 邀请码</summary><Manager/></details>:
      me.role==="member"?<strong>酒馆卡已激活</strong>:
      <details><summary>授权码激活</summary><Activate site={false} done={refresh}/></details>}
  </section>
}

function Manager(){
  const [kind,choose]=useState("site"),[hours,expiry]=useState(24),[count,amount]=useState("1");
  const [note,remark]=useState(""),[codes,show]=useState(""),[msg,tell]=useState("");
  const [rows,list]=useState<RecordRow[]>([]),[offset,page]=useState(0),[busy,wait]=useState(false);
  async function run(action:string,start=0,id?:string){
    wait(true);tell("");
    try{
      if(action==="create")show((await send({action,kind,count:Number(count),hours,note})).codes.join("\n"));
      if(action==="revoke")await send({action,id});
      list(await send({action:"list",offset:start}));page(start);
    }catch(e){tell(e instanceof Error?e.message:"请稍后重试")}finally{wait(false)}
  }
  useEffect(()=>{void run("list")},[]);
  return <div className="float-invite">
    <div className="pair">
      <select aria-label="授权类型" value={kind} onChange={e=>choose(e.target.value)}><option value="site">全站邀请码</option><option value="card">酒馆卡授权码</option></select>
      <select aria-label="兑换期限" value={hours} onChange={e=>expiry(Number(e.target.value))}>{[1,24,168,720].map((n,i)=><option key={n} value={n}>{["1 小时","24 小时","7 天","30 天"][i]}内有效</option>)}</select>
    </div>
    <label>生成数量（1–50）<input type="number" min={1} max={50} value={count} onChange={e=>amount(e.target.value)}/></label>
    <input placeholder="备注，例如朋友昵称" maxLength={80} value={note} onChange={e=>remark(e.target.value)}/>
    <button disabled={busy} className="primary" onClick={()=>{if(!codes||confirm("新码将替换下方显示的内容，已经保存好了吗？"))void run("create")}}>生成一次性码</button>
    {codes&&<><small>完整码只显示这一次，请及时保存。</small><textarea readOnly rows={3} value={codes}/><button onClick={async()=>{try{await navigator.clipboard.writeText(codes);tell("已复制")}catch{tell("请长按选择并复制")}}}>复制全部</button></>}
    <span role="status">{msg}</span>
    <button disabled={busy} onClick={()=>run("list",offset)}>刷新授权记录</button>
    {!busy&&!rows.length&&"暂无记录"}
    {rows.map(r=><div key={r.id} style={{borderTop:"1px solid #8995a944",paddingTop:10}}>
      <strong>{r.kind==="site"?"全站":"酒馆卡"} · {r.hint} {r.note}</strong><br/>
      <small>{r.revoked_at?"已撤销":r.claimed_at?"已激活":Date.parse(r.expires_at)<=Date.now()?"已过期":"未使用"} · {new Date(r.claimed_at||r.expires_at).toLocaleString()} {r.claimed_at?"激活":"到期"}<br/>{r.claimed_by}</small>
      {!r.revoked_at&&<div><button disabled={busy} onClick={()=>{if(confirm("确认撤销这条授权？原码将永久失效。"))void run("revoke",offset,r.id)}}>撤销</button></div>}
    </div>)}
    <div className="pair"><button disabled={busy||!offset} onClick={()=>run("list",offset-30)}>上一页</button><button disabled={busy||rows.length<30} onClick={()=>run("list",offset+30)}>下一页</button></div>
  </div>
}