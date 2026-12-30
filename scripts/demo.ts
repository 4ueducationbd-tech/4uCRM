/**
 * One-command cross-platform demo launcher (Windows PowerShell, macOS, Linux):
 *  1. Loads .env.demo and enforces all fail-closed safety guards.
 *  2. Starts Auth (9099), Firestore (8080), Storage (9199) emulators with --import=./demo-data --export-on-exit.
 *  3. Waits for emulator ports on 127.0.0.1 to accept connections.
 *  4. Automatically seeds fake data if ./demo-data is missing or empty.
 *  5. Starts the 4U Education Express + Vite app on http://localhost:3000 in DEMO_MODE.
 *  6. On Ctrl+C, shuts down the app and lets emulators export cleanly.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import dotenv from 'dotenv';
import {
  DEMO_EMULATOR_PORTS,
  applyLocalDemoEmulatorEnv,
  assertSafeDemoEnvironment,
} from '../server/lib/demoSafety.ts';

function isDirEmptyOrMissing(dirPath: string): boolean {
  if (!fs.existsSync(dirPath)) return true;
  const entries = fs.readdirSync(dirPath);
  return entries.length === 0;
}

function waitForPort(port: number, host = '127.0.0.1', timeoutMs = 45000): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const attempt = () => {
      const socket = net.createConnection({ port, host });
      socket.once('connect', () => {
        socket.end();
        resolve();
      });
      socket.once('error', () => {
        socket.destroy();
        if (Date.now() - started > timeoutMs) {
          reject(new Error(`Timed out waiting for ${host}:${port} after ${timeoutMs}ms`));
        } else {
          setTimeout(attempt, 500);
        }
      });
    };
    attempt();
  });
}

async function run() {
  const envDemoPath = path.resolve(process.cwd(), '.env.demo');
  if (!fs.existsSync(envDemoPath)) {
    const copyCmd =
      process.platform === 'win32'
        ? 'Copy-Item .env.example .env.demo'
        : 'cp .env.example .env.demo';
    console.error(`Missing .env.demo. Run: ${copyCmd} and set the 4 DEMO_*_PASSWORD values.`);
    process.exit(1);
  }

  dotenv.config({ path: envDemoPath, override: true });
  const projectId = applyLocalDemoEmulatorEnv(process.env);
  assertSafeDemoEnvironment('scripts/demo.ts', { requireEmulatorHosts: true });

  const demoDataDir = path.resolve(process.cwd(), 'demo-data');
  const needsAutoSeed = isDirEmptyOrMissing(demoDataDir);

  let appProc: ChildProcess | null = null;
  let shuttingDown = false;

  const emulatorsProc = spawn(
    'firebase',
    [
      'emulators:start',
      '--project',
      projectId,
      '--only',
      'auth,firestore,storage',
      '--import=./demo-data',
      '--export-on-exit',
    ],
    {
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: process.env,
    }
  );

  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('\nShutting down demo app and exporting emulator data...');
    if (appProc && !appProc.killed) {
      appProc.kill(signal);
    }
    if (!emulatorsProc.killed) {
      emulatorsProc.kill(signal);
    }
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  emulatorsProc.on('exit', (code) => {
    if (appProc && !appProc.killed) {
      appProc.kill('SIGTERM');
    }
    if (!shuttingDown && code && code !== 0) {
      console.error(`Emulators exited with code ${code}. Run "npm run doctor" to diagnose.`);
    }
    process.exit(code ?? 0);
  });

  console.log(`Waiting for Firebase Emulators (project: ${projectId}) on 127.0.0.1...`);
  await Promise.all([
    waitForPort(DEMO_EMULATOR_PORTS.auth),
    waitForPort(DEMO_EMULATOR_PORTS.firestore),
    waitForPort(DEMO_EMULATOR_PORTS.storage),
  ]);

  if (needsAutoSeed) {
    console.log('./demo-data is empty — seeding fake demo data automatically...');
    const { runDemoSeed } = await import('./demo-seed.ts');
    await runDemoSeed();
  } else {
    console.log('Loaded existing ./demo-data snapshot (run "npm run demo:seed" anytime to refresh).');
  }

  console.log('Starting 4U Education app in DEMO_MODE on http://localhost:3000 ...');
  appProc = spawn('npx', ['tsx', 'server.ts'], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: process.env,
  });

  appProc.on('exit', (code) => {
    if (!shuttingDown) {
      console.log(`App server exited (${code ?? 0}). Stopping emulators...`);
      shutdown('SIGINT');
    }
  });
}

run().catch((err) => {
  console.error('npm run demo failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
