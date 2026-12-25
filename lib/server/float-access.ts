import type { NextRequest } from "next/server";
import { ACCOUNT_SESSION_COOKIE } from "../account-cookie-constants";
import { isSelfHostedModeEnabled } from "../self-hosting";
import { supabaseRestFetch } from "./supabase-rest";

export async function digest(value:string) {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n=>n.toString(16).padStart(2,"0")).join("");
}

// Neon fallback: when FLOAT_DATABASE_URL is set, invite queries run against a
// plain Postgres (Neon HTTP SQL API) instead of Supabase PostgREST. Only the
// float_invites paths used by material-access are translated.
async function neonQuery(query:string, params:unknown[] = []) {
  const url = (process.env.DATABASE_URL || process.env.FLOAT_DATABASE_URL || "").trim();
  const host = new URL(url).host.replace("-pooler", "");
  const response = await fetch(`https://${host}/sql`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Neon-Connection-String": url },
    body: JSON.stringify({ query, params }),
    cache: "no-store",
  });
  if (!response.ok) { console.error("float neon query failed", response.status, (await response.text()).slice(0, 300)); throw new Error("授权服务未就绪，请检查数据库配置。"); }
  const data = await response.json() as { rows?: Record<string,unknown>[] };
  return data.rows ?? [];
}

async function neonDatabase<T>(path:string, init?:RequestInit): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
  if (path === "rpc/float_claim" && method === "POST") {
    const rows = await neonQuery("select public.float_claim($1,$2,$3) as ok",
      [body.p_digest, body.p_kind, body.p_subject]);
    return (rows[0]?.ok === true) as T;
  }
  const [table, queryString = ""] = path.split("?");
  if (table !== "float_invites") throw new Error("授权服务未就绪，请检查数据库配置。");
  if (method === "POST") {
    const rows = Array.isArray(body) ? body : [body];
    for (const row of rows) {
      await neonQuery(
        "insert into public.float_invites (digest,kind,hint,note,expires_at) values ($1,$2,$3,$4,$5)",
        [row.digest, row.kind, row.hint, row.note ?? "", row.expires_at]);
    }
    return [] as T;
  }
  const params = new URLSearchParams(queryString);
  if (method === "PATCH") {
    const id = (params.get("id") || "").replace(/^eq\./, "");
    await neonQuery(
      "update public.float_invites set revoked_at = $1 where id = $2 and revoked_at is null",
      [body.revoked_at, id]);
    return [] as T;
  }
  const select = (params.get("select") || "kind").split(",")
    .filter(c => /^[a-z_]+$/.test(c)).join(",");
  const where: string[] = [], values: unknown[] = [];
  const claimedBy = params.get("claimed_by");
  if (claimedBy?.startsWith("eq.")) { values.push(claimedBy.slice(3)); where.push(`claimed_by = $${values.length}`); }
  if (params.get("revoked_at") === "is.null") where.push("revoked_at is null");
  let sql = `select ${select} from public.float_invites`;
  if (where.length) sql += " where " + where.join(" and ");
  if (params.get("order")) sql += " order by created_at desc, id desc";
  const limit = Number(params.get("limit")), offset = Number(params.get("offset"));
  if (Number.isSafeInteger(limit) && limit > 0) sql += ` limit ${limit}`;
  if (Number.isSafeInteger(offset) && offset > 0) sql += ` offset ${offset}`;
  return await neonQuery(sql, values) as T;
}

export async function database<T>(path:string, init?:RequestInit) {
  if (process.env.DATABASE_URL || process.env.FLOAT_DATABASE_URL) return neonDatabase<T>(path, init);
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
