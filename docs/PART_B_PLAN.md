# 4U Education — Phase 1 Part B Implementation Plan (Ready for Post-Blaze Execution)

> **Status:** Planned only — **DO NOT execute** until ready to deploy to Firebase project **`test-project-5ddf0`** (Blaze plan, Firestore `(default)` in `asia-south1`).

## Scope & Goals
Lock down all private CRM data, agent registration/KYC uploads, WhatsApp threads, and role management strictly behind the Express backend using `firebase-admin`, verified Firebase ID tokens (`checkRevoked: true`), and custom-claim roles (`owner`, `counselor`, `agent`, `student`). Client Firestore & Storage rules become deny-all for every private path.

## Prerequisites Before Stage 1
1. Confirm Firebase project `test-project-5ddf0` (4uCMS, project number `786518296539`) is on **Blaze**.
2. Confirm **Cloud Storage** default bucket (`test-project-5ddf0.firebasestorage.app`, currently US-EAST1). Agent KYC uploads use configurable env var `KYC_BUCKET` (defaults to the default bucket) so documents can later move to a separate Asia-region bucket with zero code changes.
3. Ensure `/admins/{ownerUid}` (`{ uid, role: "owner" }`) and `/users/{ownerUid}` exist in Firestore **`(default)`** database (`asia-south1` Mumbai).
4. Confirm backend Cloud Run runtime service account has minimal IAM roles:
   - `roles/datastore.user` (Firestore read/write)
   - `roles/storage.objectAdmin` (private KYC bucket read/write)
   - `roles/firebaseauth.admin` (custom claims & `verifyIdToken(..., true)`)
   - `roles/secretmanager.secretAccessor` (if secrets mounted via Secret Manager)

---

## Build Order & Stages

### Stage 1: `firebase-admin` Foundation, Auth Middleware & Atomic ID Counters
- **Files to create/update:**
  - `server/firebaseAdmin.ts` — initializes `firebase-admin` using Application Default Credentials (no JSON key file committed), loads defaults from `firebase-applet-config.json` (never in demo mode), connects to `(default)` database and `STORAGE_BUCKET` / configurable `KYC_BUCKET` (`test-project-5ddf0.firebasestorage.app` by default).
  - `server/middleware/auth.ts` — replaces manual JWT cert verification with `adminAuth.verifyIdToken(token, true)` (`checkRevoked: true`), reads custom claims (`role`), provides `requireAuth`, `requireRole(...)`, and `requireApprovedAgent`.
  - `server/lib/counters.ts` — transactional Firestore counter service for sequential IDs (`4U-STU-0001`, `4U-AGT-0001`, `LD-4U-0001`).
  - `scripts/bootstrap-owner-claim.ts` — one-time script to set `{ role: 'owner' }` custom claim on `SEED_OWNER_EMAIL` (never runs automatically in request handlers).
- **Endpoints:**
  - `GET /api/auth/me` — returns verified caller UID, email, custom-claim role, and profile summary.
  - `POST /api/auth/bootstrap-student` — creates student profile + sequential `memberCode` idempotently (never assigns staff/agent role).
- **Tests:** Emulator/unit tests verifying revoked token rejection, expired token rejection, missing claim defaulting to no privileged access, and atomic ID uniqueness under concurrency.

### Stage 2: Agent Registration & Private KYC Storage
- **Files to create/update:**
  - `server/routes/agents.ts`
  - `server/lib/kycStorage.ts` — validates MIME type (`image/jpeg`, `image/png`, `application/pdf`), max size (`5 MB`), magic-byte sniff, stores under `agents/{uid}/kyc/{docType}-{uuid}`, never exposes public URLs.
  - `storage.rules` — **deny-all for clients** on `/agents/**` and every private path.
  - `src/components/AuthModal.tsx` — submits multipart/signed upload metadata to `/api/agents/register` after Firebase Auth signup; shows `"Pending Approval"` only on `201`.
- **Endpoints:**
  - `POST /api/agents/register` — authenticated (`student`/no-role only), Zod-validated (`agencyName`, `agentType: 'company' | 'individual'`, `nidNumber`, `tradeLicense`, `phone`, `address`, `consentAcceptedAt`), creates `/agents/{uid}` (`status: 'pending'`), sets custom claim `{ role: 'agent', agentStatus: 'pending' }`, writes audit log.
  - `POST /api/agents/kyc/upload-url` (or multipart stream via Express) — uploads NID front/back & trade license directly into private bucket.
  - `GET /api/agents/me` — returns caller's own agent status (`pending` | `approved` | `rejected`) without exposing internal owner review notes.
- **Tests:** Reject oversized/invalid MIME files, reject unauthenticated registration, reject duplicate registration, confirm Storage direct read fails for logged-out, student, other agent, counselor, and owner on client SDK.

### Stage 3: Owner Approval Endpoints & Immutable Audit Logs
- **Files to create/update:**
  - `server/routes/adminAgents.ts`
  - `server/lib/audit.ts` — append-only writer to `/auditLogs/{id}` using `firebase-admin`.
  - `src/components/CrmWorkspace.tsx` — adds **Owner "Agents" tab** (pending/approved/rejected table, short-lived signed KYC document preview URLs, approve/reject/suspend actions with confirmation reason).
- **Endpoints:**
  - `GET /api/admin/agents` (`owner` only) — paginated list filterable by status.
  - `GET /api/admin/agents/:uid/kyc/:docType/signed-url` (`owner` only) — generates 2-minute v4 signed URL + writes `KYC_VIEW` audit log.
  - `POST /api/admin/agents/:uid/decision` (`owner` only) — Zod-validated `{ decision: 'approved' | 'rejected' | 'suspended', note? }`, updates `/agents/{uid}`, updates `/users/{uid}`, updates Auth custom claims (`agentStatus`), revokes refresh tokens on reject/suspend, writes immutable audit log.
  - `GET /api/admin/audit-logs` (`owner` only) — paginated audit history.
- **Tests:** Deny non-owners on every `/api/admin/agents*` route, verify refresh token revocation on suspend, verify audit log written on every KYC view & decision.

### Stage 4: Leads API & Passport / PII Isolation
- **Files to create/update:**
  - `server/routes/leads.ts`
  - `server/lib/leadScoring.ts` — reuses existing deterministic scoring logic (zero MOI / zero auto university matching).
- **Endpoints:**
  - `GET /api/leads` — role-scoped (`owner`: all; `counselor`: assigned + unassigned; `approved agent`: own submitted leads only; `student`: own leads only; `pending agent`: 403).
  - `POST /api/leads` — authenticated student or approved agent lead creation (never accepts raw `passport_no` in main lead doc).
  - `PATCH /api/leads/:leadId` — role-scoped (`counselor` blocked on `Fly` stage; `owner` full).
  - `DELETE /api/leads/:leadId` (`owner` only).
  - `GET /api/leads/:leadId/pii` & `PUT /api/leads/:leadId/pii` (`owner` or assigned `counselor` only; writes `PASSPORT_REVEAL` audit log on every read).
  - `GET /api/leads/:leadId/activities` & `POST /api/leads/:leadId/activities` (staff only, append-only).
- **Tests:** Verify masked passport on `/api/leads`, raw passport strictly behind `/pii`, cross-counselor denial, `Fly` stage lock for counselors, pending agent denial.

### Stage 5: WhatsApp Isolation & Server-Side Webhook Persistence
- **Files to create/update:**
  - `server/routes/whatsapp.ts` — moves `whatsapp_messages` persistence behind Express; HMAC-verified `POST /api/webhooks/whatsapp` persists inbound messages via `firebase-admin` routed strictly to assigned counselor thread (no `'shared'`).
- **Endpoints:**
  - `GET /api/whatsapp/threads/:leadId` (`owner` or assigned `counselor`).
  - `POST /api/whatsapp/send` (`owner` or assigned `counselor`, logs thread message + calls Meta Cloud API when configured).
- **Tests:** Invalid HMAC rejected (`401`), counselor B denied counselor A thread (`403`), student/agent denied (`403`).

### Stage 6: CSV Import/Export & Google Sheets Sync
- **Files to create/update:**
  - `server/routes/importExport.ts` — server-side CSV import with Zod validation + formula-injection neutralization (`'`, `=`, `+`, `-`, `@`), owner-only CSV export with audit log, optional server-side Google Sheets sync using `GOOGLE_SHEETS_SPREADSHEET_ID` & `GOOGLE_SHEETS_RANGE`.
- **Endpoints:**
  - `POST /api/admin/leads/import` (`owner` only)
  - `GET /api/admin/leads/export` (`owner` only)
  - `POST /api/admin/sheets/sync` (`owner` only)

### Stage 7: Lock Down `firestore.rules` & `storage.rules` (Client Deny-All on Private Data)
- **Files to update:**
  - `firestore.rules` — keep public catalog (`universities`, `programs`, `blog`, `faqs`, `test/connection`) read-only; flip **`admins`, `users`, `agents`, `leads`, `leads/*/private`, `leads/*/activities`, `whatsapp_messages`, `settings`, `auditLogs`, `counters`** to **`allow read, write: if false;`**.
  - `storage.rules` — **`allow read, write: if false;`** on all paths.
  - `firestore.rules.test.ts` — re-run full 7-role matrix with **Java 21+** confirming 100% client denial on all private collections.
- **Frontend Wiring:** Refactor `src/lib/crmStore.ts` and `src/components/CrmWorkspace.tsx` to call `/api/*` exclusively with fresh Firebase ID tokens (zero direct client Firestore reads/writes on private collections).

### Stage 8: Full Regression Tests & Deploy
- Run `tsc --noEmit`, `vite build`, `bun audit`, Firestore + Storage emulator test suites (Java 21+), and API integration tests across all 7 roles using test data only.
- Deploy Firestore rules, Storage rules, and Cloud Run container (see `docs/CLOUD_RUN_DEPLOY.md`).
- Stop after each stage above and wait for owner approval before proceeding to the next.
