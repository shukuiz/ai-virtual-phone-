export const cacheKey="float.site-lease.v1";
export const interval=7200000, lifetime=86400000;
export const retryDelay=(failures:number)=>[10000,30000,120000][failures]??300000;
export function forgetLease(){
 try{localStorage.removeItem(cacheKey)}catch{}
}
export async function verifyLease(raw:string, publicKey:string,subject:string,now=Date.now()){
 try{
  if(!publicKey||!subject||!raw)return null;
  const {payload,signature}=JSON.parse(raw);
  const bytes=(str:string)=>Uint8Array.from(atob(str),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey("spki",bytes(publicKey),"Ed25519",false,["verify"]);
  if(!await crypto.subtle.verify("Ed25519",key,bytes(signature),new TextEncoder().encode(payload)))return null;
  const {scope,id,issued,until}=JSON.parse(payload);
  if(scope!=="float-site-v1"||id!==subject||!Number.isSafeInteger(issued)||until!==issued+lifetime||now<issued||now>=until)return null;
  return {id:String(id),issued:Number(issued),until:Number(until)};
 }catch{return null}
}
