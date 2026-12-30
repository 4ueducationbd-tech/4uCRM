/**
 * Wipes local Firebase Emulator data (Auth + Firestore + Storage) and re-seeds fake demo data.
 * SAFETY: Strictly refuses to run unless all 3 emulator host env vars are configured.
 */
import './loadDemoEnv.ts';
import { getAdminAuth, getAdminBucket, getAdminDb } from '../server/firebaseAdmin.ts';
import { assertSafeDemoEnvironment } from '../server/lib/demoSafety.ts';
import { runDemoSeed } from './demo-seed.ts';

async function wipeCollection(collectionName: string) {
  const db = getAdminDb();
  const snap = await db.collection(collectionName).get();
  for (const docSnap of snap.docs) {
    await db.recursiveDelete(docSnap.ref);
  }
}

async function runReset() {
  assertSafeDemoEnvironment('scripts/demo-reset.ts', { requireEmulatorHosts: true });

  // Wipe Auth emulator users
  const auth = getAdminAuth();
  let pageToken: string | undefined;
  do {
    const listed = await auth.listUsers(100, pageToken);
    if (listed.users.length > 0) {
      await auth.deleteUsers(listed.users.map((u) => u.uid));
    }
    pageToken = listed.pageToken;
  } while (pageToken);

  // Wipe Firestore emulator collections
  for (const col of ['admins', 'users', 'agents', 'leads', 'auditLogs', 'counters', 'whatsapp_messages', 'settings']) {
    await wipeCollection(col);
  }

  // Wipe Storage emulator objects
  const bucket = getAdminBucket();
  await bucket.deleteFiles({ force: true }).catch(() => undefined);

  console.log('Emulators wiped cleanly. Reseeding...');
  await runDemoSeed();
}

runReset().catch((err) => {
  console.error('demo-reset failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
