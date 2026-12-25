import type { NextRequest } from "next/server";
import { ACCOUNT_SESSION_COOKIE } from "../account-cookie-constants";
import { isSelfHostedModeEnabled } from "../self-hosting";
import { supabaseRestFetch } from "./supabase-rest";

export async function digest(value:string) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,"0")).join("");
}

export async function database<T>(path:string, init?:RequestInit) {
  const result = await supabaseRestFetch<T>(path,init);
  if (!result.ok) throw new Error("授权服务未就绪，请检查数据库配置。");
  return result.data;
}

export async function access(req:NextRequest, newToken?:string) {
  let id = "", admin = false;
  if (isSelfHostedModeEnabled()) {
    const token = newToken || req.cookies.get("float_device")?.value || "";
    if (!/^[a-f0-9]{64}$/.test(token)) return null;
    id = "device_" + await digest(token);
    admin = !!process.env.FLOAT_ADMIN_DEVICES?.split(",").some(s=>s.trim()===id);
  } else {
    const session = req.cookies.get(ACCOUNT_SESSION_COOKIE)?.value;
    if (!session) return null;
    const [row] = await database<{user_id:string}[]>("app_sessions?select=user_id&token_hash=eq."+await digest(session)+"&expires_at=gt."+encodeURIComponent(new Date().toISOString()));
    if (!row) return null;
    id = row.user_id;
    const [user] = await database<{role:string}[]>("app_users?select=role&id=eq."+encodeURIComponent(id)+"&status=eq.active");
    if (!user) return null;
    admin = user.role==="admin";
  }
  const grants = admin ? [] : await database<{kind:string}[]>("float_invites?select=kind&claimed_by=eq."+encodeURIComponent(id)+"&revoked_at=is.null");
  const site = admin || grants.some(g=>g.kind==="site");
  const role = admin ? "admin" : site && grants.some(g=>g.kind==="card") ? "member" : "none";
  return {id,site,role};
}