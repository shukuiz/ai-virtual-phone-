import {createPrivateKey,createPublicKey,hkdfSync,sign} from "node:crypto";

// Domain-separated key. Only the public verifier is included in the HTML.
function privateKey(){
 const secret=process.env.FLOAT_LEASE_SECRET||process.env.DATABASE_URL||process.env.FLOAT_DATABASE_URL||process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_SECRET_KEY;
 if(!secret)return;
 const seed=hkdfSync("sha256",secret,"Float","site-only offline lease v1",32);
 return createPrivateKey({key:Buffer.concat([Buffer.from("302e020100300506032b657004220420","hex"),Buffer.from(seed)]),format:"der",type:"pkcs8"});
}
export function leasePublicKey(){
 const key=privateKey();
 return key?createPublicKey(key).export({format:"der",type:"spki"}).toString("base64"):"";
}
export function issueLease(id:string,now=Date.now()){
 const key=privateKey();
 if(!key)return;
 const payload=JSON.stringify({scope:"float-site-v1",id,issued:now,until:now+86400000});
 return {payload,signature:sign(null,Buffer.from(payload),key).toString("base64")};
}
