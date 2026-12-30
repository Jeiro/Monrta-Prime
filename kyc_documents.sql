-- KYC document images: private storage + validation.
-- Run once in Supabase → SQL Editor. Additive and repeatable (safe to re-run).
-- Depends on public.kyc_submissions, public.is_admin() and Clerk third-party auth.
begin;

-- ── Storage bucket ────────────────────────────────────────────────────────
-- Private. Files live at <clerk user id>/<uuid>.<ext>; only the owner and
-- admins can read them, only the owner can upload, nobody edits or deletes
-- (they are evidence attached to a verification decision).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('kyc-documents', 'kyc-documents', false, 5242880,
        array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "kyc_documents_insert_own" on storage.objects;
create policy "kyc_documents_insert_own" on storage.objects for insert to authenticated
with check (bucket_id = 'kyc-documents'
  and (storage.foldername(name))[1] = (auth.jwt() ->> 'sub'));

drop policy if exists "kyc_documents_select_own_or_admin" on storage.objects;
create policy "kyc_documents_select_own_or_admin" on storage.objects for select to authenticated
using (bucket_id = 'kyc-documents'
  and ((storage.foldername(name))[1] = (auth.jwt() ->> 'sub') or public.is_admin()));

-- Restrictive guards also constrain any broader existing storage policy.
drop policy if exists kyc_documents_read_guard on storage.objects;
create policy kyc_documents_read_guard on storage.objects as restrictive for select to public
using (bucket_id <> 'kyc-documents' or ((storage.foldername(name))[1] = auth.jwt()->>'sub' or public.is_admin()));
drop policy if exists kyc_documents_insert_guard on storage.objects;
create policy kyc_documents_insert_guard on storage.objects as restrictive for insert to public
with check (bucket_id <> 'kyc-documents' or (storage.foldername(name))[1] = auth.jwt()->>'sub');
drop policy if exists kyc_documents_no_update on storage.objects;
create policy kyc_documents_no_update on storage.objects as restrictive for update to public
using (bucket_id <> 'kyc-documents') with check (bucket_id <> 'kyc-documents');
drop policy if exists kyc_documents_no_delete on storage.objects;
create policy kyc_documents_no_delete on storage.objects as restrictive for delete to public
using (bucket_id <> 'kyc-documents');

-- ── Submission validation ─────────────────────────────────────────────────
-- Enforced at the database so it holds even if someone bypasses the React
-- form. Admins, the service role and the SQL editor are not restricted.
--
-- For ordinary users this also closes a gap in the existing update policy:
-- "kyc_submissions_update_own_or_admin" let a user write any status to
-- their own row, so they could mark themselves approved. Users may now only
-- (re)submit as 'pending', and cannot write review fields.
create or replace function public.validate_kyc_submission()
returns trigger language plpgsql set search_path = '' as $$
declare image_path text;
begin
  -- App users reach the database as the 'authenticated' (or 'anon') role.
  -- service_role, postgres/SQL editor and admins are left unrestricted.
  if current_user not in ('authenticated', 'anon') or public.is_admin() then
    return new;
  end if;

  if new.status is distinct from 'pending' then
    raise exception 'Only an admin can change a KYC verification status';
  end if;
  new.admin_notes := '';
  new.rejection_reason := '';
  new.reviewed_at := null;

  if coalesce(new.front_image, '') = '' then
    raise exception 'Upload an image of the front of your document';
  end if;
  if coalesce(new.back_image, '') = '' and new.document_type is distinct from 'Passport' then
    raise exception 'Upload an image of the back of your document';
  end if;

  foreach image_path in array array[new.front_image, new.back_image, new.proof_of_address_image] loop
    if coalesce(image_path, '') <> '' and (
         split_part(image_path, '/', 1) is distinct from new.user_id
         or not exists (select 1 from storage.objects
                        where bucket_id = 'kyc-documents' and name = image_path)) then
      raise exception 'KYC image must be an existing upload belonging to this user';
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists validate_kyc_submission on public.kyc_submissions;
create trigger validate_kyc_submission
before insert or update on public.kyc_submissions
for each row execute function public.validate_kyc_submission();

commit;
