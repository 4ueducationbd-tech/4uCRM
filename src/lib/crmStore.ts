import type { User } from 'firebase/auth';
import { getFreshIdToken } from './firebase';
import type {
  AuditLogRecord,
  LeadActivity,
  LeadActivityType,
  LeadRecord,
  SheetsSyncReport,
  UserProfileRecord,
  UserRole,
  WhatsAppMessage,
  WhatsAppViewingLock,
} from '../types/admissions';

export const DEFAULT_POLL_INTERVAL_MS = 12_000;

interface ApiEnvelope<T> {
  ok?: boolean;
  error?: string;
  [key: string]: unknown;
  data?: T;
}

async function apiRequest<T = Record<string, unknown>>(
  user: User,
  url: string,
  init: RequestInit = {}
): Promise<T> {
  const token = await getFreshIdToken(user);
  if (!token) {
    throw new Error('Authentication required. Please sign in again.');
  }
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (init.body && !(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, { ...init, headers });
  const json = (await res.json().catch(() => ({}))) as ApiEnvelope<T>;
  if (!res.ok || json.ok === false) {
    const err = new Error(json.error || `Request failed (${res.status})`) as Error & {
      status?: number;
    };
    err.status = res.status;
    throw err;
  }
  return json as unknown as T;
}

/**
 * Pure RFC-4180 CSV parser for instant client-side upload preview only.
 * Actual import validation, deduplication, and storage happen on the server.
 */
export function parseCsvText(csvText: string): Array<Record<string, string>> {
  const input = String(csvText || '').replace(/^\uFEFF/, '');
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) records.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((c) => c.length > 0)) records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) records.push(row);
  if (records.length < 2) return [];

  const headers = records[0].map((h, idx) => h.trim() || `col_${idx + 1}`);
  return records.slice(1).map((vals) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (vals[idx] ?? '').trim();
    });
    return obj;
  });
}

// =============================================================================
// LEADS (Stage 7 API-only — zero direct browser Firestore calls)
// =============================================================================
export async function fetchLeadsViaApi(user: User): Promise<LeadRecord[]> {
  const res = await apiRequest<{ ok: boolean; leads: LeadRecord[] }>(user, '/api/leads');
  const items = Array.isArray(res.leads) ? res.leads : [];
  return [...items].sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
}

export function pollLeadsForUser(
  user: User,
  onData: (leads: LeadRecord[]) => void,
  onError?: (err: Error) => void,
  intervalMs = DEFAULT_POLL_INTERVAL_MS
): () => void {
  let cancelled = false;
  let running = false;

  const load = async () => {
    if (cancelled || running) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    running = true;
    try {
      const rows = await fetchLeadsViaApi(user);
      if (!cancelled) onData(rows);
    } catch (err) {
      if (!cancelled) {
        onError?.(err instanceof Error ? err : new Error('Failed to load leads from API.'));
      }
    } finally {
      running = false;
    }
  };

  void load();
  const timer = window.setInterval(() => {
    void load();
  }, intervalMs);

  const onVis = () => {
    if (document.visibilityState === 'visible') {
      void load();
    }
  };
  document.addEventListener('visibilitychange', onVis);

  return () => {
    cancelled = true;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVis);
  };
}

export async function createLeadViaApi(
  payload: Record<string, unknown>,
  user: User
): Promise<LeadRecord> {
  const res = await apiRequest<{ ok: boolean; lead: LeadRecord }>(user, '/api/leads', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  return res.lead;
}

export async function updateLeadViaApi(
  leadId: string,
  patch: Record<string, unknown>,
  user: User
): Promise<{ id: string; updated_at: string; updates?: Record<string, unknown> }> {
  return apiRequest(user, `/api/leads/${encodeURIComponent(leadId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  });
}

export async function claimLeadViaApi(
  leadId: string,
  user: User
): Promise<{ id: string; assignedTo: string; assignedToName: string; counselor: string; updated_at: string }> {
  return apiRequest(user, `/api/leads/${encodeURIComponent(leadId)}/claim`, {
    method: 'POST',
  });
}

export async function deleteLeadViaApi(leadId: string, user: User): Promise<void> {
  await apiRequest(user, `/api/leads/${encodeURIComponent(leadId)}`, {
    method: 'DELETE',
  });
}

export async function revealLeadPassportViaApi(
  leadId: string,
  user: User
): Promise<string | null> {
  try {
    const res = await apiRequest<{ ok: boolean; pii?: { passport_no?: string } }>(
      user,
      `/api/leads/${encodeURIComponent(leadId)}/pii`
    );
    return res.pii?.passport_no || null;
  } catch (err) {
    if ((err as { status?: number })?.status === 404) return null;
    throw err;
  }
}

export async function saveLeadPassportViaApi(
  leadId: string,
  passportNo: string,
  user: User
): Promise<string> {
  const res = await apiRequest<{ ok: boolean; passport_masked: string }>(
    user,
    `/api/leads/${encodeURIComponent(leadId)}/pii`,
    {
      method: 'PUT',
      body: JSON.stringify({ passport_no: passportNo.trim() }),
    }
  );
  return res.passport_masked;
}

export async function fetchLeadActivitiesViaApi(
  leadId: string,
  user: User
): Promise<LeadActivity[]> {
  const res = await apiRequest<{ ok: boolean; activities: LeadActivity[] }>(
    user,
    `/api/leads/${encodeURIComponent(leadId)}/activities`
  );
  return Array.isArray(res.activities) ? res.activities : [];
}

export async function addLeadActivityViaApi(
  leadId: string,
  type: LeadActivityType,
  text: string,
  user: User
): Promise<LeadActivity> {
  const res = await apiRequest<{ ok: boolean; activity: LeadActivity }>(
    user,
    `/api/leads/${encodeURIComponent(leadId)}/activities`,
    {
      method: 'POST',
      body: JSON.stringify({ type, text: text.trim().slice(0, 2000) }),
    }
  );
  return res.activity;
}

// =============================================================================
// TEAM & AUDIT LOGS (API-only)
// =============================================================================
export interface CounselorSummary {
  uid: string;
  displayName: string;
  email: string;
  role: string;
}

export async function fetchTeamCounselorsViaApi(user: User): Promise<CounselorSummary[]> {
  const res = await apiRequest<{ ok: boolean; counselors: CounselorSummary[] }>(
    user,
    '/api/team/counselors'
  );
  return Array.isArray(res.counselors) ? res.counselors : [];
}

export async function fetchAdminUsersViaApi(user: User): Promise<UserProfileRecord[]> {
  const res = await apiRequest<{ ok: boolean; users: UserProfileRecord[] }>(
    user,
    '/api/admin/users'
  );
  return Array.isArray(res.users) ? res.users : [];
}

export async function updateTeamMemberViaApi(
  uid: string,
  payload: { role: UserRole; active: boolean; accountStatus?: string },
  user: User
): Promise<void> {
  await apiRequest(user, `/api/admin/users/${encodeURIComponent(uid)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export async function fetchAuditLogsViaApi(user: User): Promise<AuditLogRecord[]> {
  const res = await apiRequest<{ ok: boolean; logs: AuditLogRecord[] }>(
    user,
    '/api/admin/audit-logs'
  );
  return Array.isArray(res.logs) ? res.logs : [];
}

// =============================================================================
// WHATSAPP SHARED INBOX, WHISPER NOTES & VIEWING LOCKS (API-only)
// =============================================================================
export async function fetchWhatsAppMessagesViaApi(user: User): Promise<WhatsAppMessage[]> {
  const res = await apiRequest<{ ok: boolean; messages: WhatsAppMessage[] }>(
    user,
    '/api/whatsapp/threads'
  );
  return Array.isArray(res.messages) ? res.messages : [];
}

export async function fetchWhatsAppLocksViaApi(user: User): Promise<WhatsAppViewingLock[]> {
  const res = await apiRequest<{ ok: boolean; locks: WhatsAppViewingLock[] }>(
    user,
    '/api/whatsapp/locks'
  );
  return Array.isArray(res.locks) ? res.locks : [];
}

export async function acquireWhatsAppLockViaApi(
  leadId: string,
  user: User
): Promise<{ lockedByOther: boolean; lock: WhatsAppViewingLock }> {
  return apiRequest(user, `/api/whatsapp/threads/${encodeURIComponent(leadId)}/lock`, {
    method: 'POST',
  });
}

export async function releaseWhatsAppLockViaApi(leadId: string, user: User): Promise<void> {
  await apiRequest(user, `/api/whatsapp/threads/${encodeURIComponent(leadId)}/lock`, {
    method: 'DELETE',
  });
}

export async function markThreadReadViaApi(leadId: string, user: User): Promise<void> {
  await apiRequest(user, `/api/whatsapp/threads/${encodeURIComponent(leadId)}/read`, {
    method: 'POST',
  });
}

export async function sendWhatsAppMessageViaApi(
  payload: { leadId: string; phone: string; body: string; isWhisper?: boolean },
  user: User
): Promise<{
  ok: boolean;
  message: WhatsAppMessage;
  deliveryStatus: WhatsAppMessage['deliveryStatus'];
  isWhisper?: boolean;
  cloudApiSent?: boolean;
  cloudError?: string;
}> {
  return apiRequest(user, '/api/whatsapp/send', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

// =============================================================================
// GOOGLE SHEETS SYNC & CSV IMPORT / EXPORT (Owner-only API)
// =============================================================================
export interface SheetsStatusPayload {
  configured: boolean;
  spreadsheetIdPreview: string;
  range: string;
  tabs?: string[];
  lastReport: SheetsSyncReport | null;
}

export async function fetchSheetsStatusViaApi(user: User): Promise<SheetsStatusPayload> {
  return apiRequest<SheetsStatusPayload>(user, '/api/sheets/status');
}

export async function syncMasterSheetViaApi(
  user: User,
  spreadsheetId?: string
): Promise<SheetsSyncReport> {
  const body: Record<string, string> = {};
  if (spreadsheetId && spreadsheetId.trim()) body.spreadsheetId = spreadsheetId.trim();
  const res = await apiRequest<{ ok: boolean; report: SheetsSyncReport }>(user, '/api/sheets/sync', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  return res.report;
}

export async function importCsvViaApi(
  user: User,
  payload: { file?: File; rows?: Array<Record<string, string>>; label?: string }
): Promise<SheetsSyncReport> {
  if (payload.file) {
    const fd = new FormData();
    fd.append('file', payload.file);
    const res = await apiRequest<{ ok: boolean; report: SheetsSyncReport }>(
      user,
      '/api/admin/leads/import',
      { method: 'POST', body: fd }
    );
    return res.report;
  }
  const res = await apiRequest<{ ok: boolean; report: SheetsSyncReport }>(
    user,
    '/api/admin/leads/import',
    {
      method: 'POST',
      body: JSON.stringify({ rows: payload.rows, label: payload.label || 'CSV Upload' }),
    }
  );
  return res.report;
}

export async function exportLeadsCsvViaApi(user: User, onlyFlown = false): Promise<void> {
  const token = await getFreshIdToken(user);
  if (!token) throw new Error('Please sign in again.');
  const url = onlyFlown ? '/api/admin/leads/export?status=Fly' : '/api/admin/leads/export';
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const errJson = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errJson.error || 'CSV export failed.');
  }
  const blob = await res.blob();
  const objUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objUrl;
  const dateTag = new Date().toISOString().slice(0, 10);
  link.download = onlyFlown
    ? `4u-flown-students-${dateTag}.csv`
    : `4u-education-crm-leads-${dateTag}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objUrl);
}
