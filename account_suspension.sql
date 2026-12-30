-- Account suspension enforcement.
-- Run once in Supabase → SQL Editor. Additive and repeatable (safe to re-run).
-- Depends on public.users, public.is_admin() and Clerk third-party auth.
begin;

-- ── 1. Users cannot change their own status or role ──────────────────────
-- "users_update_own_or_admin" lets a user update their own row (profile
-- edits), but Postgres RLS cannot restrict columns, so without this a
-- suspended user could set status back to 'active', and any user could set
-- role = 'admin'. Admins, the service role, the SQL editor and SECURITY
-- DEFINER functions (which run as their owner) are unaffected.
create or replace function public.protect_user_privileged_columns()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user not in ('authenticated', 'anon') or public.is_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.role is distinct from 'user' or new.status is distinct from 'active' then
      raise exception 'New accounts must start as an active user' using errcode = '42501';
    end if;
  elsif new.role is distinct from old.role or new.status is distinct from old.status then
    raise exception 'Only an admin can change account role or status' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_user_privileged_columns on public.users;
create trigger protect_user_privileged_columns
before insert or update on public.users
for each row execute function public.protect_user_privileged_columns();

-- ── 2. Suspended accounts cannot move money ──────────────────────────────
-- Every user money action (deposit, withdrawal, buy/sell, invest, top-up,
-- payout claims, copy trades, airdrop claims) writes one of the tables
-- below, either directly or through an RPC. Triggers still see the caller's
-- JWT inside SECURITY DEFINER RPCs, so one guard covers them all.
-- Admin actions (e.g. approving a deposit) pass because the caller is admin.

-- SECURITY DEFINER so the lookup works regardless of users' RLS.
create or replace function public.caller_account_status()
returns text language sql stable security definer set search_path = '' as $$
  select status from public.users where id = auth.jwt() ->> 'sub';
$$;
revoke all on function public.caller_account_status() from public;
grant execute on function public.caller_account_status() to anon, authenticated, service_role;

create or replace function public.block_suspended_accounts()
returns trigger language plpgsql set search_path = '' as $$
begin
  if public.caller_account_status() in ('suspended', 'banned') and not public.is_admin() then
    raise exception 'This account is suspended. Please contact support.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists block_suspended_accounts on public.transactions;
create trigger block_suspended_accounts before insert or update on public.transactions
for each row execute function public.block_suspended_accounts();

drop trigger if exists block_suspended_accounts on public.active_investments;
create trigger block_suspended_accounts before insert or update on public.active_investments
for each row execute function public.block_suspended_accounts();

drop trigger if exists block_suspended_accounts on public.copy_trades;
create trigger block_suspended_accounts before insert or update on public.copy_trades
for each row execute function public.block_suspended_accounts();

drop trigger if exists block_suspended_accounts on public.portfolio_assets;
create trigger block_suspended_accounts before insert or update on public.portfolio_assets
for each row execute function public.block_suspended_accounts();

drop trigger if exists block_suspended_accounts on public.airdrop_claims;
create trigger block_suspended_accounts before insert or update on public.airdrop_claims
for each row execute function public.block_suspended_accounts();

commit;
