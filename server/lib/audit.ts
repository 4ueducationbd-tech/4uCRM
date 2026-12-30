import crypto from 'crypto';
import { getAdminDb } from '../firebaseAdmin.ts';

export async function writeAuditLog(params: {
  action: string;
  byUid: string;
  byEmail?: string;
  targetId: string;
  summary: string;
}): Promise<string> {
  const db = getAdminDb();
  const id = `AUD-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const docData = {
    id,
    action: params.action.slice(0, 80),
    byUid: params.byUid.slice(0, 128),
    byEmail: (params.byEmail || '').slice(0, 150),
    targetId: params.targetId.slice(0, 128),
    summary: params.summary.slice(0, 500),
    createdAt: new Date().toISOString(),
  };
  await db.collection('auditLogs').doc(id).set(docData);
  return id;
}
