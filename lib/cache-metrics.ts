import type {DebugInfo} from "./api-log-store";
type Request = Omit<DebugInfo,"timestamp"|"id">;
const historyKey="float.cache.days.v1";
export type Day={count:number; measured:number; input:number; read:number; writes:number; written:number};
export function dayKey(d=new Date()) {
    return [d.getFullYear(),String(d.getMonth()+1).padStart(2,"0"),String(d.getDate()).padStart(2,"0")].join("-");
}
export function days():Record<string,Day> {
    try {return JSON.parse(localStorage.getItem(historyKey)||"{}") || {};} catch {return {};}
}
export function recordUsage(entry:Request) {
    const data=days(),key=dayKey();
    const row=data[key]??{count:0,measured:0,input:0,read:0,writes:0,written:0};
    const {prompt_tokens:p,cached_tokens:c,cache_write_tokens:w}=entry.usage??{};
    row.count++;
    if(typeof p==="number" && typeof c==="number" && p>=c && c>=0){
        row.input+=p; row.read+=c; row.measured++;
    }
    if(typeof w==="number" && w>=0){row.writes++;row.written+=w;}
    data[key]=row;
    localStorage.setItem(historyKey,JSON.stringify(Object.fromEntries(Object.entries(data).sort(([a],[b])=>b.localeCompare(a)).slice(0,30))));
}
export function fingerprint(messages:Request["messages"]) {
    let hash=2166136261;
    return messages.map(m=>{
        const value=m.role+"\0"+m.content+"\0";
        for(let i=0;i<value.length;i++) hash=Math.imul(hash^value.charCodeAt(i),16777619);
        return {hash:hash>>>0,marker:m.marker || m.role};
    }).slice(0,256);
}
export function diagnosis(log:DebugInfo,logs:DebugInfo[]) {
    const old=logs.filter(x=>x.timestamp<log.timestamp && x.model===log.model && x.characterName===log.characterName &&
        x.source===log.source && x.channel===log.channel).sort((a,b)=>b.timestamp.localeCompare(a.timestamp))[0];
    const a=old?.cacheTrace,b=log.cacheTrace;
    const p=log.usage?.prompt_tokens,c=log.usage?.cached_tokens;
    const rate=p && c!=null && c<=p ? (100*c/p).toFixed(1)+"%" : "未知";
    let result="暂无可比较的记录";
    if(a && b) {
        const i=b.findIndex((x,j)=>a[j]?.hash!==x.hash);
        const index=i<0 ? b.length : i;
        const names:Record<string,string>={memoryLongTerm:"长期记忆",memoryCore:"核心记忆",timeContext:"时间背景",calendarSchedule:"日程",user:"用户消息",assistant:"角色回复",system:"系统提示"};
        const marker=b[index]?.marker || a[index]?.marker;
        result=marker ? "第 "+(index+1)+" 段开始变化 · "+(names[marker]||marker) : "对比范围内的文本一致";
    }
    return "命中率 "+rate+" · "+result;
}
