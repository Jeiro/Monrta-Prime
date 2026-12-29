begin;
insert into public.users(id,email,role) values
('kyc_a','kyc-a@example.invalid','user'),
('kyc_b','kyc-b@example.invalid','user'),
('kyc_admin','kyc-admin@example.invalid','admin');

-- ── User A uploads and submits ───────────────────────────────────────────
select set_config('request.jwt.claims','{"sub":"kyc_a","role":"authenticated"}',true);
set local role authenticated;
insert into storage.objects(bucket_id,name) values
('kyc-documents','kyc_a/front.png'), ('kyc-documents','kyc_a/back.png');
do $$ begin
 begin
  insert into storage.objects(bucket_id,name) values('kyc-documents','kyc_b/forged.png');
  raise exception 'SECURITY TEST FAILED: upload into another user''s folder accepted';
 exception when insufficient_privilege then null;
 end;
 begin
  insert into public.kyc_submissions(user_id,document_type,status,front_image,back_image)
  values('kyc_a','Government ID','approved','kyc_a/front.png','kyc_a/back.png');
  raise exception 'SECURITY TEST FAILED: user submitted as approved';
 exception when others then
  if sqlerrm not like '%Only an admin%' then raise; end if;
 end;
 begin
  insert into public.kyc_submissions(user_id,document_type,status,front_image,back_image)
  values('kyc_a','Government ID','pending','','');
  raise exception 'SECURITY TEST FAILED: submission without images accepted';
 exception when others then
  if sqlerrm not like '%front of your document%' then raise; end if;
 end;
 begin
  insert into public.kyc_submissions(user_id,document_type,status,front_image,back_image)
  values('kyc_a','Driver''s License','pending','kyc_a/front.png','');
  raise exception 'SECURITY TEST FAILED: card without back image accepted';
 exception when others then
  if sqlerrm not like '%back of your document%' then raise; end if;
 end;
 begin
  insert into public.kyc_submissions(user_id,document_type,status,front_image,back_image)
  values('kyc_a','Government ID','pending','kyc_a/missing.png','kyc_a/back.png');
  raise exception 'SECURITY TEST FAILED: nonexistent image accepted';
 exception when others then
  if sqlerrm not like '%existing upload%' then raise; end if;
 end;
end $$;

-- Valid submission; a forged review note is wiped.
insert into public.kyc_submissions(user_id,document_type,status,front_image,back_image,admin_notes)
values('kyc_a','Government ID','pending','kyc_a/front.png','kyc_a/back.png','self-approved lol');
do $$ begin
 assert (select admin_notes='' from public.kyc_submissions where user_id='kyc_a'), 'User wrote review notes';
end $$;
do $$ begin
 begin
  update public.kyc_submissions set status='approved' where user_id='kyc_a';
  raise exception 'SECURITY TEST FAILED: user self-approved via update';
 exception when others then
  if sqlerrm not like '%Only an admin%' then raise; end if;
 end;
 update storage.objects set name='kyc_a/replaced.png' where bucket_id='kyc-documents' and name='kyc_a/front.png';
 assert not found, 'Image was overwritten';
 delete from storage.objects where bucket_id='kyc-documents' and name='kyc_a/front.png';
 assert not found, 'Image was deleted';
end $$;
reset role;

-- ── User B cannot see A's images or reuse them ────────────────────────────
select set_config('request.jwt.claims','{"sub":"kyc_b","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 assert not exists(select 1 from storage.objects where bucket_id='kyc-documents' and name like 'kyc_a/%'), 'Other user read ID images';
 assert not exists(select 1 from public.kyc_submissions where user_id='kyc_a'), 'Other user read KYC row';
 begin
  insert into public.kyc_submissions(user_id,document_type,status,front_image)
  values('kyc_b','Passport','pending','kyc_a/front.png');
  raise exception 'SECURITY TEST FAILED: another user''s image reused';
 exception when others then
  if sqlerrm not like '%existing upload%' then raise; end if;
 end;
end $$;
insert into storage.objects(bucket_id,name) values ('kyc-documents','kyc_b/passport.png');
insert into public.kyc_submissions(user_id,document_type,status,front_image)
values('kyc_b','Passport','pending','kyc_b/passport.png');
reset role;

-- ── Admin sees the images and can approve ────────────────────────────────
select set_config('request.jwt.claims','{"sub":"kyc_admin","role":"authenticated"}',true);
set local role authenticated;
do $$ begin
 assert (select count(*)=2 from storage.objects where bucket_id='kyc-documents' and name like 'kyc_a/%'), 'Admin cannot read ID images';
end $$;
update public.kyc_submissions set status='approved', admin_notes='Looks good', reviewed_at=now() where user_id='kyc_a';
reset role;

do $$ begin
 assert (select status='approved' and admin_notes='Looks good' from public.kyc_submissions where user_id='kyc_a'), 'Admin approval not saved';
 assert (select status='pending' from public.kyc_submissions where user_id='kyc_b'), 'Passport submission not saved';
 assert (select not public from storage.buckets where id='kyc-documents'), 'Bucket is public';
end $$;
rollback;
select 'PASS: private ID images, own-folder uploads, required images, no self-approval, no image reuse, immutable uploads, admin review.';
