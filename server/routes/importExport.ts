import express from 'express';
import multer from 'multer';
import { GoogleAuth } from 'google-auth-library';
import { z } from 'zod';
import { getAdminDb } from '../firebaseAdmin.ts';
import {
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { nextSequentialId } from '../lib/counters.ts';
import { writeAuditLog } from '../lib/audit.ts';
import type {
  CounselingMode,
  DegreeLevel,
  GpaScale,
  LeadRecord,
  LeadStage,
  LeadStatus,
  ScoreBreakdown,
  SheetsSyncReport,
  Temperature,
} from '../../src/types/admissions.ts';

const router = express.Router();

export const DEFAULT_MASTER_CRM_SHEET_ID = '1wo4sNInHoWQ8HS3QwvKvRlaM8CqA2_kYgp7eSDYatAY';
export const STUDENTS_PIPELINE_RANGE = 'Students_Pipeline!A1:R500';
export const LEADS_MASTER_RANGE = 'Leads_Master!A1:M2000';

const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_CSV_IMPORT_ROWS = 500;
const MAX_SHEET_SYNC_ROWS = 2500;
const MAX_EXTRA_KEYS = 40;
const MAX_ERRORS_RETURNED = 60;

const csvUpload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_CSV_BYTES,
    files: 1,
  },
});

const LEAD_STAGES: readonly LeadStage[] = [
  'New Application',
  'File Submitted',
  'LOE Released / Offer Letter',
  'Visa Submission',
  'SEV (Single Entry Visa) Submission',
  'Flight Booking',
  'Fly to MY',
];

const LEAD_STATUSES: readonly LeadStatus[] = [
  'Ongoing process',
  'Fly',
  'Lost',
  'Need Followup',
];

const DEGREE_LEVELS: readonly DegreeLevel[] = [
  'Foundation',
  'Diploma',
  'Bachelor',
  'Master',
  'PhD',
];

function normHeader(h: string): string {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
}

/**
 * Exact headers from 4U_Master_CRM_2026 (Students_Pipeline & Leads_Master)
 * plus common CRM/Excel aliases. Unmapped columns are preserved in lead.extra.
 */
const HEADER_TO_FIELD: Record<string, string> = {
  // Identity & Contact
  'student name': 'full_name',
  'full name': 'full_name',
  'applicant name': 'full_name',
  'lead name': 'full_name',
  name: 'full_name',
  phone: 'whatsapp',
  whatsapp: 'whatsapp',
  'whatsapp number': 'whatsapp',
  'whatsapp no': 'whatsapp',
  mobile: 'whatsapp',
  'phone number': 'whatsapp',
  contact: 'whatsapp',
  'alt phone': 'alt_phone',
  'alternative phone': 'alt_phone',
  email: 'email',
  'email address': 'email',
  nationality: 'nationality',
  'passport no': 'passport_no',
  passport: 'passport_no',
  'passport number': 'passport_no',
  'passport masked': 'passport_masked',
  location: 'location',
  city: 'city',
  district: 'district',
  address: 'address',

  // Academic & Program
  country: 'target_country',
  'target country': 'target_country',
  'preferred country': 'preferred_country',
  university: 'university',
  programme: 'programme',
  program: 'programme',
  'preferred field': 'preferred_field',
  field: 'preferred_field',
  'interested level': 'interested_level',
  'degree level': 'degree_level',
  level: 'degree_level',
  'last education': 'last_education',
  'highest qualification': 'highest_qualification',
  gpa: 'gpa',
  cgpa: 'gpa',
  'gpa scale': 'gpa_scale',
  'english status': 'english_status',
  ielts: 'english_status',
  'budget usd': 'budget_usd',
  budget: 'budget_usd',
  intake: 'intake',
  'target intake': 'target_intake',
  'intake months': 'intake_months',
  'intake year': 'intake_year',
  'study gap': 'study_gap',

  // Pipeline, EMGS, Arrival & Assignment
  'lead stage': 'lead_stage',
  stage: 'lead_stage',
  'lead status': 'lead_status',
  status: 'lead_status',
  'emgs status': 'emgs_status',
  'emgs percent': 'emgs_percent',
  'emgs %': 'emgs_percent',
  emgs: 'emgs_percent',
  'fees paid rm': 'fees_paid_rm',
  'fees paid': 'fees_paid_rm',
  'arrival status': 'arrival_status',
  'arrival datetime': 'arrival_datetime',
  'arrival date': 'arrival_datetime',
  counselor: 'counselor',
  counsellor: 'counselor',
  agent: 'counselor',
  'assigned to': 'counselor',
  'lead source': 'lead_source',
  source: 'lead_source',
  'follow up date': 'follow_up_date',
  'next follow up': 'follow_up_date',
  nextfollowupat: 'follow_up_date',
  'lost reason': 'lost_reason',
  'counseling mode': 'counseling_mode',
  remarks: 'remarks',
  notes: 'notes',
  'utm source': 'utm_source',
  'utm campaign': 'utm_campaign',
  'created at': 'created_at',
  'lead id': '_ignore',
  id: '_ignore',
  'updated at': '_ignore',
  'extra json': '_ignore',
};

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) and formats RFC-4180 CSV cell.
 */
export function sanitizeCsvCell(raw: unknown): string {
  const s = raw === null || raw === undefined ? '' : String(raw);
  const trimmedLeading = s.replace(/^\s+/, '');
  const needsQuotePrefix =
    trimmedLeading.length > 0 && /^[=+\-@\t\r]/.test(trimmedLeading);
  const safe = needsQuotePrefix || /^[\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

/**
 * RFC-4180 CSV parser supporting quoted newlines, escaped quotes, and CRLF/LF.
 */
export function parseCsvRecords(csvText: string): {
  headers: string[];
  rows: Array<Record<string, string>>;
} {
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
      if (row.some((cell) => cell.length > 0)) records.push(row);
      row = [];
      field = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) records.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    records.push(row);
  }

  if (records.length === 0) {
    return { headers: [], rows: [] };
  }

  const headers = records[0].map((h, idx) => h.trim().slice(0, 80) || `col_${idx + 1}`);
  const rows = records.slice(1).map((vals) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      obj[h] = (vals[idx] ?? '').trim();
    });
    return obj;
  });

  return { headers, rows };
}

/**
 * Normalizes phone numbers to E.164:
 * - Local Bangladesh 01x (11 digits) -> +8801...
 * - Bangladesh 1x (10 digits) -> +8801...
 * - Explicit +60 / +44 / +1 / other prefixes preserved as-is.
 */
export function normalizePhoneE164(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 6) return '';

  if (trimmed.startsWith('+')) {
    return `+${digits}`;
  }
  if (digits.startsWith('00') && digits.length > 8) {
    return `+${digits.slice(2)}`;
  }
  if (digits.startsWith('880') && digits.length === 13) {
    return `+${digits}`;
  }
  if (digits.startsWith('01') && digits.length === 11) {
    return `+88${digits}`;
  }
  if (digits.startsWith('1') && digits.length === 10) {
    return `+880${digits}`;
  }
  return `+${digits}`;
}

/**
 * Deduplication key derived from normalized E.164 phone so local BD formats
 * (01712345678, 8801712345678, +8801712345678) always match the same lead,
 * while preserving international prefixes like +60 to avoid collisions.
 */
export function normalizePhoneDedupeKey(raw: string): string {
  const e164 = normalizePhoneE164(raw);
  if (!e164) return '';
  return e164.replace(/\D/g, '');
}

export function normalizePassportLookupKey(raw: string): string {
  const cleaned = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return cleaned.length >= 4 ? cleaned : '';
}

function maskPassport(raw: string): string {
  const clean = raw.replace(/\s+/g, '');
  if (!clean) return '';
  if (clean.length <= 4) return '*'.repeat(clean.length);
  return `${'*'.repeat(Math.min(8, clean.length - 4))}${clean.slice(-4)}`;
}

function sanitizeExtraKey(raw: string): string {
  return raw
    .trim()
    .replace(/[./$#[\]]/g, '_')
    .slice(0, 60);
}

function sanitizeText(raw: string, maxLen: number): string {
  return raw.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
}

function matchStage(raw: string | undefined): LeadStage | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  const exact = LEAD_STAGES.find((st) => st.toLowerCase() === s);
  if (exact) return exact;
  if (s.includes('fly to my') || s === 'flown' || s === 'arrived' || s === 'fly') return 'Fly to MY';
  if (s.includes('flight')) return 'Flight Booking';
  if (s.includes('sev') || s.includes('single entry')) return 'SEV (Single Entry Visa) Submission';
  if (s.includes('visa') || s.includes('emgs')) return 'Visa Submission';
  if (s.includes('loe') || s.includes('offer')) return 'LOE Released / Offer Letter';
  if (s.includes('submit')) return 'File Submitted';
  if (s.includes('new') || s.includes('inquiry') || s.includes('lead')) return 'New Application';
  return undefined;
}

function matchStatus(raw: string | undefined): LeadStatus | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  const exact = LEAD_STATUSES.find((st) => st.toLowerCase() === s);
  if (exact) return exact;
  if (s.includes('fly') || s.includes('flown') || s.includes('arrived')) return 'Fly';
  if (s.includes('lost') || s.includes('unreachable') || s.includes('drop') || s.includes('cancel')) return 'Lost';
  if (s.includes('follow')) return 'Need Followup';
  if (s.includes('ongoing') || s.includes('active') || s.includes('process')) return 'Ongoing process';
  return undefined;
}

function matchDegree(raw: string | undefined): DegreeLevel | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (!s) return undefined;
  const exact = DEGREE_LEVELS.find((d) => d.toLowerCase() === s);
  if (exact) return exact;
  if (s.includes('found')) return 'Foundation';
  if (s.includes('dipl')) return 'Diploma';
  if (s.includes('phd') || s.includes('doctor')) return 'PhD';
  if (s.includes('master') || s.includes('msc') || s.includes('mba') || s.includes('postgrad')) return 'Master';
  if (s.includes('bach') || s.includes('bsc') || s.includes('bba') || s.includes('undergrad') || s.includes('hon')) return 'Bachelor';
  return undefined;
}

function parsePercent(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return undefined;
  return Math.min(100, Math.max(0, Math.round(num)));
}

function parseAmountRm(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.round(num * 100) / 100;
}

function computeSimpleScore(gpa: number, gpaScale: GpaScale, budgetUsd: number): {
  score: number;
  temperature: Temperature;
  score_breakdown: ScoreBreakdown;
} {
  const maxGpa = gpaScale === '5.0' ? 5.0 : 4.0;
  const gpaNorm = Math.min(1, Math.max(0, gpa / maxGpa));
  const budgetNorm = Math.min(1, Math.max(0, budgetUsd / 12000));
  const academicFit = Math.round(gpaNorm * 50);
  const financialReadiness = Math.round(budgetNorm * 35);
  const intakeUrgency = 10;
  const engagementVelocity = 5;
  const score = academicFit + financialReadiness + intakeUrgency + engagementVelocity;
  const temperature: Temperature = score >= 75 ? 'Hot' : score >= 55 ? 'Warm' : 'Cold';
  return {
    score,
    temperature,
    score_breakdown: {
      academicFit,
      financialReadiness,
      intakeUrgency,
      engagementVelocity,
      total: score,
    },
  };
}

export function mapMasterSheetRow(row: Record<string, string>): {
  mapped: Record<string, string>;
  extra: Record<string, string>;
  unmappedKeys: string[];
} {
  const mapped: Record<string, string> = {};
  const extra: Record<string, string> = {};
  const unmappedKeys: string[] = [];

  for (const [rawKey, rawVal] of Object.entries(row)) {
    const val = sanitizeText(String(rawVal ?? ''), 1500);
    if (!val) continue;
    const canonical = HEADER_TO_FIELD[normHeader(rawKey)];
    if (canonical === '_ignore') continue;
    if (canonical) {
      if (!mapped[canonical]) {
        mapped[canonical] = val;
      }
    } else if (Object.keys(extra).length < MAX_EXTRA_KEYS) {
      const safeKey = sanitizeExtraKey(rawKey);
      if (safeKey) {
        extra[safeKey] = val.slice(0, 300);
        unmappedKeys.push(rawKey.trim().slice(0, 60));
      }
    }
  }

  return { mapped, extra, unmappedKeys };
}

export interface DedupeIndex {
  byPassport: Map<string, string>;
  byPhone: Map<string, string>;
  byEmail: Map<string, string>;
}

/**
 * Deduplication order: passport_no first, then normalized E.164 phone, then email.
 */
export function findDedupeMatch(
  index: DedupeIndex,
  candidate: { passportKey?: string; phoneKey?: string; emailKey?: string }
): string | null {
  if (candidate.passportKey && index.byPassport.has(candidate.passportKey)) {
    return index.byPassport.get(candidate.passportKey)!;
  }
  if (candidate.phoneKey && index.byPhone.has(candidate.phoneKey)) {
    return index.byPhone.get(candidate.phoneKey)!;
  }
  if (candidate.emailKey && index.byEmail.has(candidate.emailKey)) {
    return index.byEmail.get(candidate.emailKey)!;
  }
  return null;
}

interface IncomingBatchRow {
  tabName: string;
  rowNum: number;
  data: Record<string, string>;
}

function resolveSpreadsheetId(override?: string): string {
  const fromArg = (override || '').trim();
  const fromMasterEnv = (process.env.MASTER_CRM_SHEET_ID || '').trim();
  const fromGenericEnv = (process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '').trim();
  return fromArg || fromMasterEnv || fromGenericEnv || DEFAULT_MASTER_CRM_SHEET_ID;
}

async function upsertLeadBatch(params: {
  items: IncomingBatchRow[];
  source: 'csv' | 'google_sheets';
  label: string;
  spreadsheetId?: string;
  tabsRead?: string[];
  actorUid: string;
  actorEmail: string;
  maxRows: number;
}): Promise<SheetsSyncReport> {
  const db = getAdminDb();
  const now = new Date().toISOString();
  const cappedItems = params.items.slice(0, params.maxRows);

  // Load existing leads & counselor directory once
  const [existingSnap, usersSnap] = await Promise.all([
    db.collection('leads').limit(3000).get(),
    db.collection('users').limit(200).get(),
  ]);

  const leadsById = new Map<string, Record<string, unknown>>();
  const dedupeIndex: DedupeIndex = {
    byPassport: new Map(),
    byPhone: new Map(),
    byEmail: new Map(),
  };

  for (const docSnap of existingSnap.docs) {
    const data = docSnap.data() as Record<string, unknown>;
    leadsById.set(docSnap.id, data);
    const pKey = normalizePhoneDedupeKey(String(data.whatsapp || ''));
    if (pKey) dedupeIndex.byPhone.set(pKey, docSnap.id);
    const emailKey = String(data.email || '').trim().toLowerCase();
    if (emailKey) dedupeIndex.byEmail.set(emailKey, docSnap.id);
  }

  // Load server-only passport lookup keys from /leads/{id}/private/pii in parallel chunks
  const piiRefs = Array.from(leadsById.keys()).map((id) =>
    db.collection('leads').doc(id).collection('private').doc('pii')
  );
  const PII_CHUNK = 100;
  for (let i = 0; i < piiRefs.length; i += PII_CHUNK) {
    const chunk = piiRefs.slice(i, i + PII_CHUNK);
    const snaps = await db.getAll(...chunk);
    for (const piiSnap of snaps) {
      if (!piiSnap.exists) continue;
      const piiData = piiSnap.data() || {};
      const leadId = String(piiData.leadId || piiSnap.ref.parent.parent?.id || '');
      const key = normalizePassportLookupKey(
        String(piiData.passport_lookup_key || piiData.passport_no || '')
      );
      if (leadId && key) {
        dedupeIndex.byPassport.set(key, leadId);
      }
    }
  }

  // Counselor name/email -> UID lookup for automatic thread assignment
  const counselorByName = new Map<string, { uid: string; displayName: string }>();
  for (const uDoc of usersSnap.docs) {
    const u = uDoc.data() as { uid?: string; displayName?: string; email?: string; role?: string; active?: boolean };
    if (u.role === 'counselor' || u.role === 'owner') {
      const uid = u.uid || uDoc.id;
      const displayName = String(u.displayName || '').trim();
      if (displayName) counselorByName.set(displayName.toLowerCase(), { uid, displayName });
      if (u.email) counselorByName.set(u.email.toLowerCase(), { uid, displayName: displayName || u.email });
    }
  }

  let created = 0;
  let updated = 0;
  let flownLocked = 0;
  let skipped = 0;
  let errorCount = 0;
  const errors: string[] = [];
  const unmappedHeaderSet = new Set<string>();

  const pushError = (msg: string) => {
    errorCount += 1;
    if (errors.length < MAX_ERRORS_RETURNED) errors.push(msg);
  };

  for (const item of cappedItems) {
    const rowLabel = `${item.tabName} row ${item.rowNum}`;
    try {
      const { mapped, extra, unmappedKeys } = mapMasterSheetRow(item.data);
      unmappedKeys.forEach((k) => unmappedHeaderSet.add(k));

      const rawName = sanitizeText(mapped.full_name || '', 100);
      const rawPhone = mapped.whatsapp || '';
      const e164Phone = normalizePhoneE164(rawPhone);
      const phoneKey = normalizePhoneDedupeKey(rawPhone);
      const emailClean = sanitizeText(mapped.email || '', 150).toLowerCase();
      const rawPassport = sanitizeText(mapped.passport_no || '', 40);
      const passportKey = normalizePassportLookupKey(rawPassport);

      const hasAnyContact = Boolean(phoneKey || emailClean || passportKey);
      if (!rawName && !hasAnyContact) {
        skipped += 1;
        continue;
      }

      const matchedId = findDedupeMatch(dedupeIndex, {
        passportKey,
        phoneKey,
        emailKey: emailClean,
      });

      const resolvedCountry = sanitizeText(
        mapped.target_country || mapped.preferred_country || 'Malaysia',
        60
      );
      const counselorNameRaw = sanitizeText(mapped.counselor || '', 80);
      const matchedCounselor = counselorNameRaw
        ? counselorByName.get(counselorNameRaw.toLowerCase())
        : undefined;
      const incomingStage = matchStage(mapped.lead_stage);
      const incomingStatus = matchStatus(mapped.lead_status);
      const incomingDegree = matchDegree(mapped.degree_level || mapped.interested_level);
      const emgsPercent = parsePercent(mapped.emgs_percent);
      const feesPaidRm = parseAmountRm(mapped.fees_paid_rm);
      const incomingRemarks = sanitizeText(mapped.remarks || mapped.notes || '', 2000);
      const incomingFollowUp = sanitizeText(mapped.follow_up_date || '', 40);
      const incomingIntake = sanitizeText(mapped.intake || mapped.target_intake || '', 40);
      const incomingSource = sanitizeText(
        mapped.lead_source || (params.source === 'google_sheets' ? 'Google Sheet Sync' : 'Excel / CSV Import'),
        60
      );

      if (matchedId) {
        const existingData = leadsById.get(matchedId) || {};

        // Protect flown records: preserve lead_status === 'Fly' and arrival details unless Owner edits in UI
        if (existingData.lead_status === 'Fly') {
          flownLocked += 1;
          skipped += 1;
          continue;
        }

        const patch: Record<string, unknown> = {};
        const setIfChanged = (key: string, val: unknown) => {
          if (val === undefined || val === null || val === '') return;
          if (existingData[key] !== val) patch[key] = val;
        };

        if (rawName) setIfChanged('full_name', rawName);
        if (e164Phone) setIfChanged('whatsapp', e164Phone.slice(0, 25));
        if (emailClean) setIfChanged('email', emailClean);
        if (mapped.alt_phone) {
          const altNorm = normalizePhoneE164(mapped.alt_phone);
          if (altNorm) setIfChanged('alt_phone', altNorm.slice(0, 25));
        }
        if (resolvedCountry) setIfChanged('target_country', resolvedCountry);
        if (mapped.preferred_country) {
          setIfChanged('preferred_country', sanitizeText(mapped.preferred_country, 60));
        }
        if (mapped.university) setIfChanged('university', sanitizeText(mapped.university, 140));
        if (mapped.programme) {
          setIfChanged('programme', sanitizeText(mapped.programme, 160));
          setIfChanged('preferred_field', sanitizeText(mapped.programme, 80));
        }
        if (incomingIntake) {
          setIfChanged('intake', incomingIntake);
          setIfChanged('target_intake', incomingIntake);
        }
        if (incomingDegree) setIfChanged('degree_level', incomingDegree);
        if (mapped.interested_level) {
          setIfChanged('interested_level', sanitizeText(mapped.interested_level, 80));
        }
        if (mapped.last_education) {
          setIfChanged('last_education', sanitizeText(mapped.last_education, 120));
          setIfChanged('highest_qualification', sanitizeText(mapped.last_education, 100));
        }
        if (mapped.location) {
          setIfChanged('location', sanitizeText(mapped.location, 120));
          setIfChanged('city', sanitizeText(mapped.location, 80));
        }
        if (mapped.city) setIfChanged('city', sanitizeText(mapped.city, 80));
        if (mapped.emgs_status) setIfChanged('emgs_status', sanitizeText(mapped.emgs_status, 80));
        if (emgsPercent !== undefined) setIfChanged('emgs_percent', emgsPercent);
        if (feesPaidRm !== undefined) setIfChanged('fees_paid_rm', feesPaidRm);
        if (mapped.arrival_status) {
          setIfChanged('arrival_status', sanitizeText(mapped.arrival_status, 40));
        }
        if (mapped.arrival_datetime) {
          setIfChanged('arrival_datetime', sanitizeText(mapped.arrival_datetime, 40));
        }
        if (counselorNameRaw) {
          setIfChanged('counselor', counselorNameRaw);
          if (matchedCounselor) {
            setIfChanged('assignedTo', matchedCounselor.uid);
            setIfChanged('assignedToName', matchedCounselor.displayName);
          }
        }
        if (incomingStage) setIfChanged('lead_stage', incomingStage);
        if (incomingStatus) setIfChanged('lead_status', incomingStatus);
        if (incomingSource) setIfChanged('lead_source', incomingSource);
        if (incomingFollowUp) {
          setIfChanged('follow_up_date', incomingFollowUp);
          setIfChanged('nextFollowUpAt', incomingFollowUp);
        }
        if (incomingRemarks) {
          setIfChanged('remarks', incomingRemarks);
          setIfChanged('notes', incomingRemarks);
        }
        if (hasAnyContact && existingData.needs_contact_info === true) {
          patch.needs_contact_info = false;
        }

        if (rawPassport.length >= 3) {
          setIfChanged('passport_masked', maskPassport(rawPassport));
          await db
            .collection('leads')
            .doc(matchedId)
            .collection('private')
            .doc('pii')
            .set({
              leadId: matchedId,
              passport_no: rawPassport,
              ...(passportKey ? { passport_lookup_key: passportKey } : {}),
              updatedAt: now,
              updatedBy: params.actorUid,
            });
          if (passportKey) dedupeIndex.byPassport.set(passportKey, matchedId);
        }

        if (Object.keys(extra).length > 0) {
          const prevExtra =
            existingData.extra && typeof existingData.extra === 'object'
              ? (existingData.extra as Record<string, string>)
              : {};
          const mergedExtra = { ...prevExtra, ...extra };
          if (JSON.stringify(mergedExtra) !== JSON.stringify(prevExtra)) {
            patch.extra = mergedExtra;
          }
        }

        if (Object.keys(patch).length > 0) {
          patch.updated_at = now;
          await db.collection('leads').doc(matchedId).update(patch);
          const merged = { ...existingData, ...patch };
          leadsById.set(matchedId, merged);
          if (phoneKey) dedupeIndex.byPhone.set(phoneKey, matchedId);
          if (emailClean) dedupeIndex.byEmail.set(emailClean, matchedId);
          updated += 1;
        } else {
          skipped += 1;
        }
        continue;
      }

      // Create new lead (allow rows without phone/email/passport with needs_contact_info: true)
      const parsedGpa = mapped.gpa ? Number(mapped.gpa.replace(/[^0-9.]/g, '')) : 4.0;
      const gpa = Number.isFinite(parsedGpa) && parsedGpa > 0 && parsedGpa <= 5.0 ? parsedGpa : 4.0;
      const gpaScale: GpaScale =
        mapped.gpa_scale === '4.0' || mapped.gpa_scale === '5.0'
          ? mapped.gpa_scale
          : gpa > 4.0
            ? '5.0'
            : '4.0';

      const parsedBudget = mapped.budget_usd
        ? Number(mapped.budget_usd.replace(/[^0-9.]/g, ''))
        : 5500;
      const budgetUsd =
        Number.isFinite(parsedBudget) && parsedBudget >= 0 && parsedBudget <= 200000
          ? parsedBudget
          : 5500;

      const { score, temperature, score_breakdown } = computeSimpleScore(gpa, gpaScale, budgetUsd);
      const leadId = await nextSequentialId('leads');
      const counselingRaw = (mapped.counseling_mode || '').toLowerCase();
      const counselingMode: CounselingMode = counselingRaw.includes('khulna')
        ? 'Khulna Office Visit'
        : 'Online WhatsApp Consultation';

      const resolvedStage: LeadStage = incomingStage || (incomingStatus === 'Fly' ? 'Fly to MY' : 'New Application');
      const resolvedStatus: LeadStatus = incomingStatus || (resolvedStage === 'Fly to MY' ? 'Fly' : 'Ongoing process');

      const newLead: LeadRecord = {
        id: leadId,
        tenant_id: '4u-education-bd',
        ownerUid: params.actorUid,
        owner_email: params.actorEmail,
        full_name: rawName || 'Unnamed Student',
        whatsapp: e164Phone.slice(0, 25),
        ...(mapped.alt_phone ? { alt_phone: normalizePhoneE164(mapped.alt_phone).slice(0, 25) } : {}),
        ...(emailClean ? { email: emailClean } : {}),
        nationality: sanitizeText(mapped.nationality || 'Bangladeshi', 80),
        ...(rawPassport.length >= 3
          ? { passport_masked: maskPassport(rawPassport) }
          : mapped.passport_masked
            ? { passport_masked: sanitizeText(mapped.passport_masked, 20) }
            : {}),
        city: sanitizeText(mapped.city || mapped.location || 'Khulna', 80),
        ...(mapped.location ? { location: sanitizeText(mapped.location, 120) } : {}),
        ...(mapped.district ? { district: sanitizeText(mapped.district, 80) } : {}),
        ...(mapped.address ? { address: sanitizeText(mapped.address, 300) } : {}),
        target_country: resolvedCountry || 'Malaysia',
        ...(mapped.preferred_country
          ? { preferred_country: sanitizeText(mapped.preferred_country, 60) }
          : {}),
        degree_level: incomingDegree || 'Bachelor',
        ...(mapped.interested_level
          ? { interested_level: sanitizeText(mapped.interested_level, 80) }
          : {}),
        ...(mapped.last_education
          ? {
              last_education: sanitizeText(mapped.last_education, 120),
              highest_qualification: sanitizeText(mapped.last_education, 100),
            }
          : mapped.highest_qualification
            ? { highest_qualification: sanitizeText(mapped.highest_qualification, 100) }
            : {}),
        ...(mapped.university ? { university: sanitizeText(mapped.university, 140) } : {}),
        ...(mapped.programme ? { programme: sanitizeText(mapped.programme, 160) } : {}),
        ...(incomingIntake ? { intake: incomingIntake } : {}),
        ...(mapped.emgs_status ? { emgs_status: sanitizeText(mapped.emgs_status, 80) } : {}),
        ...(emgsPercent !== undefined ? { emgs_percent: emgsPercent } : {}),
        ...(feesPaidRm !== undefined ? { fees_paid_rm: feesPaidRm } : {}),
        ...(mapped.arrival_status
          ? { arrival_status: sanitizeText(mapped.arrival_status, 40) }
          : resolvedStatus === 'Fly'
            ? { arrival_status: 'Arrived' }
            : {}),
        ...(mapped.arrival_datetime
          ? { arrival_datetime: sanitizeText(mapped.arrival_datetime, 40) }
          : {}),
        gpa,
        gpa_scale: gpaScale,
        english_status: sanitizeText(mapped.english_status || 'IELTS Equivalent', 60),
        budget_usd: budgetUsd,
        target_intake: incomingIntake || 'September 2026',
        ...(mapped.intake_months ? { intake_months: sanitizeText(mapped.intake_months, 60) } : {}),
        ...(mapped.intake_year ? { intake_year: sanitizeText(mapped.intake_year, 10) } : {}),
        ...(mapped.study_gap ? { study_gap: sanitizeText(mapped.study_gap, 60) } : {}),
        preferred_field: sanitizeText(mapped.programme || mapped.preferred_field || 'General Studies', 80),
        counseling_mode: counselingMode,
        preferred_language: 'en',
        source: incomingSource,
        lead_source: incomingSource,
        utm_source: sanitizeText(mapped.utm_source || params.source, 80),
        utm_campaign: sanitizeText(mapped.utm_campaign || '', 120),
        score,
        score_breakdown,
        temperature,
        lead_stage: resolvedStage,
        lead_status: resolvedStatus,
        ...(mapped.lost_reason ? { lost_reason: sanitizeText(mapped.lost_reason, 250) } : {}),
        ...(incomingFollowUp
          ? { follow_up_date: incomingFollowUp, nextFollowUpAt: incomingFollowUp }
          : {}),
        ...(incomingRemarks ? { remarks: incomingRemarks, notes: incomingRemarks } : {}),
        ...(Object.keys(extra).length > 0 ? { extra } : {}),
        ...(hasAnyContact ? {} : { needs_contact_info: true }),
        recommended_universities: mapped.university ? [sanitizeText(mapped.university, 140)] : [],
        assignedTo: matchedCounselor?.uid || 'unassigned',
        assignedToName: matchedCounselor?.displayName || counselorNameRaw || 'Unassigned',
        ...(counselorNameRaw ? { counselor: counselorNameRaw } : {}),
        created_by: params.actorUid,
        created_at: sanitizeText(mapped.created_at || now, 40) || now,
        updated_at: now,
      };

      await db.collection('leads').doc(leadId).set(newLead);

      if (rawPassport.length >= 3) {
        await db.collection('leads').doc(leadId).collection('private').doc('pii').set({
          leadId,
          passport_no: rawPassport,
          ...(passportKey ? { passport_lookup_key: passportKey } : {}),
          updatedAt: now,
          updatedBy: params.actorUid,
        });
        if (passportKey) dedupeIndex.byPassport.set(passportKey, leadId);
      }

      leadsById.set(leadId, newLead as unknown as Record<string, unknown>);
      if (phoneKey) dedupeIndex.byPhone.set(phoneKey, leadId);
      if (emailClean) dedupeIndex.byEmail.set(emailClean, leadId);
      created += 1;
    } catch (err) {
      pushError(`${rowLabel}: ${err instanceof Error ? err.message : 'Unexpected row error'}`);
    }
  }

  if (params.items.length > params.maxRows) {
    pushError(
      `Processed first ${params.maxRows} of ${params.items.length} rows (safety batch cap).`
    );
  }

  const report: SheetsSyncReport = {
    source: params.source,
    label: sanitizeText(params.label, 120),
    ...(params.spreadsheetId ? { spreadsheetId: params.spreadsheetId } : {}),
    ...(params.tabsRead ? { tabsRead: params.tabsRead } : {}),
    totalRows: cappedItems.length,
    created,
    updated,
    flownLocked,
    skipped,
    errorCount,
    errors,
    unmappedHeaders: Array.from(unmappedHeaderSet).slice(0, 40),
    syncedAt: now,
    byEmail: params.actorEmail,
  };

  await Promise.all([
    db.collection('system_meta').doc('sheets_sync').set(
      {
        ...report,
        lastSyncedAt: now,
        updatedAt: now,
      },
      { merge: true }
    ),
    writeAuditLog({
      action: params.source === 'google_sheets' ? 'SHEETS_SYNC' : 'IMPORT_CSV',
      byUid: params.actorUid,
      byEmail: params.actorEmail,
      targetId: params.spreadsheetId || 'leads',
      summary: `${params.label}: created=${created}, updated=${updated}, flownLocked=${flownLocked}, skipped=${skipped}, errors=${errorCount}`,
    }),
  ]);

  return report;
}

const jsonImportSchema = z.object({
  csvText: z.string().min(1).max(MAX_CSV_BYTES).optional(),
  rows: z.array(z.record(z.string(), z.string())).min(1).max(MAX_CSV_IMPORT_ROWS).optional(),
  label: z.string().trim().max(120).optional(),
});

const sheetSyncSchema = z.object({
  spreadsheetId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{15,120}$/, 'Invalid Google Spreadsheet ID format.')
    .optional(),
});

async function handleGetSheetsStatus(_req: AuthedRequest, res: express.Response) {
  try {
    const sheetId = resolveSpreadsheetId();
    let lastReport: SheetsSyncReport | null = null;
    try {
      const snap = await getAdminDb().collection('system_meta').doc('sheets_sync').get();
      if (snap.exists) {
        lastReport = snap.data() as SheetsSyncReport;
      }
    } catch {
      // Firestore unavailable in preview — return config status gracefully
    }
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({
      ok: true,
      configured: Boolean(sheetId),
      spreadsheetIdPreview: sheetId ? `${sheetId.slice(0, 6)}...${sheetId.slice(-4)}` : '',
      tabs: [STUDENTS_PIPELINE_RANGE, LEADS_MASTER_RANGE],
      range: `${STUDENTS_PIPELINE_RANGE}, ${LEADS_MASTER_RANGE}`,
      lastReport,
    });
  } catch (err) {
    console.error('GET /api/sheets/status error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load Sheets sync status.' });
  }
}

router.get('/sheets/status', requireAuth, requireRole('owner'), handleGetSheetsStatus);
router.get('/admin/sheets/status', requireAuth, requireRole('owner'), handleGetSheetsStatus);

async function handleSheetsSync(req: AuthedRequest, res: express.Response) {
  try {
    const parsed = sheetSyncSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: parsed.error.issues[0]?.message || 'Invalid Google Sheets sync parameters.',
      });
    }

    const spreadsheetId = resolveSpreadsheetId(parsed.data.spreadsheetId);
    if (!spreadsheetId || !/^[a-zA-Z0-9_-]{15,120}$/.test(spreadsheetId)) {
      return res.status(503).json({
        ok: false,
        error: 'Invalid MASTER_CRM_SHEET_ID configuration on the server.',
      });
    }

    const auth = new GoogleAuth({
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });
    const client = await auth.getClient();
    const tokenRes = await client.getAccessToken();
    const accessToken = typeof tokenRes === 'string' ? tokenRes : tokenRes?.token;
    if (!accessToken) {
      return res.status(503).json({
        ok: false,
        error:
          'Unable to obtain Google Sheets access token. Ensure Google Sheets API is enabled and share 4U_Master_CRM_2026 (Viewer) with the Cloud Run service account.',
      });
    }

    const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
      spreadsheetId
    )}/values:batchGet?ranges=${encodeURIComponent(
      STUDENTS_PIPELINE_RANGE
    )}&ranges=${encodeURIComponent(LEADS_MASTER_RANGE)}&majorDimension=ROWS`;

    const apiResp = await fetch(batchUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    });

    if (!apiResp.ok) {
      const errBody = (await apiResp.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      return res.status(apiResp.status === 404 ? 404 : 502).json({
        ok: false,
        error:
          errBody.error?.message ||
          `Google Sheets API returned HTTP ${apiResp.status}. Share 4U_Master_CRM_2026 (Viewer) with the backend service account email.`,
      });
    }

    const json = (await apiResp.json()) as {
      valueRanges?: Array<{ range?: string; values?: string[][] }>;
    };
    const valueRanges = Array.isArray(json.valueRanges) ? json.valueRanges : [];
    const items: IncomingBatchRow[] = [];
    const tabsRead: string[] = [];

    for (const vr of valueRanges) {
      const rawRange = String(vr.range || 'Sheet');
      const tabName = rawRange.split('!')[0].replace(/^'|'$/g, '');
      tabsRead.push(tabName);
      const values = Array.isArray(vr.values) ? vr.values : [];
      if (values.length < 2) continue;

      const headers = values[0].map((h) => String(h || '').trim().slice(0, 80));
      for (let i = 1; i < values.length; i += 1) {
        const vals = values[i];
        const obj: Record<string, string> = {};
        headers.forEach((h, idx) => {
          if (h) obj[h] = String(vals[idx] ?? '').trim();
        });
        items.push({ tabName, rowNum: i + 1, data: obj });
      }
    }

    if (items.length === 0) {
      return res.status(400).json({
        ok: false,
        error:
          'No data rows found in Students_Pipeline or Leads_Master. Verify Row 1 headers and tab names.',
      });
    }

    const report = await upsertLeadBatch({
      items,
      source: 'google_sheets',
      label: `4U_Master_CRM_2026 (${tabsRead.join(' + ')})`,
      spreadsheetId,
      tabsRead,
      actorUid: req.user!.uid,
      actorEmail: req.user!.email,
      maxRows: MAX_SHEET_SYNC_ROWS,
    });

    return res.status(200).json({ ok: true, report });
  } catch (err) {
    console.error('POST /api/sheets/sync error:', err);
    return res.status(500).json({
      ok: false,
      error:
        err instanceof Error
          ? err.message
          : 'Google Sheets sync failed. Verify Sheets API access and sharing permissions.',
    });
  }
}

router.post('/sheets/sync', requireAuth, requireRole('owner'), handleSheetsSync);
router.post('/admin/sheets/sync', requireAuth, requireRole('owner'), handleSheetsSync);

/**
 * POST /api/admin/leads/import (Owner only)
 * Server-side CSV import via multipart file upload or JSON { csvText | rows }.
 */
router.post(
  '/admin/leads/import',
  requireAuth,
  requireRole('owner'),
  (req: express.Request, res: express.Response, next: express.NextFunction) => {
    csvUpload.single('file')(req, res, (err: unknown) => {
      if (!err) return next();
      if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({
          ok: false,
          error: 'CSV file is too large. Maximum allowed size is 2 MB.',
        });
      }
      return res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Invalid file upload.',
      });
    });
  },
  async (req: AuthedRequest, res) => {
    try {
      let rows: Array<Record<string, string>> = [];
      let label = 'CSV Upload';

      if (req.file?.buffer) {
        const text = req.file.buffer.toString('utf8');
        rows = parseCsvRecords(text).rows;
        label = sanitizeText(req.file.originalname || 'uploaded.csv', 120);
      } else {
        const parsed = jsonImportSchema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({
            ok: false,
            error: parsed.error.issues[0]?.message || 'Invalid CSV import payload.',
          });
        }
        if (parsed.data.csvText) {
          rows = parseCsvRecords(parsed.data.csvText).rows;
        } else if (parsed.data.rows) {
          rows = parsed.data.rows;
        }
        if (parsed.data.label) label = parsed.data.label;
      }

      if (rows.length === 0) {
        return res.status(400).json({
          ok: false,
          error: 'No importable rows found. Ensure Row 1 has column headers and at least 1 data row.',
        });
      }

      const items: IncomingBatchRow[] = rows.map((data, idx) => ({
        tabName: 'CSV',
        rowNum: idx + 2,
        data,
      }));

      const report = await upsertLeadBatch({
        items,
        source: 'csv',
        label,
        actorUid: req.user!.uid,
        actorEmail: req.user!.email,
        maxRows: MAX_CSV_IMPORT_ROWS,
      });

      return res.status(200).json({ ok: true, report });
    } catch (err) {
      console.error('POST /api/admin/leads/import error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to import CSV leads.' });
    }
  }
);

/**
 * GET /api/admin/leads/export (Owner only)
 * Optional query: ?status=Fly to export flown students only.
 * Server-side CSV export with formula-injection protection and masked passports only.
 */
router.get(
  '/admin/leads/export',
  requireAuth,
  requireRole('owner'),
  async (req: AuthedRequest, res) => {
    try {
      const db = getAdminDb();
      const statusQuery = typeof req.query.status === 'string' ? req.query.status.trim() : '';
      const snap = await db.collection('leads').orderBy('created_at', 'desc').limit(3000).get();
      let leads = snap.docs.map((d) => d.data() as LeadRecord);
      if (statusQuery === 'Fly') {
        leads = leads.filter((l) => l.lead_status === 'Fly' || l.lead_stage === 'Fly to MY');
      }

      const headers = [
        'lead_id',
        'student_name',
        'phone',
        'email',
        'passport_masked',
        'country',
        'university',
        'programme',
        'intake',
        'lead_stage',
        'lead_status',
        'emgs_status',
        'emgs_percent',
        'fees_paid_rm',
        'arrival_status',
        'arrival_datetime',
        'last_education',
        'interested_level',
        'location',
        'counselor',
        'lead_source',
        'follow_up_date',
        'remarks',
        'needs_contact_info',
        'created_at',
        'updated_at',
      ];

      const csvLines = [
        headers.map(sanitizeCsvCell).join(','),
        ...leads.map((l) =>
          [
            l.id,
            l.full_name,
            l.whatsapp,
            l.email || '',
            l.passport_masked || '',
            l.target_country || l.preferred_country || 'Malaysia',
            l.university || '',
            l.programme || l.preferred_field || '',
            l.intake || l.target_intake || '',
            l.lead_stage,
            l.lead_status,
            l.emgs_status || '',
            l.emgs_percent ?? '',
            l.fees_paid_rm ?? '',
            l.arrival_status || '',
            l.arrival_datetime || '',
            l.last_education || l.highest_qualification || '',
            l.interested_level || l.degree_level || '',
            l.location || l.city || '',
            l.counselor || l.assignedToName || 'Unassigned',
            l.lead_source || l.source || '',
            l.follow_up_date || l.nextFollowUpAt || '',
            l.remarks || l.notes || '',
            l.needs_contact_info ? 'true' : 'false',
            l.created_at,
            l.updated_at,
          ]
            .map(sanitizeCsvCell)
            .join(',')
        ),
      ];

      await writeAuditLog({
        action: 'EXPORT_CSV',
        byUid: req.user!.uid,
        byEmail: req.user!.email,
        targetId: statusQuery === 'Fly' ? 'flown_leads' : 'leads',
        summary: `Exported ${leads.length} ${statusQuery === 'Fly' ? 'flown ' : ''}leads to formula-safe CSV (passports masked).`,
      });

      const dateTag = new Date().toISOString().slice(0, 10);
      const filename =
        statusQuery === 'Fly'
          ? `4u-flown-students-${dateTag}.csv`
          : `4u-education-crm-leads-${dateTag}.csv`;
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.status(200).send(`\uFEFF${csvLines.join('\r\n')}`);
    } catch (err) {
      console.error('GET /api/admin/leads/export error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to export CSV leads.' });
    }
  }
);

export default router;
