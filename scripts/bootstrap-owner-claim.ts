/**
 * One-time Owner Bootstrap Script (NO sample data, NO hardcoded credentials).
 *
 * Grants the Firebase Auth custom claim { role: 'owner' } and ensures
 * /admins/{uid} and /users/{uid} exist in Firestore (default) database
 * for the existing Firebase Auth user matching SEED_OWNER_EMAIL.
 *
 * Safety guard:
 *   Refuses to run against any project whose ID does not start with "demo-"
 *   unless you either pass --confirm-project=<exact-project-id> OR type the
 *   exact project ID interactively when prompted.
 *
 * Usage:
 *   SEED_OWNER_EMAIL=owner@example.com npx tsx scripts/bootstrap-owner-claim.ts
 *   SEED_OWNER_EMAIL=owner@example.com npx tsx scripts/bootstrap-owner-claim.ts --confirm-project=test-project-5ddf0
 */

import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { getAdminAuth, getAdminDb, DATABASE_ID, PROJECT_ID } from '../server/firebaseAdmin.ts';

function readConfirmFlag(argv: string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg.startsWith('--confirm-project=')) {
      return arg.slice('--confirm-project='.length).trim();
    }
    if (arg === '--confirm-project' && argv[i + 1]) {
      return argv[i + 1].trim();
    }
  }
  return '';
}

async function confirmLiveProject(projectId: string): Promise<void> {
  if (projectId.startsWith('demo-')) {
    return;
  }

  const flagProject = readConfirmFlag(process.argv.slice(2));
  if (flagProject === projectId) {
    return;
  }

  if (!input.isTTY) {
    throw new Error(
      `SAFETY ABORT: Refusing to bootstrap owner on non-demo project "${projectId}" without confirmation. Pass --confirm-project=${projectId} or run interactively.`
    );
  }

  const rl = readline.createInterface({ input, output });
  try {
    const answer = (
      await rl.question(
        `WARNING: You are about to grant OWNER role on LIVE project "${projectId}" (database "${DATABASE_ID}").\nType "${projectId}" to confirm: `
      )
    ).trim();
    if (answer !== projectId) {
      throw new Error('Confirmation did not match project ID. Aborted without making changes.');
    }
  } finally {
    rl.close();
  }
}

async function main() {
  const ownerEmail = (process.env.SEED_OWNER_EMAIL || '').trim().toLowerCase();
  if (!ownerEmail || !ownerEmail.includes('@')) {
    throw new Error(
      'Missing or invalid SEED_OWNER_EMAIL environment variable. Set SEED_OWNER_EMAIL before running this script.'
    );
  }

  if (!PROJECT_ID) {
    throw new Error('Could not resolve Firebase project ID from environment or firebase-applet-config.json.');
  }

  await confirmLiveProject(PROJECT_ID);

  const auth = getAdminAuth();
  const db = getAdminDb();

  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(ownerEmail);
  } catch {
    throw new Error(
      `No Firebase Auth user found for "${ownerEmail}" in project "${PROJECT_ID}". Create the account first (via Continue with Google or Firebase Console → Authentication → Users with a strong password), then re-run this script.`
    );
  }

  const existingClaims = userRecord.customClaims || {};
  await auth.setCustomUserClaims(userRecord.uid, {
    ...existingClaims,
    role: 'owner',
  });

  const now = new Date().toISOString();
  await db.collection('admins').doc(userRecord.uid).set(
    {
      uid: userRecord.uid,
      email: ownerEmail,
      role: 'owner',
      updatedAt: now,
    },
    { merge: true }
  );

  const userRef = db.collection('users').doc(userRecord.uid);
  const existingUserSnap = await userRef.get();
  await userRef.set(
    {
      uid: userRecord.uid,
      displayName: userRecord.displayName || ownerEmail.split('@')[0] || '4U Owner',
      email: ownerEmail,
      role: 'owner',
      active: true,
      preferredLanguage: 'en',
      updatedAt: now,
      ...(existingUserSnap.exists ? {} : { createdAt: now }),
    },
    { merge: true }
  );

  console.log(
    `Owner role granted successfully on project "${PROJECT_ID}" (database "${DATABASE_ID}") for ${ownerEmail} (uid: ${userRecord.uid}).`
  );
  console.log('Next step: Sign out and sign back in to the app so your ID token refreshes with the new owner claim.');
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
