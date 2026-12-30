begin;
insert into public.users(id,email,name,role,status,balance) values
('acct_a','a@example.invalid','Active user','user','active',100),
('acct_s','s@example.invalid','Suspended user','user','suspended',100),
('acct_admin','admin@example.invalid','Admin','admin','active',0);

-- ── Active user ──────────────────────────────────────────────────────────
select set_config('request.jwt.claims','{"sub":"acct_a","role":"authenticated"}',true);
set local role authenticated;
update public.users set name = 'Renamed' where id = 'acct_a';   -- profile edits still work
select public.create_withdrawal_transaction('w_a','acct_a',10,'USD','USDT','addr');
do $$ begin
 begin
  update public.users set role = 'admin' where id = 'acct_a';
  raise exception 'SECURITY TEST FAILED: user made themselves admin';
 exception when others then if sqlerrm not like '%Only an admin%' then raise; end if; end;
 begin
  update public.users set status = 'banned' where id = 'acct_a';
  raise exception 'SECURITY TEST FAILED: user changed own status';
 exception when others then if sqlerrm not like '%Only an admin%' then raise; end if; end;
end $$;
reset role;

-- A brand-new account cannot be created as admin.
select set_config('request.jwt.claims','{"sub":"acct_new","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 begin
  insert into public.users(id,email,role) values ('acct_new','new@example.invalid','admin');
  raise exception 'SECURITY TEST FAILED: account created as admin';
 exception when others then if sqlerrm not like '%active user%' then raise; end if; end;
end $$;
insert into public.users(id,email) values ('acct_new','new@example.invalid');  -- normal sign-up works
reset role;

-- ── Suspended user ───────────────────────────────────────────────────────
select set_config('request.jwt.claims','{"sub":"acct_s","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 begin
  perform public.create_withdrawal_transaction('w_s','acct_s',10,'USD','USDT','addr');
  raise exception 'SECURITY TEST FAILED: suspended user withdrew through RPC';
 exception when others then if sqlerrm not like '%account is suspended%' then raise; end if; end;
 begin
  insert into public.transactions(id,user_id,type,amount,currency,status) values('d_s','acct_s','deposit',50,'USD','pending');
  raise exception 'SECURITY TEST FAILED: suspended user created a deposit';
 exception when others then if sqlerrm not like '%account is suspended%' then raise; end if; end;
 begin
  update public.users set status = 'active' where id = 'acct_s';
  raise exception 'SECURITY TEST FAILED: suspended user reinstated themselves';
 exception when others then if sqlerrm not like '%Only an admin%' then raise; end if; end;
 assert (select count(*)=1 from public.users where id='acct_s'), 'Suspended user cannot read own profile';
end $$;
reset role;

do $$ begin
 assert (select balance=100 from public.users where id='acct_s'), 'Suspended balance changed';
 assert not exists(select 1 from public.transactions where user_id='acct_s'), 'Suspended user transaction saved';
 assert (select balance=90 and name='Renamed' from public.users where id='acct_a'), 'Active user actions broke';
end $$;

-- ── Admin ────────────────────────────────────────────────────────────────
select set_config('request.jwt.claims','{"sub":"acct_admin","role":"authenticated"}',true);
set local role authenticated;
update public.users set status = 'suspended' where id = 'acct_a';
update public.users set status = 'active' where id = 'acct_s';
select public.approve_withdrawal_transaction('w_a','Approved');  -- admin can still act on a suspended user's records
reset role;

-- Reinstated user can transact again; newly suspended one cannot.
select set_config('request.jwt.claims','{"sub":"acct_s","role":"authenticated"}',true);
set local role authenticated;
select public.create_withdrawal_transaction('w_s2','acct_s',5,'USD','USDT','addr');
reset role;
select set_config('request.jwt.claims','{"sub":"acct_a","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 begin
  perform public.create_withdrawal_transaction('w_a2','acct_a',5,'USD','USDT','addr');
  raise exception 'SECURITY TEST FAILED: newly suspended user withdrew';
 exception when others then if sqlerrm not like '%account is suspended%' then raise; end if; end;
end $$;
reset role;

do $$ begin
 assert (select status='completed' from public.transactions where id='w_a'), 'Admin approval blocked';
 assert (select balance=95 from public.users where id='acct_s'), 'Reinstated user withdrawal failed';
 assert (select status='suspended' from public.users where id='acct_a'), 'Admin suspend not saved';
end $$;
rollback;
select 'PASS: no self role/status change, no admin sign-up, suspended users blocked in RPCs and direct writes, admin suspend/reinstate and review still work.';
