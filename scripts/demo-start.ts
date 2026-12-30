/**
 * Cross-platform Firebase Emulator Suite launcher (Auth, Firestore, Storage on 127.0.0.1 only).
 * Enforces demo- project ID and refuses to run if live credentials or NODE_ENV=production are set.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import dotenv from 'dotenv';
import {
  applyLocalDemoEmulatorEnv,
  assertSafeDemoEnvironment,
} from '../server/lib/demoSafety.ts';

const envDemoPath = path.resolve(process.cwd(), '.env.demo');
if (fs.existsSync(envDemoPath)) {
  dotenv.config({ path: envDemoPath, override: false });
}
dotenv.config({ override: false });

const projectId = applyLocalDemoEmulatorEnv(process.env);
assertSafeDemoEnvironment('scripts/demo-start.ts', { requireEmulatorHosts: true });

const args = [
  'emulators:start',
  '--project',
  projectId,
  '--only',
  'auth,firestore,storage',
  '--import=./demo-data',
  '--export-on-exit',
];

console.log(`Starting Firebase Emulators (project: ${projectId}, bound to 127.0.0.1 only)...`);
const child = spawn('firebase', args, {
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: process.env,
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
