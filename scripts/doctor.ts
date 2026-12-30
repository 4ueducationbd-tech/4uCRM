/**
 * Cross-platform environment doctor for 4U Education local emulator demo.
 * Checks: Node version, Java 21+, firebase-tools, required ports free, .env.demo completeness,
 * demo- project ID, NODE_ENV !== 'production', and no service-account credential env vars.
 */
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { execSync } from 'node:child_process';
import dotenv from 'dotenv';
import {
  DEMO_EMULATOR_PORTS,
  findSetServiceAccountVars,
  resolveDemoProjectId,
} from '../server/lib/demoSafety.ts';

interface CheckResult {
  name: string;
  ok: boolean;
  detail: string;
  fix?: string;
}

const results: CheckResult[] = [];

function record(r: CheckResult) {
  results.push(r);
  const tag = r.ok ? '[PASS]' : '[FAIL]';
  console.log(`${tag} ${r.name}: ${r.detail}`);
  if (!r.ok && r.fix) {
    console.log(`       Fix: ${r.fix}`);
  }
}

function parseJavaMajor(output: string): number | null {
  const match = output.match(/version "(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const first = Number(match[1]);
  if (first === 1 && match[2]) return Number(match[2]);
  return Number.isFinite(first) ? first : null;
}

function checkPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => {
      server.close(() => resolve(true));
    });
    server.listen(port, '127.0.0.1');
  });
}

async function runDoctor() {
  console.log('\n4U Education Local Emulator Doctor\n----------------------------------');

  // 1. Node version
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  record({
    name: 'Node.js',
    ok: nodeMajor >= 20,
    detail: `v${process.versions.node}`,
    fix: 'Install Node.js 22 LTS from https://nodejs.org/ (or via winget/brew/nvm).',
  });

  // 2. Java 21+
  try {
    const javaOut = execSync('java -version 2>&1', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const major = parseJavaMajor(javaOut);
    record({
      name: 'Java (21+ required)',
      ok: major !== null && major >= 21,
      detail: major ? `Java ${major}` : javaOut.split('\n')[0].trim(),
      fix:
        process.platform === 'win32'
          ? 'PowerShell: winget install EclipseAdoptium.Temurin.21.JDK (then reopen terminal)'
          : process.platform === 'darwin'
          ? 'macOS: brew install openjdk@21'
          : 'Linux: sudo apt update && sudo apt install -y openjdk-21-jre-headless',
    });
  } catch {
    record({
      name: 'Java (21+ required)',
      ok: false,
      detail: 'java command not found on PATH',
      fix:
        process.platform === 'win32'
          ? 'PowerShell: winget install EclipseAdoptium.Temurin.21.JDK (then reopen terminal)'
          : process.platform === 'darwin'
          ? 'macOS: brew install openjdk@21'
          : 'Linux: sudo apt update && sudo apt install -y openjdk-21-jre-headless',
    });
  }

  // 3. firebase-tools
  try {
    const fbVersion = execSync('firebase --version', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    record({
      name: 'firebase-tools',
      ok: Boolean(fbVersion),
      detail: `v${fbVersion}`,
    });
  } catch {
    record({
      name: 'firebase-tools',
      ok: false,
      detail: 'firebase CLI not found',
      fix: 'Install globally: npm install -g firebase-tools',
    });
  }

  // 4. .env.demo present & complete
  const envDemoPath = path.resolve(process.cwd(), '.env.demo');
  const envExists = fs.existsSync(envDemoPath);
  let parsedEnv: Record<string, string> = {};
  if (envExists) {
    parsedEnv = dotenv.parse(fs.readFileSync(envDemoPath, 'utf8'));
    const requiredPasswords = [
      'DEMO_OWNER_PASSWORD',
      'DEMO_COUNSELOR_PASSWORD',
      'DEMO_AGENT_PASSWORD',
      'DEMO_STUDENT_PASSWORD',
    ];
    const missing = requiredPasswords.filter((k) => (parsedEnv[k] || '').trim().length < 6);
    record({
      name: '.env.demo',
      ok: missing.length === 0,
      detail:
        missing.length === 0
          ? 'Found and all 4 demo passwords are set (>= 6 chars).'
          : `Missing or short (<6 chars): ${missing.join(', ')}`,
      fix: 'Open .env.demo and fill all 4 DEMO_*_PASSWORD values with fake demo passwords (>= 6 chars).',
    });
  } else {
    record({
      name: '.env.demo',
      ok: false,
      detail: '.env.demo file not found',
      fix:
        process.platform === 'win32'
          ? 'PowerShell: Copy-Item .env.example .env.demo'
          : 'Mac/Linux: cp .env.example .env.demo',
    });
  }

  // 5. Safety: demo- project ID, NODE_ENV, service account vars
  const mergedEnv = { ...process.env, ...parsedEnv };
  const projectId = resolveDemoProjectId(mergedEnv);
  record({
    name: 'Demo Project ID',
    ok: projectId.startsWith('demo-'),
    detail: projectId,
    fix: 'Set DEMO_PROJECT_ID=demo-4u-education and VITE_FIREBASE_PROJECT_ID=demo-4u-education in .env.demo.',
  });

  const nodeEnvProd = (mergedEnv.NODE_ENV || '').trim().toLowerCase() === 'production';
  record({
    name: 'NODE_ENV Safety',
    ok: !nodeEnvProd,
    detail: mergedEnv.NODE_ENV || '(unset)',
    fix: 'Unset NODE_ENV or set NODE_ENV=development in .env.demo.',
  });

  const saVars = findSetServiceAccountVars(mergedEnv);
  record({
    name: 'No Service Account Keys',
    ok: saVars.length === 0,
    detail: saVars.length === 0 ? 'None set (safe)' : `Set: ${saVars.join(', ')}`,
    fix:
      process.platform === 'win32'
        ? `PowerShell: ${saVars.map((v) => `Remove-Item Env:${v}`).join('; ')}`
        : `Mac/Linux: unset ${saVars.join(' ')}`,
  });

  // 6. Required ports free on 127.0.0.1
  for (const [label, port] of Object.entries(DEMO_EMULATOR_PORTS)) {
    const free = await checkPortFree(port);
    record({
      name: `Port ${port} (${label})`,
      ok: free,
      detail: free ? 'Available on 127.0.0.1' : 'Already in use',
      fix:
        process.platform === 'win32'
          ? `PowerShell: Get-NetTCPConnection -LocalPort ${port} | Select OwningProcess`
          : `Mac/Linux: lsof -i :${port}`,
    });
  }

  const failed = results.filter((r) => !r.ok);
  console.log('\n----------------------------------');
  if (failed.length === 0) {
    console.log('All doctor checks passed! Run: npm run demo');
    process.exit(0);
  }
  console.log(`${failed.length} check(s) failed. Fix the items above and rerun: npm run doctor`);
  process.exit(1);
}

runDoctor().catch((err) => {
  console.error('doctor failed:', err);
  process.exit(1);
});
