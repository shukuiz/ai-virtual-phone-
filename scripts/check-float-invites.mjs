import {strict as assert} from "node:assert";
import {createJiti} from "jiti";
import {fileURLToPath} from "node:url";
import {NextRequest} from "next/server.js";
const jit=createJiti(import.meta.url,{alias:{"@":fileURLToPath(new URL("../",import.meta.url))}});
const {GET,POST}=await jit.import("../app/api/material-access/route.ts");
Object.assign(process.env,{NEXT_PUBLIC_SELF_HOSTED_MODE:"true",SUPABASE_URL:"https://test.invalid",SUPABASE_SERVICE_ROLE_KEY:"mock",FLOAT_ADMIN_DEVICES:""});
const origin="https://example.org", url=origin+"/api/material-access";
const rows=[];
globalThis.fetch=async (path,init)=>{
  const u=new URL(path),q=u.searchParams,b=JSON.parse(init.body||"null");
  if(path.endsWith("/rpc/float_claim")){
    const row=rows.find(r=>r.kind===b.p_kind&&r.digest===b.p_digest&&!r.claimed_by&&!r.revoked_at);
    if(row)row.claimed_by=b.p_subject;
    return Response.json(!!row);
  }
  if(init.method==="POST")rows.push(...b.map(r=>({...r,id:crypto.randomUUID()})));
  if(init.method==="PATCH")Object.assign(rows.find(r=>"eq."+r.id===q.get("id")),b);
  return Response.json(rows.filter(r=>"eq."+r.claimed_by===q.get("claimed_by")&&!r.revoked_at));
};
const open=async()=>{const r=await GET(new NextRequest(url));return "float_device="+r.cookies.get("float_device").value};
const admin=await open(),user=await open();
const me=async cookie=>(await GET(new NextRequest(url,{headers:{cookie}}))).json();
process.env.FLOAT_ADMIN_DEVICES=(await me(admin)).id;
const post=(cookie,body,from=origin)=>POST(new NextRequest(url,{method:"POST",headers:{cookie,origin:from,"content-type":"application/json"},body:JSON.stringify(body)}));
assert.equal((await me(user)).site,false);
assert.equal((await post(user,{action:"list"})).status,403);
assert.equal((await post(admin,{action:"list"},"https://else.invalid")).status,403);
const make=async kind=>(await (await post(admin,{action:"create",count:2,note:"test",hours:24,kind})).json()).codes[0];
const site=await make("site"),card=await make("card");
const claim=async(kind,code,cookie=user)=>(await post(cookie,{action:"claim",kind,code})).status;
assert.equal(await claim("card",card),400);
assert.equal(await claim("site",card),400);
assert.equal(await claim("site",site),200);
assert.equal(await claim("site",site,await open()),400);
assert.equal((await me(user)).role,"none");
assert.equal(await claim("card",card),200);
assert.equal((await me(user)).role,"member");
for(const i of [2,0]){
  assert.equal((await post(admin,{action:"revoke",id:rows[i].id})).status,200);
  assert.equal((await me(user)).role,"none");
  assert.equal((await me(user)).site,i===2);
}
console.log("Float invite routes passed");