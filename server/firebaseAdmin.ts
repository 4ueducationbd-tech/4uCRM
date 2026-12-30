import fs from 'node:fs';
import path from 'node:path';
import { initializeApp, getApps, applicationDefault, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  DEMO_EMULATOR_PORTS,
  DEMO_PROJECT_ID_DEFAULT,
  assertSafeDemoEnvironment,
  resolveDemoProjectId,
} from './lib/demoSafety.ts';

interface LiveFirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
}

const isProductionEnv = (process.env.NODE_ENV || '').trim().toLowerCase() === 'production';

const detectedDemoEnvFlags = [
  process.env.DEMO_MODE === 'true' ? 'DEMO_MODE' : '',
  process.env.VITE_USE_EMULATORS === 'true' ? 'VITE_USE_EMULATORS' : '',
  process.env.FIRESTORE_EMULATOR_HOST ? 'FIRESTORE_EMULATOR_HOST' : '',
  process.env.FIREBASE_AUTH_EMULATOR_HOST ? 'FIREBASE_AUTH_EMULATOR_HOST' : '',
  process.env.FIREBASE_STORAGE_EMULATOR_HOST ? 'FIREBASE_STORAGE_EMULATOR_HOST' : '',
].filter(Boolean);

if (isProductionEnv && detectedDemoEnvFlags.length > 0) {
  console.warn(
    `STARTUP CONFIG WARNING: Ignoring demo/emulator env var(s) in production (${detectedDemoEnvFlags.join(', ')}). Connecting to the live Firebase project instead.`
  );
  delete process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
  delete process.env.FIREBASE_STORAGE_EMULATOR_HOST;
}

export const isDemoMode = !isProductionEnv && detectedDemoEnvFlags.length > 0;

export const isEmulatorMode = isDemoMode;

// Enforce non-negotiable safety rules before initializing firebase-admin in demo mode.
if (isDemoMode) {
  assertSafeDemoEnvironment('server/firebaseAdmin.ts', { requireEmulatorHosts: false });
  if (!process.env.FIREBASE_AUTH_EMULATOR_HOST) {
    process.env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${DEMO_EMULATOR_PORTS.auth}`;
  }
  if (!process.env.FIRESTORE_EMULATOR_HOST) {
    process.env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${DEMO_EMULATOR_PORTS.firestore}`;
  }
  if (!process.env.FIREBASE_STORAGE_EMULATOR_HOST) {
    process.env.FIREBASE_STORAGE_EMULATOR_HOST = `127.0.0.1:${DEMO_EMULATOR_PORTS.storage}`;
  }
  // Re-validate finalized emulator host bindings.
  assertSafeDemoEnvironment('server/firebaseAdmin.ts', { requireEmulatorHosts: true });
}

// Single source of truth: never load live firebase-applet-config.json in demo mode.
const liveConfig: LiveFirebaseAppletConfig = (() => {
  if (isDemoMode) return {};
  try {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
    return JSON.parse(raw) as LiveFirebaseAppletConfig;
  } catch {
    return {};
  }
})();

const DEFAULT_DATABASE_ID = '(default)';
const LEGACY_DB_PREFIX = 'ai-studio-4ueducation';
const GCP_PROJECT_ID_RE = /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/;

export function normalizeDatabaseId(
  rawEnv: string | undefined,
  configFallback: string | undefined,
  projectId: string
): string {
  const envTrimmed = (rawEnv || '').trim();
  const fallbackTrimmed = (configFallback || '').trim();
  const fallbackLower = fallbackTrimmed.toLowerCase();
  const candidate = envTrimmed || fallbackTrimmed;
  const sourceLabel = envTrimmed ? 'FIREBASE_DATABASE_ID' : 'firebase-applet-config.json firestoreDatabaseId';
  const lower = candidate.toLowerCase();

  if (lower.startsWith(LEGACY_DB_PREFIX)) {
    console.warn(
      `STARTUP CONFIG WARNING: Legacy named database "${candidate}" in ${sourceLabel} is deprecated for project "${projectId}". Falling back to "${DEFAULT_DATABASE_ID}".`
    );
    return DEFAULT_DATABASE_ID;
  }

  if (!lower || lower === 'default' || lower === '(default)' || lower === '-default-') {
    return DEFAULT_DATABASE_ID;
  }

  if (projectId && lower === projectId.toLowerCase()) {
    if (envTrimmed) {
      if (fallbackLower.startsWith(LEGACY_DB_PREFIX)) {
        console.warn(
          `STARTUP CONFIG WARNING: FIREBASE_DATABASE_ID ("${candidate}") matches projectId and config has legacy "${fallbackTrimmed}". Falling back to "${DEFAULT_DATABASE_ID}".`
        );
        return DEFAULT_DATABASE_ID;
      }
      const safeFallback =
        !fallbackLower ||
        fallbackLower === 'default' ||
        fallbackLower === '(default)' ||
        fallbackLower === '-default-'
          ? DEFAULT_DATABASE_ID
          : fallbackTrimmed;
      if (safeFallback.toLowerCase() !== projectId.toLowerCase()) {
        console.warn(
          `STARTUP CONFIG WARNING: FIREBASE_DATABASE_ID ("${candidate}") must not equal the Firebase project ID ("${projectId}"). Falling back to "${safeFallback}". Update or remove the FIREBASE_DATABASE_ID secret to silence this warning.`
        );
        return safeFallback;
      }
    }

    throw new Error(
      `STARTUP CONFIG ERROR: ${sourceLabel} ("${candidate}") must not equal the Firebase project ID ("${projectId}"). Use "(default)", "default", "-default-", or leave it empty.`
    );
  }

  return candidate;
}

function resolveLiveProjectId(rawEnv: string | undefined, configProjectId: string | undefined): string {
  const envTrimmed = (rawEnv || '').trim();
  const fallback = (configProjectId || '').trim();

  if (envTrimmed) {
    const looksLikeDisplayName = /\s/.test(envTrimmed) || /[A-Z]/.test(envTrimmed);
    const isValidProjectId = !looksLikeDisplayName && GCP_PROJECT_ID_RE.test(envTrimmed);
    if (isValidProjectId) {
      return envTrimmed;
    }

    if (fallback && GCP_PROJECT_ID_RE.test(fallback)) {
      console.warn(
        `STARTUP CONFIG WARNING: FIREBASE_PROJECT_ID ("${envTrimmed}") ${
          looksLikeDisplayName
            ? 'looks like a display name (contains spaces or capital letters)'
            : 'is not a valid Firebase project ID'
        }. Falling back to firebase-applet-config.json projectId ("${fallback}"). Update or remove the FIREBASE_PROJECT_ID secret to silence this warning.`
      );
      return fallback;
    }

    throw new Error(
      `STARTUP CONFIG ERROR: FIREBASE_PROJECT_ID ("${envTrimmed}") ${
        looksLikeDisplayName
          ? 'looks like a display name (contains spaces or capital letters)'
          : 'is not a valid Firebase project ID'
      }, and no valid fallback projectId was found in firebase-applet-config.json.`
    );
  }

  return fallback;
}

export const PROJECT_ID = isDemoMode
  ? resolveDemoProjectId(process.env)
  : resolveLiveProjectId(process.env.FIREBASE_PROJECT_ID, liveConfig.projectId);

export const PROJECT_NUMBER = isDemoMode
  ? ''
  : process.env.FIREBASE_PROJECT_NUMBER?.trim() || liveConfig.messagingSenderId?.trim() || '';

if (isDemoMode && !PROJECT_ID.startsWith('demo-')) {
  throw new Error(
    `SAFETY ABORT [server/firebaseAdmin.ts]: Demo project ID must start with "demo-" (default: ${DEMO_PROJECT_ID_DEFAULT}).`
  );
}

export const DATABASE_ID = isDemoMode
  ? normalizeDatabaseId(process.env.FIREBASE_DATABASE_ID, DEFAULT_DATABASE_ID, PROJECT_ID)
  : normalizeDatabaseId(process.env.FIREBASE_DATABASE_ID, liveConfig.firestoreDatabaseId, PROJECT_ID);

export const STORAGE_BUCKET = isDemoMode
  ? process.env.FIREBASE_STORAGE_BUCKET?.trim() || `${PROJECT_ID}.firebasestorage.app`
  : process.env.FIREBASE_STORAGE_BUCKET?.trim() ||
    liveConfig.storageBucket?.trim() ||
    (PROJECT_ID ? `${PROJECT_ID}.firebasestorage.app` : '');

// Separate env var so agent KYC docs can later move to an Asia-region bucket with zero code changes.
// In demo mode, KYC_BUCKET always stays bound to the demo emulator bucket.
export const KYC_BUCKET = isDemoMode
  ? STORAGE_BUCKET
  : process.env.KYC_BUCKET?.trim() || STORAGE_BUCKET;

let cachedApp: App | null = null;
let cachedDb: Firestore | null = null;
let cachedAuth: Auth | null = null;

export function getAdminApp(): App {
  if (cachedApp) return cachedApp;
  const existing = getApps();
  if (existing.length > 0) {
    cachedApp = existing[0];
    return cachedApp;
  }

  cachedApp = initializeApp(
    isEmulatorMode
      ? {
          projectId: PROJECT_ID,
          storageBucket: STORAGE_BUCKET,
        }
      : {
          projectId: PROJECT_ID,
          storageBucket: STORAGE_BUCKET,
          credential: applicationDefault(),
        }
  );
  return cachedApp;
}

export function getAdminAuth(): Auth {
  if (!cachedAuth) {
    cachedAuth = getAuth(getAdminApp());
  }
  return cachedAuth;
}

export function getAdminDb(): Firestore {
  if (!cachedDb) {
    const app = getAdminApp();
    cachedDb = DATABASE_ID && DATABASE_ID !== '(default)' ? getFirestore(app, DATABASE_ID) : getFirestore(app);
  }
  return cachedDb;
}

export function getAdminBucket() {
  return getStorage(getAdminApp()).bucket(STORAGE_BUCKET);
}

export function getAdminKycBucket() {
  return getStorage(getAdminApp()).bucket(KYC_BUCKET);
}
