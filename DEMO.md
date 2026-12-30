# 4U Education — Local Emulator 9-Step Demo Script

> **Important Honesty Note:** This environment (`AI Studio container`) does **not** have **Java 21+** installed (`java: not found`), so the live Firebase Emulator Suite commands (`demo:start`, `demo:seed`, `demo:reset`, `test:rules`, `test:api`) **could not be executed here**. Every code path, route, seed script, and UI screen is implemented and type-checked — run the steps below on your local machine with Java 21+ installed to verify live.

All accounts use `@example.test` fake addresses and passwords from your local gitignored `.env.demo` file (never commit real passwords).

---

## Pre-Demo Setup (Local Machine)

1. Copy `.env.example` to `.env.demo` and fill the 4 password fields (`>= 6` characters each):
   - `DEMO_OWNER_PASSWORD`
   - `DEMO_COUNSELOR_PASSWORD`
   - `DEMO_AGENT_PASSWORD`
   - `DEMO_STUDENT_PASSWORD`
   - Keep `VITE_USE_EMULATORS=true`, `DEMO_MODE=true`, `APP_CHECK_ENFORCE=false`, and leave `GEMINI_API_KEY` empty to test local AI fallback replies.
2. Start emulators in **Terminal 1**: `npm run demo:start`
   - Auth Emulator: `http://127.0.0.1:9099`
   - Firestore Emulator (named DB): `http://127.0.0.1:8080`
   - Storage Emulator: `http://127.0.0.1:9199`
   - Emulator UI: `http://127.0.0.1:4000`
3. Seed fake data in **Terminal 2**: `npm run demo:seed`
4. Start the app + API in **Terminal 3**:
   ```bash
   VITE_USE_EMULATORS=true DEMO_MODE=true APP_CHECK_ENFORCE=false npm run dev
   ```
5. Open `http://localhost:3000`.

### Demo Accounts Summary

| Role | Email | Password Env Var | Expected Status / Code |
|---|---|---|---|
| Owner | `owner@example.test` | `DEMO_OWNER_PASSWORD` | Custom claim `role: 'owner'` |
| Counselor 1 | `counselor1@example.test` | `DEMO_COUNSELOR_PASSWORD` | `Nadia Rahman (Counselor 1)` |
| Counselor 2 | `counselor2@example.test` | `DEMO_COUNSELOR_PASSWORD` | `Tariq Hasan (Counselor 2)` |
| Counselor 3 | `counselor3@example.test` | `DEMO_COUNSELOR_PASSWORD` | `Farhana Islam (Counselor 3)` |
| Pending Agent | `agent.pending@example.test` | `DEMO_AGENT_PASSWORD` | `4U-AGT-0001` (`pending`) |
| Approved Agent | `agent.approved@example.test` | `DEMO_AGENT_PASSWORD` | `4U-AGT-0002` (`approved`) |
| Rejected Agent | `agent.rejected@example.test` | `DEMO_AGENT_PASSWORD` | `4U-AGT-0003` (`rejected`) |
| Students 1–5 | `student1@example.test` … `student5@example.test` | `DEMO_STUDENT_PASSWORD` | `4U-STU-0001` … `4U-STU-0005` |

---

## 9-Step Demo Walkthrough

### Step 1 — Verify Emulator Isolation Banner & Public Site
- **Status:** Built & type-checked (not live-verified with emulator in container).
- **Action:** Open `http://localhost:3000` without logging in.
- **What to show:** The amber **`DEMO / TEST DATA — Connected to local Firebase Emulators (Auth, Firestore, Storage). No live project data.`** banner is pinned at the top of the page. Public website loads with zero live Firebase calls.

### Step 2 — General AI Admissions Helper Fallback (No API Key Needed)
- **Status:** Built & type-checked (uses local fallback replies when `GEMINI_API_KEY` is unset).
- **Action:** Click the floating admissions helper chat widget and ask about documents required for Malaysia or EMGS steps.
- **What to show:** Because `GEMINI_API_KEY` is empty and `APP_CHECK_ENFORCE=false`, `/api/ai/chat` returns `503` cleanly and the widget answers with safe, non-recommending local fallback guidance (never recommends specific universities or quotes scholarship percentages).

### Step 3 — Student Sign-In & Own Applications View
- **Status:** Built & type-checked (pending local emulator verification).
- **Action:** Click **Login** → **Student** tab → sign in as `student1@example.test` (`DEMO_STUDENT_PASSWORD`).
- **What to show:** Modal displays role `Student`, Member ID `4U-STU-0001`, and only `student1`'s own applications (no access to other students or CRM). Sign out.

### Step 4 — New Partner Agent Registration with Real Private Storage Upload
- **Status:** Built & type-checked (pending local emulator verification).
- **Action:** Click **Login** → **Agent** tab → **Register**. Enter a fake `@example.test` email, agency name, 10–17 digit fake NID, fake trade license, attach any test PNG/PDF (< 5 MB), leave the consent box unchecked first (verify submit is blocked), then check the **KYC Verification Consent** box and submit.
- **What to show:** The browser calls `POST /api/agents/register` with a Bearer ID token and `FormData`. Only after the server stores the files in private Storage emulator, issues `4U-AGT-0004`, sets custom claims `{ role: 'agent', agentStatus: 'pending' }`, and returns `201`, the modal displays **Pending Approval** with the assigned ID. Sign out.

### Step 5 — Pending & Rejected Agents Cannot Access CRM Leads
- **Status:** Built & type-checked (covered by `server/tests/stages1to4.test.ts`).
- **Action:** Sign in as `agent.pending@example.test` (`DEMO_AGENT_PASSWORD`).
- **What to show:** Account shows **Pending Approval** (`4U-AGT-0001`). There is no CRM button, and hitting `GET /api/leads` with the pending agent token returns `403`. Sign out.

### Step 6 — Owner CRM Overview, 7-Stage Pipeline & Counselor Isolation
- **Status:** Built & type-checked (pending local emulator verification).
- **Action:** Open the quiet **Team Login** link in the footer → sign in as `owner@example.test` (`DEMO_OWNER_PASSWORD`) → click **Open CRM**.
- **What to show:** The **DEMO / TEST DATA** banner stays visible above the CRM. Executive Overview shows all 20 seeded leads across Malaysia, Turkey, and Cyprus, all 7 stages (`New Application` through `Fly to MY`), and multiple sources/counselors. Open any lead drawer and show the **masked passport number** (`*****0000`) with the **Reveal** action.

### Step 7 — Owner "Agents" Tab: Masked KYC & Private Document Viewer
- **Status:** Built & type-checked (pending local emulator verification).
- **Action:** Click **Agents** in the left CRM sidebar (visible only to Owner). Filter by `Pending`, `Approved`, `Rejected`.
- **What to show:** NID and trade license numbers are **masked** (`****...0001`) in the table. Click **View NID** or **View License** on `4U-AGT-0001` (`BridgePath Edu Sample`). The **Document Viewer Modal** streams the `"SAMPLE NID"` / `"SAMPLE TRADE"` PNG via `GET /api/admin/agents/:uid/kyc/:docType/file` (authenticated proxy with `Cache-Control: private, no-store` — never a public URL) and writes a `KYC_VIEW` entry to `/auditLogs`. Close the viewer (Blob URL is revoked).

### Step 8 — Owner Approves Pending Agent & Suspends/Rejects with Token Revocation
- **Status:** Built & type-checked (pending local emulator verification).
- **Action:** Add a short note in the **Agents** tab row for `4U-AGT-0001`, click **Approve**. Then test **Suspend** on `4U-AGT-0002` or check `agent.rejected@example.test`.
- **What to show:** Clicking **Approve** updates Firestore, sets custom claim `agentStatus: 'approved'`, and logs `AGENT_DECISION`. Clicking **Reject** or **Suspend** also calls `revokeRefreshTokens(uid)` server-side so revoked tokens fail `checkRevoked: true` verification immediately.

### Step 9 — Immutable Audit Log & Automated Test Suites
- **Status:** Built & type-checked (automated tests require local Java 21+).
- **Action:** Click **Team & Audit Logs** in the Owner sidebar to show the `LEAD_CREATE`, `AGENT_REGISTER`, `KYC_VIEW`, and `AGENT_DECISION` entries.
- **Then run automated checks in terminal:**
  ```bash
  npm run test:rules
  npm run test:api
  ```
- **What to show:** `test:rules` checks all 7 roles against `firestore.rules`; `test:api` verifies Stages 1–4 endpoints including pending agent `403`, masked NID list responses, private KYC byte download, and `KYC_VIEW` audit logging.

---

## Known Limitations / Not Live-Tested in Container
- **Java 21+ is missing in the AI Studio container**, so emulator startup, seeding, live browser walkthrough against emulators, `npm run test:rules`, and `npm run test:api` must be executed locally after installing Java 21+.
- `storage.rules` is strict deny-all for client SDK access; all KYC reads/writes go strictly through the authenticated Express API (`firebase-admin`).
- In emulator mode, `POST /api/admin/agents/:uid/kyc/:docType/file` streams authenticated bytes directly instead of generating v4 signed URLs (because emulators have no service account private key).
- Legacy client-side CRM lead subscriptions (`src/lib/crmStore.ts`) still operate against the Firestore emulator for the Owner/Counselor board while the new **Agents** tab and `/api/leads` endpoints run purely through `firebase-admin`. Full migration of every CRM widget from client Firestore SDK to `/api/*` is scheduled after Part B Stages 5+.
