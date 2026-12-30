import { getAdminDb } from '../firebaseAdmin.ts';

export type CounterKind = 'students' | 'agents' | 'leads';

const PREFIX_MAP: Record<CounterKind, string> = {
  students: '4U-S-',
  agents: '4U-A-',
  leads: 'LD-4U-',
};

/**
 * Generates an atomic sequential human-readable ID backed by /counters/{kind}.
 * Formats: 4U-S-000001 (students), 4U-A-000001 (agents), LD-4U-000001 (leads).
 */
export async function nextSequentialId(kind: CounterKind): Promise<string> {
  const db = getAdminDb();
  const ref = db.collection('counters').doc(kind);
  const nextVal = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const current = snap.exists && typeof snap.data()?.value === 'number' ? (snap.data()!.value as number) : 0;
    const updated = current + 1;
    tx.set(ref, { value: updated, updatedAt: new Date().toISOString() }, { merge: true });
    return updated;
  });
  return `${PREFIX_MAP[kind]}${String(nextVal).padStart(6, '0')}`;
}
