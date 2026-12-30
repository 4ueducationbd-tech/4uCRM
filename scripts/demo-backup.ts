/**
 * Cross-platform backup of ./demo-data into ./backups/demo-data-<timestamp> (gitignored).
 */
import fs from 'node:fs';
import path from 'node:path';

const sourceDir = path.resolve(process.cwd(), 'demo-data');
const backupsRoot = path.resolve(process.cwd(), 'backups');

if (!fs.existsSync(sourceDir)) {
  console.error('No ./demo-data folder found to back up yet. Run npm run demo first.');
  process.exit(1);
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const backupName = `demo-data-${stamp}`;
const targetDir = path.join(backupsRoot, backupName);

fs.mkdirSync(backupsRoot, { recursive: true });
fs.cpSync(sourceDir, targetDir, { recursive: true, force: true });

console.log(`Backup created: backups/${backupName}`);
console.log(`Restore anytime with: npm run demo:restore ${backupName}`);
