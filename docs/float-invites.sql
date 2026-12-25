-- Run in the site's Supabase SQL editor. No account tables required for device mode.
create table if not exists public.float_invites (
 id uuid primary key default gen_random_uuid(),
 digest text unique not null,
 kind text not null check(kind in ('site','card')),
 hint text not null, note text not null default '',
 created_at timestamptz not null default now(), expires_at timestamptz not null,
 claimed_by text, claimed_at timestamptz, revoked_at timestamptz
);
alter table public.float_invites enable row level security;
revoke all on public.float_invites from public, anon, authenticated;
grant select,insert,update on public.float_invites to service_role;
create unique index if not exists float_active_kind on public.float_invites(claimed_by,kind)
 where claimed_by is not null and revoked_at is null;

create or replace function public.float_claim(p_digest text,p_kind text,p_subject text)
returns boolean language plpgsql security invoker set search_path = public as $$
begin
 if p_subject is null or p_subject='' then return false; end if;
 if p_kind='card' then
   perform 1 from float_invites where claimed_by=p_subject and kind='site' and revoked_at is null for update;
   if not found then return false; end if;
 end if;
 update float_invites set claimed_by=p_subject,claimed_at=now()
 where digest=p_digest and kind=p_kind and claimed_by is null and revoked_at is null and expires_at>now();
 return found;
exception when unique_violation then return false;
end $$;
revoke execute on function public.float_claim(text,text,text) from public,anon,authenticated;
grant execute on function public.float_claim(text,text,text) to service_role;

-- Registration and site activation roll back together on any error.
create or replace function public.float_register(p_id text,p_username text,p_password_hash text,p_display_name text,p_code text)
returns jsonb language plpgsql security invoker set search_path = public as $$
begin
 if not public.float_claim(p_code,'site',p_id) then raise exception 'activation_code_disabled'; end if;
 insert into public.app_users(id,username,password_hash,display_name,status,activated_at,last_login_at)
 values(p_id,p_username,p_password_hash,p_display_name,'active',now(),now());
 return jsonb_build_object('id',p_id,'username',p_username,'display_name',p_display_name,'status','active');
end $$;
revoke execute on function public.float_register(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.float_register(text,text,text,text,text) to service_role;