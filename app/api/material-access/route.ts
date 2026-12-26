import {issueLease} from "@/lib/server/invite-lease";
import { randomBytes } from "node:crypto";
import { NextRequest,NextResponse } from "next/server";
import { access,database,digest } from "@/lib/server/float-access";
import { isSelfHostedModeEnabled } from "@/lib/self-hosting";

export const dynamic = "force-dynamic";
const reply = (data:unknown,status=200)=>NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const fail = (error:string,status=400)=>reply({error},status);

export async function GET(req:NextRequest) {
  const fresh = isSelfHostedModeEnabled() && !/^[a-f0-9]{64}$/.test(req.cookies.get("float_device")?.value || "");
  const token = fresh ? randomBytes(32).toString("hex") : undefined;
  let response;
  try {
    const me = await access(req,token);
    response = me ? reply(me.site?{...me,lease:issueLease(me.id)}:me) : fail("请重新登录",401);
    if(isSelfHostedModeEnabled()&&me)response.cookies.set("float_subject",me.id,{path:"/",sameSite:"strict",secure:req.nextUrl.protocol==="https:",maxAge:365*86400});
  } catch {
    const device = token || req.cookies.get("float_device")?.value;
    response = reply({error:"授权服务未就绪，请检查数据库配置。",id:isSelfHostedModeEnabled() && device ? "device_"+await digest(device) : undefined},503);
  }
  if(token) response.cookies.set("float_device",token,{path:"/",httpOnly:true,sameSite:"strict",secure:req.nextUrl.protocol==="https:",maxAge:365*86400});
  return response;
}

export async function POST(req:NextRequest) {
  if(req.headers.get("origin")!==req.nextUrl.origin || !req.headers.get("content-type")?.startsWith("application/json")) return fail("请求来源无效",403);
  try {
    const me = await access(req);
    if(!me) return fail("请刷新页面后重试",401);
    const {action,kind,code,count,hours,note,id,offset=0} = await req.json();
    const valid = kind==="site" || kind==="card";
    if(action==="claim") {
      if(!valid || typeof code!=="string" || !/^(SITE|CARD)-[A-F0-9]{32}$/.test(code.trim().toUpperCase())) return fail("请检查邀请码格式");
      if(kind==="site" ? me.site : !me.site || me.role!=="none") return fail("请检查当前授权状态");
      const ok = await database<boolean>("rpc/float_claim",{method:"POST",body:JSON.stringify({
        p_digest:await digest(code.trim().toUpperCase()),p_kind:kind,p_subject:me.id
      })});
      return ok ? reply({ok}) : fail("邀请码类型不符、已使用、过期或已撤销");
    }
    if(me.role!=="admin") return fail("仅管理员可操作",403);
    if(action==="list" && Number.isSafeInteger(offset) && offset>=0)
      return reply(await database("float_invites?select=id,kind,hint,note,created_at,expires_at,claimed_by,claimed_at,revoked_at&order=created_at.desc,id.desc&limit=30&offset="+offset));
    if(action==="revoke" && typeof id==="string" && /^[a-f0-9-]{36}$/.test(id)) {
      await database("float_invites?id=eq."+id+"&revoked_at=is.null",{method:"PATCH",body:JSON.stringify({revoked_at:new Date().toISOString()})});
      return reply({ok:true});
    }
    if(action==="create" && valid && Number.isInteger(count) && count>=1 && count<=50 && [1,24,168,720].includes(hours) && typeof note==="string" && note.length<=80) {
      const codes = Array.from({length:count},()=>kind.toUpperCase()+"-"+randomBytes(16).toString("hex").toUpperCase());
      const expires_at = new Date(Date.now()+hours*3600000).toISOString();
      const rows = await Promise.all(codes.map(async c=>({digest:await digest(c),kind,hint:c.slice(-6),note,expires_at})));
      await database("float_invites",{method:"POST",body:JSON.stringify(rows)});
      return reply({codes});
    }
    return fail("请检查参数");
  } catch { return fail("授权服务暂不可用，请检查数据库配置",503); }
}