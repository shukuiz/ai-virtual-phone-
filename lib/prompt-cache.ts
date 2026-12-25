const key = "float.prompt-cache.v1";
export const cacheDefaults = {enabled:true, stable:true, late:true, followSummary:false, minutes:20};
export function cacheOptions() {
    try {
        const v=JSON.parse(localStorage.getItem(key) || "{}");
        return {enabled:v.enabled!==false,stable:v.stable!==false,late:v.late!==false,followSummary:v.followSummary===true,
            minutes:[1,5,10,15,20,30,60].includes(v.minutes)?Number(v.minutes):20};
    } catch {return cacheDefaults;}
}
export function saveCacheOptions(next:typeof cacheDefaults) {
    localStorage.setItem(key,JSON.stringify(next));
}
export function promptClock(now=new Date()) {
    const {enabled,minutes}=cacheOptions();
    if (!enabled) return now;
    const t=new Date(now);
    t.setMinutes(Math.floor(t.getMinutes()/minutes)*minutes,0,0);
    return t;
}

// Move only generated context within adjacent system instructions at the same depth.
export function orderContext<T extends {marker:string;role:string;depth:number;fromHistory?:boolean}>(blocks:T[],depth:number) {
    const prefs=cacheOptions();
    if (!prefs.enabled || !prefs.late) return;
    const dynamic=new Set(["calendarSchedule","memoryLongTerm","timeContext"]);
    const eligible=(b:T)=>b.role==="system" && !b.fromHistory && b.depth===depth;
    for(let i=0;i<blocks.length;) {
        if(!eligible(blocks[i])) {i++;continue;}
        let end=i+1;
        while(end<blocks.length && eligible(blocks[end])) end++;
        const group=blocks.slice(i,end);
        group.sort((a,b)=>Number(dynamic.has(a.marker))-Number(dynamic.has(b.marker)));
        group.forEach((b,k)=>{blocks[i+k]=b;});
        i=end;
    }
}
