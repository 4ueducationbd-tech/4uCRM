/**
 * Cross-platform restore of ./backups/<name> back into ./demo-data.
 * Usage: npm run demo:restore <backup-name>
 */
import fs from 'node:fs';
import path from 'node:path';

const requested = (process.argv[2] || '').trim();
const backupsRoot = path.resolve(process.cwd(), 'backups');
const demoDataDir = path.resolve(process.cwd(), 'demo-data');

if (!requested) {
  console.error('Usage: npm run demo:restore <backup-name>');
  if (fs.existsSync(backupsRoot)) {
    const entries = fs.readdirSync(backupsRoot).sort().reverse();
    if (entries.length > 0) {
      console.log('Available backups:\n' + entries.map((e) => `  - ${e}`).join('\n'));
    }
  }
  process.exit(1);
}

// Prevent path traversal outside backups/
if (requested.includes('..') || requested.includes('/') || requested.includes('\\')) {
  console.error('Invalid backup name. Pass only the folder name inside backups/.');
  process.exit(1);
}

const sourceDir = path.resolve(backupsRoot, requested);
if (!sourceDir.startsWith(backupsRoot + path.sep) || !fs.existsSync(sourceDir)) {
  console.error(`Backup not found: backups/${requested}`);
  process.exit(1);
}

if (fs.existsSync(demoDataDir)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const preRestoreDir = path.join(backupsRoot, `pre-restore-${stamp}`);
  fs.cpSync(demoDataDir, preRestoreDir, { recursive: true, force: true });
  console.log(`Saved safety copy of current demo-data to backups/pre-restore-${stamp}`);
  fs.rmSync(demoDataDir, { recursive: true, force: true });
}

fs.cpSync(sourceDir, demoDataDir, { recursive: true, force: true });
console.log(`Restored backups/${requested} into ./demo-data.`);
console.log('Restart emulators (npm run demo) to load the restored snapshot.');
