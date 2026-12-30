# 4U Education — Study Abroad Platform & Admissions CRM

React + Vite + Tailwind v4 frontend paired with an Express backend (`server.ts`) and Firebase (Auth, named Firestore database, private Cloud Storage).

## Local Emulator Demo Prerequisites

The local demo runs **100% against the Firebase Emulator Suite** with fake `@example.test` data — no live credentials, no deployment, and no real student or agent records.

### 1. Install Java 21+ (Required by Firebase Emulators)
- **macOS (Homebrew):** `brew install openjdk@21` (then follow the printed PATH instructions, or symlink to `/Library/Java/JavaVirtualMachines/`)
- **Ubuntu / Debian / WSL:** `sudo apt update && sudo apt install -y openjdk-21-jre-headless`
- **Windows:** Install Eclipse Temurin JDK 21 (`winget install EclipseAdoptium.Temurin.21.JDK`)
- Verify: `java -version` (should show `21.x` or newer)

### 2. Install Node 22+ or Bun
- **Node.js 22+:** https://nodejs.org/ (`node -v`)
- **Bun (optional, faster installs):** `curl -fsSL https://bun.sh/install | bash` (`bun -v`)
- Install dependencies: `npm install` (or `bun install`)

### 3. Configure Local Demo Passwords (Gitignored)
Copy `.env.example` to `.env.demo` and set 4 fake passwords (`>= 6` characters each):

```env
VITE_USE_EMULATORS=true
DEMO_MODE=true
APP_CHECK_ENFORCE=false
FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
FIREBASE_STORAGE_EMULATOR_HOST=127.0.0.1:9199
DEMO_OWNER_PASSWORD=choose-a-demo-password
DEMO_COUNSELOR_PASSWORD=choose-a-demo-password
DEMO_AGENT_PASSWORD=choose-a-demo-password
DEMO_STUDENT_PASSWORD=choose-a-demo-password
```

Leave `GEMINI_API_KEY` empty if you want the AI admissions helper to use local fallback replies without external calls. `.env.demo` and `demo-data/` are both gitignored.

### 4. Run the Local Demo & Tests

```bash
# Terminal 1: Start Auth (9099), Firestore named DB (8080), Storage (9199), UI (4000)
npm run demo:start

# Terminal 2: Seed idempotent fake data (1 owner, 3 counselors, 3 agents w/ SAMPLE PNGs, 5 students, 20 leads, 3 audit entries)
npm run demo:seed

# Reset emulator data completely and reseed
npm run demo:reset

# Terminal 3: Start Express + Vite in emulator/demo mode
VITE_USE_EMULATORS=true DEMO_MODE=true APP_CHECK_ENFORCE=false npm run dev

# Automated tests (with emulators running for test:api)
npm run test:rules
npm run test:api
```

See **`DEMO.md`** for the complete 9-step presenter walkthrough, demo account emails, and expected results.

## Key Commands
- `npm run build` — production Vite build
- `npm run lint` — TypeScript check (`tsc --noEmit`)
- `npm run demo:start` — Firebase Emulator Suite with `./demo-data` import/export
- `npm run demo:seed` — idempotent seed against local emulators only (aborts if emulator host vars are missing)
- `npm run demo:reset` — wipes Auth/Firestore/Storage emulators and reseeds
- `npm run test:rules` — Firestore security rules tests across all 7 roles
- `npm run test:api` — Part B Stages 1–4 API integration tests against local emulators + Express
