/**
 * Must be imported FIRST by emulator CLI scripts (demo-seed.ts, demo-reset.ts) so
 * .env.demo variables and demo safety checks execute before firebaseAdmin.ts loads.
 */
import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import {
  applyLocalDemoEmulatorEnv,
  assertSafeDemoEnvironment,
} from '../server/lib/demoSafety.ts';

const envDemoPath = path.resolve(process.cwd(), '.env.demo');
if (fs.existsSync(envDemoPath)) {
  dotenv.config({ path: envDemoPath, override: true });
}
dotenv.config({ override: false });

applyLocalDemoEmulatorEnv(process.env);
assertSafeDemoEnvironment('scripts/loadDemoEnv.ts', { requireEmulatorHosts: true });
