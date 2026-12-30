/**
 * Shared fail-closed safety guards for Firebase Emulator / DEMO_MODE.
 *
 * Refuses to start if:
 *  - NODE_ENV === 'production'
 *  - project ID does not start with 'demo-'
 *  - GOOGLE_APPLICATION_CREDENTIALS or any service-account key env var is set
 *  - any configured emulator host is not bound to localhost (127.0.0.1 / localhost)
 */

export const DEMO_PROJECT_ID_DEFAULT = 'demo-4u-education';

export const DEMO_EMULATOR_PORTS = {
  app: 3000,
  ui: 4000,
  firestore: 8080,
  auth: 9099,
  storage: 9199,
} as const;

export const SERVICE_ACCOUNT_ENV_VARS = [
  'GOOGLE_APPLICATION_CREDENTIALS',
  'FIREBASE_SERVICE_ACCOUNT',
  'FIREBASE_SERVICE_ACCOUNT_KEY',
  'FIREBASE_PRIVATE_KEY',
  'GCP_SERVICE_ACCOUNT_KEY',
  'GOOGLE_CLOUD_CREDENTIALS',
  'SERVICE_ACCOUNT_KEY',
] as const;

export function resolveDemoProjectId(env: NodeJS.ProcessEnv = process.env): string {
  const candidate = (
    env.DEMO_PROJECT_ID ||
    env.FIREBASE_PROJECT_ID ||
    env.VITE_FIREBASE_PROJECT_ID ||
    DEMO_PROJECT_ID_DEFAULT
  ).trim();
  return candidate;
}

export function isLocalhostEmulatorHost(hostValue: string): boolean {
  const trimmed = hostValue.trim();
  if (!trimmed) return false;
  return /^(127\.0\.0\.1|localhost):\d{2,5}$/.test(trimmed);
}

export function findSetServiceAccountVars(env: NodeJS.ProcessEnv = process.env): string[] {
  return SERVICE_ACCOUNT_ENV_VARS.filter((name) => Boolean((env[name] || '').trim()));
}

export function applyLocalDemoEmulatorEnv(env: NodeJS.ProcessEnv = process.env): string {
  const projectId = resolveDemoProjectId(env);
  env.DEMO_MODE = 'true';
  env.VITE_USE_EMULATORS = 'true';
  env.DEMO_PROJECT_ID = projectId;
  env.FIREBASE_PROJECT_ID = projectId;
  env.VITE_FIREBASE_PROJECT_ID = projectId;
  env.GCLOUD_PROJECT = projectId;
  env.GOOGLE_CLOUD_PROJECT = projectId;
  env.FIREBASE_AUTH_EMULATOR_HOST = `127.0.0.1:${DEMO_EMULATOR_PORTS.auth}`;
  env.FIRESTORE_EMULATOR_HOST = `127.0.0.1:${DEMO_EMULATOR_PORTS.firestore}`;
  env.FIREBASE_STORAGE_EMULATOR_HOST = `127.0.0.1:${DEMO_EMULATOR_PORTS.storage}`;
  env.FIREBASE_STORAGE_BUCKET = `${projectId}.firebasestorage.app`;
  if (!env.APP_CHECK_ENFORCE) {
    env.APP_CHECK_ENFORCE = 'false';
  }
  return projectId;
}

export function assertSafeDemoEnvironment(
  context: string,
  options: { requireEmulatorHosts?: boolean; env?: NodeJS.ProcessEnv } = {}
): void {
  const env = options.env || process.env;
  const errors: string[] = [];

  if ((env.NODE_ENV || '').trim().toLowerCase() === 'production') {
    errors.push('NODE_ENV is set to "production". Demo/emulator mode is forbidden in production.');
  }

  const projectIdsToCheck: Array<[string, string | undefined]> = [
    ['DEMO_PROJECT_ID / FIREBASE_PROJECT_ID', resolveDemoProjectId(env)],
    ['GCLOUD_PROJECT', env.GCLOUD_PROJECT?.trim()],
    ['GOOGLE_CLOUD_PROJECT', env.GOOGLE_CLOUD_PROJECT?.trim()],
    ['VITE_FIREBASE_PROJECT_ID', env.VITE_FIREBASE_PROJECT_ID?.trim()],
  ];

  for (const [label, value] of projectIdsToCheck) {
    if (value && !value.startsWith('demo-')) {
      errors.push(`${label} must start with "demo-" (got "${value}"). Refusing to touch a live project.`);
    }
  }

  const setKeyVars = findSetServiceAccountVars(env);
  if (setKeyVars.length > 0) {
    errors.push(
      `Service account / credential env var(s) detected (${setKeyVars.join(', ')}). Unset them before running demo mode.`
    );
  }

  const emulatorVars: Array<[string, string]> = [
    ['FIREBASE_AUTH_EMULATOR_HOST', (env.FIREBASE_AUTH_EMULATOR_HOST || '').trim()],
    ['FIRESTORE_EMULATOR_HOST', (env.FIRESTORE_EMULATOR_HOST || '').trim()],
    ['FIREBASE_STORAGE_EMULATOR_HOST', (env.FIREBASE_STORAGE_EMULATOR_HOST || '').trim()],
  ];

  for (const [name, val] of emulatorVars) {
    if (options.requireEmulatorHosts && !val) {
      errors.push(`${name} is required in ${context}.`);
    } else if (val && !isLocalhostEmulatorHost(val)) {
      errors.push(`${name} must bind to localhost (127.0.0.1:<port> or localhost:<port>), got "${val}".`);
    }
  }

  if (errors.length > 0) {
    const details = errors.map((e) => `  - ${e}`).join('\n');
    throw new Error(`SAFETY ABORT [${context}]:\n${details}`);
  }
}
