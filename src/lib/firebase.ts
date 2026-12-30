import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type User } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  initializeFirestore,
} from 'firebase/firestore';
import { connectStorageEmulator, getStorage } from 'firebase/storage';
import resolvedFirebaseConfig from '@firebase-config';
import type { UserProfileRecord, UserRole } from '../types/admissions';

export const USE_EMULATORS = import.meta.env.VITE_USE_EMULATORS === 'true';

if (USE_EMULATORS) {
  if (import.meta.env.MODE === 'production') {
    throw new Error(
      'SAFETY ABORT [src/lib/firebase.ts]: VITE_USE_EMULATORS=true is forbidden in production builds.'
    );
  }
  if (!resolvedFirebaseConfig.projectId || !resolvedFirebaseConfig.projectId.startsWith('demo-')) {
    throw new Error(
      `SAFETY ABORT [src/lib/firebase.ts]: Emulator project ID must start with "demo-" (got "${resolvedFirebaseConfig.projectId}").`
    );
  }
  if (resolvedFirebaseConfig.apiKey !== 'demo-api-key') {
    throw new Error(
      'SAFETY ABORT [src/lib/firebase.ts]: Live Firebase config detected while VITE_USE_EMULATORS=true. Start via npm run demo or set VITE_USE_EMULATORS=true before Vite boots.'
    );
  }
}

const activeConfig = resolvedFirebaseConfig;

function normalizeClientDatabaseId(raw: string | undefined, projectId: string): string {
  const trimmed = (raw || '').trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('ai-studio-4ueducation')) {
    console.warn(
      `CONFIG WARNING [src/lib/firebase.ts]: Legacy named database "${trimmed}" detected. Falling back to "(default)".`
    );
    return '(default)';
  }
  if (!lower || lower === 'default' || lower === '(default)' || lower === '-default-') {
    return '(default)';
  }
  if (projectId && lower === projectId.toLowerCase()) {
    throw new Error(
      `CONFIG ERROR [src/lib/firebase.ts]: firestoreDatabaseId ("${trimmed}") must not equal projectId ("${projectId}").`
    );
  }
  return trimmed;
}

export const FIREBASE_PROJECT_ID = activeConfig.projectId;
export const FIREBASE_DATABASE_ID = normalizeClientDatabaseId(
  activeConfig.firestoreDatabaseId,
  activeConfig.projectId
);

const PENDING_AGENT_EMAIL_KEY = '4u_pending_agent_email';
const PENDING_AGENT_UIDS_KEY = '4u_pending_agent_uids';

export const app = initializeApp(activeConfig);
export const auth = getAuth(app);
export const db =
  FIREBASE_DATABASE_ID !== '(default)'
    ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, FIREBASE_DATABASE_ID)
    : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
export const storage = getStorage(app);

declare global {
  interface Window {
    __4uEmulatorsConnected?: boolean;
  }
}

if (USE_EMULATORS && typeof window !== 'undefined' && !window.__4uEmulatorsConnected) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: false });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectStorageEmulator(storage, '127.0.0.1', 9199);
  window.__4uEmulatorsConnected = true;
}

export function setPendingAgentSignupEmail(email: string | null): void {
  try {
    if (email) {
      sessionStorage.setItem(PENDING_AGENT_EMAIL_KEY, email.trim().toLowerCase());
    } else {
      sessionStorage.removeItem(PENDING_AGENT_EMAIL_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function markPendingAgentUid(uid: string): void {
  try {
    const raw = sessionStorage.getItem(PENDING_AGENT_UIDS_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    if (!list.includes(uid)) {
      list.push(uid);
      sessionStorage.setItem(PENDING_AGENT_UIDS_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage unavailability
  }
}

function isMarkedPendingAgent(user: User): boolean {
  try {
    const pendingEmail = sessionStorage.getItem(PENDING_AGENT_EMAIL_KEY);
    if (pendingEmail && user.email && pendingEmail === user.email.trim().toLowerCase()) {
      return true;
    }
    const raw = sessionStorage.getItem(PENDING_AGENT_UIDS_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    return list.includes(user.uid);
  } catch {
    return false;
  }
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// Stage 7: Direct browser /test/connection health reads are intentionally disabled
// because private paths are locked to server-only access via /api/* endpoints.

export async function ensureUserProfileAndRole(user: User | null): Promise<{
  role: UserRole | null;
  profile: UserProfileRecord | null;
}> {
  if (!user) return { role: null, profile: null };

  const pendingAgent = isMarkedPendingAgent(user);
  const now = new Date().toISOString();

  // 1. Always resolve role/profile through the authenticated server API (Stage 7: no direct browser Firestore reads)
  try {
    const token = await user.getIdToken();
    if (token) {
      const res = await fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          user?: {
            uid: string;
            email: string;
            displayName?: string;
            role: UserRole;
            agentStatus?: UserProfileRecord['agentStatus'];
            memberCode?: string;
            emailVerified?: boolean;
          };
          profile?: UserProfileRecord | null;
        };
        if (data.ok && data.user) {
          const apiRole = data.user.role;
          if (pendingAgent && apiRole === 'student') {
            markPendingAgentUid(user.uid);
            return {
              role: 'agent',
              profile: {
                uid: user.uid,
                displayName: (user.displayName || user.email?.split('@')[0] || 'Agent Applicant').slice(0, 100),
                email: (user.email || '').slice(0, 150),
                role: 'agent',
                active: false,
                agentStatus: 'pending',
                preferredLanguage: 'en',
                createdAt: now,
                updatedAt: now,
              },
            };
          }
          const profile: UserProfileRecord = data.profile
            ? {
                ...data.profile,
                role: apiRole,
                ...(data.user.memberCode ? { memberCode: data.user.memberCode } : {}),
                ...(data.user.agentStatus ? { agentStatus: data.user.agentStatus } : {}),
              }
            : {
                uid: data.user.uid,
                displayName: (data.user.displayName || user.displayName || user.email?.split('@')[0] || '4U User').slice(0, 100),
                email: (data.user.email || user.email || '').slice(0, 150),
                role: apiRole,
                active: apiRole === 'agent' ? data.user.agentStatus === 'approved' : true,
                ...(data.user.memberCode ? { memberCode: data.user.memberCode } : {}),
                ...(data.user.agentStatus ? { agentStatus: data.user.agentStatus } : {}),
                preferredLanguage: 'en',
                createdAt: now,
                updatedAt: now,
              };
          return { role: apiRole, profile };
        }
      }
    }
  } catch {
    // Fall back to token custom claims if /api/auth/me is temporarily unreachable
  }

  // 2. Custom-claim fallback from verified Firebase ID token (zero client Firestore reads)
  try {
    const tokenResult = await user.getIdTokenResult();
    const claimRole = tokenResult?.claims?.role;
    const claimAgentStatus = tokenResult?.claims?.agentStatus;
    if (
      claimRole === 'owner' ||
      claimRole === 'counselor' ||
      claimRole === 'agent' ||
      claimRole === 'student'
    ) {
      const agentStatus =
        claimRole === 'agent'
          ? ((claimAgentStatus || 'pending') as UserProfileRecord['agentStatus'])
          : undefined;
      return {
        role: claimRole,
        profile: {
          uid: user.uid,
          displayName: (user.displayName || user.email?.split('@')[0] || '4U User').slice(0, 100),
          email: (user.email || '').slice(0, 150),
          role: claimRole,
          active: claimRole === 'agent' ? agentStatus === 'approved' : true,
          ...(agentStatus ? { agentStatus } : {}),
          preferredLanguage: 'en',
          createdAt: now,
          updatedAt: now,
        },
      };
    }
  } catch {
    // Ignore claim read failure
  }

  if (pendingAgent) {
    markPendingAgentUid(user.uid);
    return {
      role: 'agent',
      profile: {
        uid: user.uid,
        displayName: (user.displayName || user.email?.split('@')[0] || 'Agent Applicant').slice(0, 100),
        email: (user.email || '').slice(0, 150),
        role: 'agent',
        active: false,
        agentStatus: 'pending',
        preferredLanguage: 'en',
        createdAt: now,
        updatedAt: now,
      },
    };
  }

  return {
    role: 'student',
    profile: null,
  };
}

export async function getUserRoleFromClaims(user: User | null): Promise<UserRole | null> {
  const { role } = await ensureUserProfileAndRole(user);
  return role;
}

export async function getFreshIdToken(user: User | null, forceRefresh = false): Promise<string | null> {
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export function isStaffRole(role: UserRole | null): boolean {
  return role === 'owner' || role === 'counselor';
}
