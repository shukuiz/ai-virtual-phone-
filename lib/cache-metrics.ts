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
    const rate=c==null ? "服务商未提供缓存读取量" :
        p && c>=0 && c<=p ? (c===0 ? "本次没有读到缓存" : "重复利用了 "+(100*c/p).toFixed(1)+"% 的输入") :
        "用量数据不足，无法计算比例";
    let result="还没有可对比的记录";
    if(a && b) {
        const i=b.findIndex((x,j)=>a[j]?.hash!==x.hash);
        const index=i<0 ? b.length : i;
        const marker=b[index]?.marker || a[index]?.marker || "";
        const names: Record<string,string> = {
            personaDescription:"你的资料", charDescription:"角色人设", characterRelations:"角色关系",
            clockGuide:"时间说明", timeContext:"当前时间", memoryLongTerm:"长期记忆",
            calendarSchedule:"日程", "shortTermMemory-open":"近期聊天的开头",
        };
        const label=/history|^user$|^assistant$/i.test(marker) ? "聊天记录" :
            /memory/i.test(marker) ? "记忆" : /timeContext|clockGuide/i.test(marker) ? "时间信息" :
            /calendar/i.test(marker) ? "日程" : "系统提示或角色设定";
        if(index===a.length && b.length>a.length) result="前面的内容没变，只在末尾增加了内容";
        else if(!marker) result="对比范围内的文字没变";
        else if(Object.prototype.hasOwnProperty.call(names,marker)) result="最先变化的是"+names[marker];
        else if(marker.includes("+")) result="第 "+(index+1)+" 段的多项内容合在一起，无法确定具体哪一项变了";
        else if(/^history\s*\[0\]/i.test(marker)) result="最早发给 AI 的聊天内容变了，可能是旧消息移出了本次请求";
        else if(label==="系统提示或角色设定" && marker!=="system") result="最先变化的提示是「"+marker.slice(0,48)+"」";
        else result="从第 "+(index+1)+" 段开始不同，涉及"+label;
    }
    return rate+"。"+result+"。";
}
