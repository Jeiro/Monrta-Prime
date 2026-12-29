# KYC document uploads

Branch `feature/kyc-document-uploads`.

Users attach images when submitting identity verification: the front of the document (always required), the back (required for Government ID and Driver's License, optional for Passport) and an optional proof of address. JPG, PNG or WebP, up to 5 MB each. Images go to the private `kyc-documents` storage bucket under the user's own folder; retrying after a failure reuses completed uploads.

Admins see the images directly in the Identity verification review drawer, through short-lived signed links. Older submissions without images show "missing" as before.

`kyc_documents.sql` also closes a gap in the existing `kyc_submissions` update policy: ordinary users could previously write any status to their own row (including `approved`). A trigger now limits non-admins to submitting as `pending`, clears review fields on resubmission, requires the front/back images and checks each image path is an existing upload in the submitter's own folder. Admins, the service role and the SQL editor are unaffected.

Also in this branch:

- `<Toaster>` is now mounted in `App.tsx`. `toast()` was called across the app but nothing rendered it, so every toast was silent. The KYC page's duplicate toasts were removed.
- The deposit success toast now reads "Deposit submitted".

## Verification

- `npm run lint`, `npm test` (9 passing) and `npm run build` pass.
- `tests/kyc-documents-database.test.ts` applies the migration twice in PGlite and checks private images, own-folder uploads, required images, no self-approval, no reuse of another user's image, immutable uploads and admin review. Confirmed to fail when the trigger is removed.
- Browser checks against the connected Supabase/Clerk project with a real user and admin: missing-image and wrong-file-type errors, upload and submit, admin image display, approval. Direct API attempts as the user to self-approve, drop the front image, upload into another user's folder or list another user's files were all rejected. Test data was removed and the user's prior KYC record restored afterwards.

Not verified: deposit/gift-card image viewing after the small `ProofImages` refactor (no such deposits existed); covered by existing tests and type checks only.

## Release

1. Run `kyc_documents.sql` once in the SQL Editor of **each** Supabase project the site uses (already applied to project `bamemdrohtfyyfvbimxx`). It is additive and safe to re-run. Deploying the frontend first makes KYC submissions fail with "Bucket not found".
2. In Vercel, set `MONETA_PRIME_ALLOWED_ORIGINS` to the real site origin(s), comma-separated. Email sending also needs `RESEND_API_KEY` and `RESEND_FROM_EMAIL` (not set up yet).
3. Merge, deploy, then submit one KYC with images and check it in the admin drawer.

Rollback: restore the previous frontend deployment. Keep the bucket and trigger; uploaded documents are verification records.

Known, unchanged: "KYC requires review" admin notifications from regular users go to a hard-coded address and are refused by the database (`NotificationsContext.tsx`).
