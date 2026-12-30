# Security Summary

Before loading any real student records into the 4U Education CRM, we completed the Path A security hardening pass across Firebase, the Express server, and the React CRM workspace:

1. **Firebase SDK & Dependency Hardening**
   - Upgraded the `firebase` SDK to the latest release and installed `helmet`, `express-rate-limit`, and `@firebase/rules-unit-testing`.
2. **Removed Unauthenticated API Routes & Custom Password Auth**
   - Removed all unauthenticated lead/chat Express endpoints (`GET /api/v1/leads`, `PATCH /api/v1/leads/:id`, `GET /api/whatsapp/messages`) and all custom `/api/portal/*` auth routes along with in-memory account/lead/message stores.
   - All sign-in flows now use verified **Firebase Authentication** exclusively. Public staff sign-up is disabled; staff roles are granted only by the Owner.
3. **Strict Role Checks & Staff-Only Activities (`firestore.rules`, Deployed Live)**
   - Fixed `isOwner()` so having a counselor entry in `/admins/{uid}` can never grant Owner privileges — `/admins/{uid}` now explicitly requires `role == 'owner'` (in addition to the verified `4ueducationbd@gmail.com` Owner account).
   - Locked `/leads/{leadId}/activities` to staff only (Owner + authorized Counselor); students can no longer read internal counselor notes.
   - Validated the hardened rules with ESLint (0 errors) and originally deployed Path A to the superseded prototype project (now migrated in code to **`test-project-5ddf0`**, `(default)` database — rules **not** yet deployed to the new project).
4. **Private Passport Storage, Masking & Audited Reveal**
   - Removed raw `passport_no` from `/leads/{leadId}` and CSV exports; only a masked preview (`passport_masked`, e.g., `*****5678`) appears in the default lead view and CSV backups.
   - Moved raw passport numbers into `/leads/{leadId}/private/pii`, readable and writable only by the Owner or that lead's specifically assigned counselor (`allow list: if false`). Every reveal logs a `PASSPORT_REVEAL` event to `/auditLogs`.
5. **Per-Counselor Isolated WhatsApp Threads**
   - Removed the `'shared'` WhatsApp thread bucket across rules and client queries. Each counselor can read and write only their own `counselorUid` threads for leads assigned to them, while the Owner retains full visibility across all counselor threads.
   - Outbound `POST /api/whatsapp/send` now requires a verified Firebase ID token, and inbound `/api/webhooks/whatsapp` enforces mandatory HMAC-SHA256 signature verification via `WHATSAPP_APP_SECRET`.
6. **Rate Limiting & Security Headers**
   - Added `helmet`, reverse-proxy trust, and `express-rate-limit` protections across public lead ingestion (`10 / 15 min` + honeypot + optional reCAPTCHA), AI endpoints (`25 / 15 min`), WhatsApp send (`30 / 15 min`), and webhooks (`120 / 15 min`).
7. **Queued for Post-Switch Deploy (`test-project-5ddf0`)**
   - On the new company Blaze project (`test-project-5ddf0`, Firestore `(default)` in `asia-south1`), audit log creation, role changes, and CSV import/export move behind server-side `firebase-admin` endpoints and client writes to `/auditLogs` and `/users` role fields will be locked to `if false`.

## PoC Verification

- **Firestore Security Rules Static Check**: Verified `npx eslint firestore.rules` passes with **0 errors and 0 warnings** (not yet deployed to `test-project-5ddf0`).
- **56-Case Role Matrix Test Suite**: Updated `firestore.rules.test.ts` to cover logged-out visitors, unverified/no-role Google sign-ins, students, Counselor A vs. Counselor B isolation, counselor entries in `/admins`, and Owners across every collection (`/leads`, `/leads/{id}/private/pii`, `/leads/{id}/activities`, `/whatsapp_messages`, `/users`, `/admins`, `/settings`, `/auditLogs`, and public catalogs).
  - *Environment note*: Because this cloud container does not include a Java Runtime (JRE) required to launch the local Firestore Emulator, run the live emulator suite on any machine with Java 11+ using:
    `firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"`
- **Removed Unauthenticated Endpoints Check**: Confirmed `GET /api/v1/leads`, `PATCH /api/v1/leads/:id`, `GET /api/whatsapp/messages`, and `/api/portal/*` are completely removed from `server.ts`, `AuthModal.tsx`, `BackendAndPipelineModal.tsx`, `CrmWorkspace.tsx`, and `App.tsx`.
- **TypeScript & Production Build Check**: Verified full TypeScript typechecking (`lint_applet`) and Vite production bundling (`compile_applet`) succeed with zero errors.
