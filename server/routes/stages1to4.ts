import express from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getAdminAuth, getAdminDb, isEmulatorMode } from '../firebaseAdmin.ts';
import {
  isApprovedAgent,
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { nextSequentialId } from '../lib/counters.ts';
import { writeAuditLog } from '../lib/audit.ts';
import {
  MAX_KYC_BYTES,
  downloadPrivateKycFile,
  maskIdentifier,
  uploadPrivateKycFile,
  type KycDocType,
} from '../lib/kycStorage.ts';

const router = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_KYC_BYTES,
    files: 2,
  },
});

const LEAD_STAGES = [
  'New Application',
  'File Submitted',
  'LOE Released / Offer Letter',
  'Visa Submission',
  'SEV (Single Entry Visa) Submission',
  'Flight Booking',
  'Fly to MY',
] as const;

const LEAD_STATUSES = ['Ongoing process', 'Fly', 'Lost', 'Need Followup'] as const;

const agentRegisterFieldsSchema = z.object({
  fullName: z.string().trim().min(2).max(100),
  agencyName: z.string().trim().min(2).max(120).optional(),
  agentType: z.enum(['company', 'individual']),
  nidNumber: z
    .string()
    .trim()
    .transform((v) => v.replace(/\D/g, ''))
    .refine((v) => v.length >= 10 && v.length <= 17, {
      message: 'NID number must contain 10 to 17 digits.',
    }),
  tradeLicenseNumber: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(25).optional(),
  address: z.string().trim().max(250).optional(),
  consentAccepted: z.enum(['true', '1', 'yes']).or(z.literal(true)),
});

const agentDecisionSchema = z
  .object({
    decision: z.enum(['approved', 'rejected', 'suspended']),
    note: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.decision === 'rejected' && (!data.note || data.note.trim().length < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['note'],
        message: 'A rejection reason (at least 5 characters) is required when rejecting an agent.',
      });
    }
  });

const createLeadSchema = z.object({
  full_name: z.string().trim().min(2).max(100),
  whatsapp: z.string().trim().min(8).max(25),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  city: z.string().trim().max(80).optional(),
  location: z.string().trim().max(120).optional(),
  target_country: z.string().trim().min(2).max(60).default('Malaysia'),
  degree_level: z.enum(['Foundation', 'Diploma', 'Bachelor', 'Master', 'PhD']).default('Bachelor'),
  university: z.string().trim().max(140).optional(),
  programme: z.string().trim().max(160).optional(),
  intake: z.string().trim().max(40).optional(),
  gpa: z.coerce.number().finite().min(0).max(5.0).default(3.5),
  gpa_scale: z.enum(['4.0', '5.0']).default('5.0'),
  english_status: z.string().trim().min(1).max(60).default('IELTS Equivalent'),
  budget_usd: z.coerce.number().finite().min(0).max(200000).default(6000),
  target_intake: z.string().trim().min(1).max(40).default('September 2026'),
  preferred_field: z.string().trim().min(1).max(80).default('General Studies'),
  counseling_mode: z
    .enum(['Khulna Office Visit', 'Online WhatsApp Consultation'])
    .default('Online WhatsApp Consultation'),
  preferred_language: z.enum(['en', 'bn', 'hi', 'ta', 'ms', 'ur', 'ja', 'zh']).default('en'),
  source: z.string().trim().min(1).max(60).default('Website Form'),
  counselor: z.string().trim().max(80).optional(),
  passport_no: z.string().trim().min(3).max(40).optional(),
  notes: z.string().trim().max(2000).optional(),
  remarks: z.string().trim().max(2000).optional(),
});

const patchLeadSchema = z
  .object({
    lead_stage: z.enum(LEAD_STAGES).optional(),
    lead_status: z.enum(LEAD_STATUSES).optional(),
    lost_reason: z.string().trim().max(250).optional(),
    assignedTo: z.string().trim().min(1).max(128).optional(),
    assignedToName: z.string().trim().max(100).optional(),
    counselor: z.string().trim().max(80).optional(),
    nextFollowUpAt: z.string().trim().max(40).optional(),
    follow_up_date: z.string().trim().max(40).optional(),
    notes: z.string().trim().max(2000).optional(),
    remarks: z.string().trim().max(2000).optional(),
    nationality: z.string().trim().max(80).optional(),
    study_gap: z.string().trim().max(60).optional(),
    city: z.string().trim().max(80).optional(),
    location: z.string().trim().max(120).optional(),
    target_country: z.string().trim().min(2).max(60).optional(),
    preferred_country: z.string().trim().max(60).optional(),
    university: z.string().trim().max(140).optional(),
    programme: z.string().trim().max(160).optional(),
    intake: z.string().trim().max(40).optional(),
    emgs_status: z.string().trim().max(80).optional(),
    emgs_percent: z.coerce.number().finite().min(0).max(100).optional(),
    fees_paid_rm: z.coerce.number().finite().min(0).max(1000000).optional(),
    arrival_status: z.string().trim().max(40).optional(),
    arrival_datetime: z.string().trim().max(40).optional(),
    last_education: z.string().trim().max(120).optional(),
    interested_level: z.string().trim().max(80).optional(),
  })
  .strict();

const updateUserRoleSchema = z.object({
  role: z.enum(['owner', 'counselor', 'agent', 'student']),
  active: z.boolean(),
  accountStatus: z.enum(['active', 'pending', 'approved', 'rejected', 'suspended']).optional(),
});

const piiPutSchema = z.object({
  passport_no: z.string().trim().min(3).max(40),
});

const activitySchema = z.object({
  type: z.enum(['call', 'whatsapp', 'note', 'stage_change', 'assignment']),
  text: z.string().trim().min(1).max(2000),
});

function maskPassport(raw: string): string {
  const clean = raw.replace(/\s+/g, '');
  if (clean.length <= 4) return '*'.repeat(clean.length);
  return `${'*'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
}

// =============================================================================
// STAGE 1: Auth Identity & Atomic Student ID Bootstrap
// =============================================================================
router.get('/auth/me', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const db = getAdminDb();
    const user = req.user!;
    const userSnap = await db.collection('users').doc(user.uid).get();
    const profile = userSnap.exists ? userSnap.data() : null;
    return res.json({
      ok: true,
      emulatorMode: isEmulatorMode,
      user: {
        uid: user.uid,
        email: user.email,
        displayName: (profile?.displayName as string | undefined) || user.displayName,
        role: user.role,
        agentStatus: user.agentStatus || (profile?.agentStatus as string | undefined),
        memberCode: profile?.memberCode,
        emailVerified: user.emailVerified,
      },
      profile,
    });
  } catch (err) {
    console.error('/api/auth/me error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load authenticated profile.' });
  }
});

router.post('/auth/bootstrap-student', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    if (user.role !== 'student') {
      return res.json({ ok: true, role: user.role, skipped: true });
    }
    const db = getAdminDb();
    const ref = db.collection('users').doc(user.uid);
    const snap = await ref.get();
    if (snap.exists && snap.data()?.memberCode) {
      return res.json({ ok: true, profile: snap.data() });
    }
    const now = new Date().toISOString();
    const memberCode = (snap.data()?.memberCode as string | undefined) || (await nextSequentialId('students'));
    const profile = {
      uid: user.uid,
      displayName: user.displayName.slice(0, 100),
      email: user.email.slice(0, 150),
      role: 'student',
      active: true,
      memberCode,
      preferredLanguage: 'en',
      createdAt: (snap.data()?.createdAt as string | undefined) || now,
      updatedAt: now,
    };
    await ref.set(profile, { merge: true });
    await getAdminAuth().setCustomUserClaims(user.uid, { role: 'student' });
    return res.status(201).json({ ok: true, profile });
  } catch (err) {
    console.error('/api/auth/bootstrap-student error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to bootstrap student profile.' });
  }
});

// =============================================================================
// STAGE 2: Agent Registration & Private KYC Storage
// =============================================================================
router.post(
  '/agents/register',
  requireAuth,
  upload.fields([
    { name: 'nidFile', maxCount: 1 },
    { name: 'tradeLicenseFile', maxCount: 1 },
  ]),
  async (req: AuthedRequest, res) => {
    try {
      const user = req.user!;
      if (user.role === 'owner' || user.role === 'counselor') {
        return res.status(403).json({ ok: false, error: 'Staff accounts cannot register as partner agents.' });
      }

      const parsed = agentRegisterFieldsSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          error: parsed.error.issues[0]?.message || 'Invalid agent registration fields.',
        });
      }

      const files = (req.files || {}) as Record<string, Express.Multer.File[]>;
      const nidFile = files.nidFile?.[0];
      const tradeLicenseFile = files.tradeLicenseFile?.[0];

      if (!nidFile) {
        return res.status(400).json({ ok: false, error: 'NID document image/PDF is required.' });
      }
      if (parsed.data.agentType === 'company') {
        if (!parsed.data.tradeLicenseNumber || parsed.data.tradeLicenseNumber.length < 3) {
          return res.status(400).json({ ok: false, error: 'Trade license number is required for company agents.' });
        }
        if (!tradeLicenseFile) {
          return res.status(400).json({ ok: false, error: 'Trade license document is required for company agents.' });
        }
      }

      const db = getAdminDb();
      const agentRef = db.collection('agents').doc(user.uid);
      const existingSnap = await agentRef.get();
      if (existingSnap.exists) {
        return res.status(409).json({ ok: false, error: 'An agent application already exists for this account.' });
      }

      const nidUpload = await uploadPrivateKycFile({
        uid: user.uid,
        docType: 'nid',
        buffer: nidFile.buffer,
        originalName: nidFile.originalname,
      });

      const tradeUpload = tradeLicenseFile
        ? await uploadPrivateKycFile({
            uid: user.uid,
            docType: 'tradeLicense',
            buffer: tradeLicenseFile.buffer,
            originalName: tradeLicenseFile.originalname,
          })
        : null;

      const memberCode = await nextSequentialId('agents');
      const now = new Date().toISOString();

      const agentDoc = {
        uid: user.uid,
        memberCode,
        fullName: parsed.data.fullName,
        agencyName: parsed.data.agencyName || parsed.data.fullName,
        email: user.email,
        phone: parsed.data.phone || '',
        address: parsed.data.address || '',
        agentType: parsed.data.agentType,
        status: 'pending',
        nidNumber: parsed.data.nidNumber,
        nidMasked: maskIdentifier(parsed.data.nidNumber),
        tradeLicenseNumber: parsed.data.tradeLicenseNumber || '',
        tradeLicenseMasked: maskIdentifier(parsed.data.tradeLicenseNumber),
        kycFiles: {
          nid: nidUpload,
          ...(tradeUpload ? { tradeLicense: tradeUpload } : {}),
        },
        consentAcceptedAt: now,
        reviewNote: '',
        createdAt: now,
        updatedAt: now,
      };

      await agentRef.set(agentDoc);
      await db.collection('users').doc(user.uid).set(
        {
          uid: user.uid,
          displayName: parsed.data.fullName.slice(0, 100),
          email: user.email,
          role: 'agent',
          active: false,
          agentStatus: 'pending',
          agentType: parsed.data.agentType,
          memberCode,
          preferredLanguage: 'en',
          createdAt: now,
          updatedAt: now,
        },
        { merge: true }
      );
      await getAdminAuth().setCustomUserClaims(user.uid, {
        role: 'agent',
        agentStatus: 'pending',
      });
      await writeAuditLog({
        action: 'AGENT_REGISTER',
        byUid: user.uid,
        byEmail: user.email,
        targetId: user.uid,
        summary: `Partner agent registration submitted (${memberCode}, ${parsed.data.agentType}).`,
      });

      return res.status(201).json({
        ok: true,
        agent: {
          uid: user.uid,
          memberCode,
          status: 'pending',
          agentType: parsed.data.agentType,
          nidMasked: agentDoc.nidMasked,
          tradeLicenseMasked: agentDoc.tradeLicenseMasked,
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Agent registration failed.';
      return res.status(400).json({ ok: false, error: msg });
    }
  }
);

router.get('/agents/me', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const db = getAdminDb();
    const snap = await db.collection('agents').doc(req.user!.uid).get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: 'Agent profile not found.' });
    }
    const d = snap.data()!;
    return res.json({
      ok: true,
      agent: {
        uid: d.uid,
        memberCode: d.memberCode,
        agencyName: d.agencyName,
        agentType: d.agentType,
        status: d.status,
        nidMasked: d.nidMasked,
        tradeLicenseMasked: d.tradeLicenseMasked,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      },
    });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to load agent profile.' });
  }
});

// =============================================================================
// STAGE 3: Owner Agent Approval Endpoints & Immutable Audit Logs
// =============================================================================
router.get('/admin/agents', requireAuth, requireRole('owner'), async (req: AuthedRequest, res) => {
  try {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const db = getAdminDb();
    const snap = await db.collection('agents').orderBy('createdAt', 'desc').get();

    const agents = snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          uid: docSnap.id,
          memberCode: d.memberCode || '',
          fullName: d.fullName || '',
          agencyName: d.agencyName || d.fullName || '',
          email: d.email || '',
          phone: d.phone || '',
          agentType: d.agentType || 'individual',
          status: d.status || 'pending',
          // Masked identifiers ONLY in list view — never dump raw NID/license numbers in bulk endpoints
          nidMasked: d.nidMasked || maskIdentifier(d.nidNumber),
          tradeLicenseMasked: d.tradeLicenseMasked || maskIdentifier(d.tradeLicenseNumber),
          hasNidFile: Boolean(d.kycFiles?.nid?.path),
          hasTradeLicenseFile: Boolean(d.kycFiles?.tradeLicense?.path),
          nidContentType: d.kycFiles?.nid?.contentType || null,
          tradeLicenseContentType: d.kycFiles?.tradeLicense?.contentType || null,
          consentAcceptedAt: d.consentAcceptedAt || null,
          reviewNote: d.reviewNote || '',
          reviewedAt: d.reviewedAt || null,
          createdAt: d.createdAt || '',
          updatedAt: d.updatedAt || '',
        };
      })
      .filter((a) => (!statusFilter || statusFilter === 'all' ? true : a.status === statusFilter));

    return res.json({ ok: true, agents });
  } catch (err) {
    console.error('/api/admin/agents error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load partner agents.' });
  }
});

router.get(
  '/admin/agents/:uid/kyc/:docType/file',
  requireAuth,
  requireRole('owner'),
  async (req: AuthedRequest, res) => {
    try {
      const uid = String(req.params.uid || '').trim();
      const docType = String(req.params.docType || '').trim() as KycDocType;
      if (!uid || (docType !== 'nid' && docType !== 'tradeLicense')) {
        return res.status(400).json({ ok: false, error: 'Invalid agent UID or document type.' });
      }

      const db = getAdminDb();
      const snap = await db.collection('agents').doc(uid).get();
      if (!snap.exists) {
        return res.status(404).json({ ok: false, error: 'Agent record not found.' });
      }
      const storagePath = snap.data()?.kycFiles?.[docType]?.path as string | undefined;
      if (!storagePath) {
        return res.status(404).json({ ok: false, error: 'Requested KYC document is not uploaded.' });
      }

      const { buffer, contentType } = await downloadPrivateKycFile(storagePath);
      await writeAuditLog({
        action: 'KYC_VIEW',
        byUid: req.user!.uid,
        byEmail: req.user!.email,
        targetId: uid,
        summary: `Owner viewed ${docType} document for agent ${snap.data()?.memberCode || uid}.`,
      });

      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      return res.send(buffer);
    } catch (err) {
      console.error('KYC view error:', err);
      return res.status(404).json({ ok: false, error: 'KYC document unavailable.' });
    }
  }
);

router.post(
  '/admin/agents/:uid/kyc/reveal',
  requireAuth,
  requireRole('owner'),
  async (req: AuthedRequest, res) => {
    try {
      const uid = String(req.params.uid || '').trim();
      if (!uid) {
        return res.status(400).json({ ok: false, error: 'Agent UID is required.' });
      }
      const db = getAdminDb();
      const snap = await db.collection('agents').doc(uid).get();
      if (!snap.exists) {
        return res.status(404).json({ ok: false, error: 'Agent record not found.' });
      }
      const d = snap.data()!;
      await writeAuditLog({
        action: 'AGENT_KYC_REVEAL',
        byUid: req.user!.uid,
        byEmail: req.user!.email,
        targetId: uid,
        summary: `Owner revealed raw NID/trade license numbers for agent ${d.memberCode || uid}.`,
      });
      res.setHeader('Cache-Control', 'private, no-store');
      return res.json({
        ok: true,
        uid,
        nidNumber: String(d.nidNumber || ''),
        tradeLicenseNumber: String(d.tradeLicenseNumber || ''),
      });
    } catch (err) {
      console.error('/api/admin/agents/:uid/kyc/reveal error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to reveal agent KYC identifiers.' });
    }
  }
);

router.post(
  '/admin/agents/:uid/decision',
  requireAuth,
  requireRole('owner'),
  async (req: AuthedRequest, res) => {
    try {
      const uid = String(req.params.uid || '').trim();
      if (!uid) {
        return res.status(400).json({ ok: false, error: 'Agent UID is required.' });
      }
      const parsed = agentDecisionSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          error: parsed.error.issues[0]?.message || 'Invalid decision payload.',
        });
      }

      const db = getAdminDb();
      const agentRef = db.collection('agents').doc(uid);
      const snap = await agentRef.get();
      if (!snap.exists) {
        return res.status(404).json({ ok: false, error: 'Agent record not found.' });
      }

      const { decision, note } = parsed.data;
      const now = new Date().toISOString();
      const isApproved = decision === 'approved';

      await agentRef.update({
        status: decision,
        reviewNote: note || '',
        reviewedBy: req.user!.uid,
        reviewedAt: now,
        updatedAt: now,
      });

      await db.collection('users').doc(uid).set(
        {
          role: 'agent',
          active: isApproved,
          agentStatus: decision,
          updatedAt: now,
        },
        { merge: true }
      );

      await getAdminAuth().setCustomUserClaims(uid, {
        role: 'agent',
        agentStatus: decision,
      });

      if (!isApproved) {
        // Immediately revoke active refresh tokens when rejecting or suspending an agent
        await getAdminAuth().revokeRefreshTokens(uid);
      }

      await writeAuditLog({
        action: 'AGENT_DECISION',
        byUid: req.user!.uid,
        byEmail: req.user!.email,
        targetId: uid,
        summary: `Agent ${snap.data()?.memberCode || uid} marked ${decision}${note ? `: ${note}` : ''}`,
      });

      return res.json({ ok: true, uid, status: decision, reviewedAt: now });
    } catch (err) {
      console.error('/api/admin/agents/:uid/decision error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to update agent decision.' });
    }
  }
);

router.get('/admin/audit-logs', requireAuth, requireRole('owner'), async (_req: AuthedRequest, res) => {
  try {
    const db = getAdminDb();
    const snap = await db.collection('auditLogs').orderBy('createdAt', 'desc').limit(150).get();
    return res.json({
      ok: true,
      logs: snap.docs.map((d) => d.data()),
    });
  } catch (err) {
    console.error('/api/admin/audit-logs error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load audit logs.' });
  }
});

router.get('/team/counselors', requireAuth, requireRole('owner', 'counselor'), async (_req: AuthedRequest, res) => {
  try {
    const db = getAdminDb();
    const snap = await db.collection('users').limit(200).get();
    const counselors = snap.docs
      .map((d) => d.data() as Record<string, unknown>)
      .filter(
        (u) =>
          (u.role === 'counselor' || u.role === 'owner') &&
          u.active !== false &&
          u.accountStatus !== 'suspended'
      )
      .map((u) => ({
        uid: String(u.uid || ''),
        displayName: String(u.displayName || u.email || 'Counselor'),
        email: String(u.email || ''),
        role: String(u.role || 'counselor'),
      }));
    return res.json({ ok: true, counselors });
  } catch (err) {
    console.error('GET /api/team/counselors error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load team directory.' });
  }
});

router.get('/admin/users', requireAuth, requireRole('owner'), async (_req: AuthedRequest, res) => {
  try {
    const db = getAdminDb();
    const snap = await db.collection('users').limit(250).get();
    const users = snap.docs
      .map((d) => d.data() as Record<string, unknown>)
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return res.json({ ok: true, users });
  } catch (err) {
    console.error('GET /api/admin/users error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load team users.' });
  }
});

router.patch('/admin/users/:uid', requireAuth, requireRole('owner'), async (req: AuthedRequest, res) => {
  try {
    const targetUid = String(req.params.uid || '').trim();
    const parsed = updateUserRoleSchema.safeParse(req.body || {});
    if (!targetUid || !parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error?.issues[0]?.message || 'Invalid user update payload.' });
    }
    const db = getAdminDb();
    const auth = getAdminAuth();
    const now = new Date().toISOString();
    const effectiveStatus =
      parsed.data.accountStatus || (parsed.data.active ? 'active' : 'suspended');
    const isActive = parsed.data.active && effectiveStatus !== 'suspended';

    const userRef = db.collection('users').doc(targetUid);
    const snap = await userRef.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: 'User profile not found.' });
    }

    await userRef.update({
      role: parsed.data.role,
      active: isActive,
      accountStatus: effectiveStatus,
      updatedAt: now,
    });

    const userRecord = await auth.getUser(targetUid).catch(() => null);
    if (userRecord) {
      await auth.setCustomUserClaims(targetUid, {
        ...(userRecord.customClaims || {}),
        role: isActive ? parsed.data.role : 'student',
        accountStatus: effectiveStatus,
      });
      if (!isActive) {
        await auth.revokeRefreshTokens(targetUid);
      }
    }

    await writeAuditLog({
      action: 'UPDATE_USER_ROLE',
      byUid: req.user!.uid,
      byEmail: req.user!.email,
      targetId: targetUid,
      summary: `Set role=${parsed.data.role}, active=${String(isActive)}, status=${effectiveStatus}.`,
    });

    return res.json({
      ok: true,
      uid: targetUid,
      role: parsed.data.role,
      active: isActive,
      accountStatus: effectiveStatus,
    });
  } catch (err) {
    console.error('PATCH /api/admin/users/:uid error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to update team member.' });
  }
});

// =============================================================================
// STAGE 4: Role-Scoped Leads API & Passport PII Isolation
// =============================================================================
router.get('/leads', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    if (user.role === 'agent' && !isApprovedAgent(user)) {
      return res.status(403).json({ ok: false, error: 'Agent account is not approved for lead access.' });
    }

    const db = getAdminDb();
    const snap = await db.collection('leads').orderBy('updated_at', 'desc').limit(2500).get();
    const allLeads = snap.docs.map((d) => d.data());

    const visible = allLeads.filter((lead) => {
      if (user.role === 'owner') return true;
      if (user.role === 'counselor') {
        return lead.assignedTo === user.uid || lead.assignedTo === 'unassigned' || !lead.assignedTo;
      }
      if (isApprovedAgent(user)) {
        return lead.ownerUid === user.uid || lead.agent_uid === user.uid;
      }
      return lead.ownerUid === user.uid;
    });

    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ ok: true, leads: visible });
  } catch (err) {
    console.error('GET /api/leads error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load leads.' });
  }
});

router.post('/leads', requireAuth, async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    if (user.role === 'agent' && !isApprovedAgent(user)) {
      return res.status(403).json({ ok: false, error: 'Only approved agents can submit leads.' });
    }

    const parsed = createLeadSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: parsed.error.issues[0]?.message || 'Invalid lead fields.' });
    }

    const db = getAdminDb();
    const leadId = await nextSequentialId('leads');
    const now = new Date().toISOString();
    const { passport_no, ...rest } = parsed.data;
    const passportKey = passport_no ? passport_no.toUpperCase().replace(/[^A-Z0-9]/g, '') : '';

    const leadDoc = {
      ...rest,
      id: leadId,
      tenant_id: '4u-education-bd',
      ownerUid: user.uid,
      owner_email: user.email,
      ...(isApprovedAgent(user) ? { agent_uid: user.uid } : {}),
      ...(passport_no ? { passport_masked: maskPassport(passport_no) } : {}),
      score: 75,
      score_breakdown: { academicFit: 25, financialReadiness: 20, intakeUrgency: 15, engagementVelocity: 15, total: 75 },
      temperature: 'Warm',
      lead_stage: 'New Application',
      lead_status: 'Ongoing process',
      recommended_universities: rest.university ? [rest.university] : [],
      assignedTo: user.role === 'counselor' ? user.uid : 'unassigned',
      assignedToName: user.role === 'counselor' ? user.displayName : rest.counselor || 'Unassigned',
      utm_source: 'api',
      utm_campaign: 'crm',
      created_by: user.uid,
      created_at: now,
      updated_at: now,
    };

    await db.collection('leads').doc(leadId).set(leadDoc);
    if (passport_no) {
      await db.collection('leads').doc(leadId).collection('private').doc('pii').set({
        leadId,
        passport_no,
        ...(passportKey.length >= 4 ? { passport_lookup_key: passportKey } : {}),
        updatedAt: now,
        updatedBy: user.uid,
      });
    }
    await writeAuditLog({
      action: 'LEAD_CREATE',
      byUid: user.uid,
      byEmail: user.email,
      targetId: leadId,
      summary: `Created lead ${leadId} (${rest.target_country}, ${rest.degree_level}).`,
    });

    return res.status(201).json({ ok: true, lead: leadDoc });
  } catch (err) {
    console.error('POST /api/leads error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to create lead.' });
  }
});

router.post('/leads/:leadId/claim', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const leadId = String(req.params.leadId || '').trim();
    if (!leadId) {
      return res.status(400).json({ ok: false, error: 'Invalid lead ID.' });
    }
    const db = getAdminDb();
    const ref = db.collection('leads').doc(leadId);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: 'Lead not found.' });
    }
    const existing = snap.data()!;
    if (
      user.role === 'counselor' &&
      existing.assignedTo &&
      existing.assignedTo !== 'unassigned' &&
      existing.assignedTo !== user.uid
    ) {
      return res.status(403).json({ ok: false, error: 'Lead is already assigned to another counselor.' });
    }

    const now = new Date().toISOString();
    await ref.update({
      assignedTo: user.uid,
      assignedToName: user.displayName,
      counselor: user.displayName,
      updated_at: now,
    });

    const actId = `ACT-${Date.now()}`;
    await ref.collection('activities').doc(actId).set({
      id: actId,
      leadId,
      type: 'assignment',
      text: `Claimed by ${user.displayName}.`,
      byUid: user.uid,
      byName: user.displayName,
      createdAt: now,
    });

    await writeAuditLog({
      action: 'LEAD_CLAIM',
      byUid: user.uid,
      byEmail: user.email,
      targetId: leadId,
      summary: `${user.displayName} claimed lead ${leadId}.`,
    });

    return res.json({
      ok: true,
      id: leadId,
      assignedTo: user.uid,
      assignedToName: user.displayName,
      counselor: user.displayName,
      updated_at: now,
    });
  } catch (err) {
    console.error('POST /api/leads/:leadId/claim error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to claim lead.' });
  }
});

router.patch('/leads/:leadId', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const leadId = String(req.params.leadId || '').trim();
    const parsed = patchLeadSchema.safeParse(req.body || {});
    if (!leadId || !parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid lead update payload.' });
    }

    const db = getAdminDb();
    const ref = db.collection('leads').doc(leadId);
    const snap = await ref.get();
    if (!snap.exists) {
      return res.status(404).json({ ok: false, error: 'Lead not found.' });
    }
    const existing = snap.data()!;
    if (user.role === 'counselor') {
      if (existing.lead_status === 'Fly') {
        return res.status(403).json({ ok: false, error: 'Flown leads can only be modified by the Owner.' });
      }
      if (existing.assignedTo && existing.assignedTo !== user.uid && existing.assignedTo !== 'unassigned') {
        return res.status(403).json({ ok: false, error: 'Lead is assigned to another counselor.' });
      }
    }

    const updateData: Record<string, unknown> = { ...parsed.data };
    if (parsed.data.lead_stage === 'Fly to MY' && !parsed.data.lead_status) {
      updateData.lead_status = 'Fly';
    }
    if (parsed.data.follow_up_date && !parsed.data.nextFollowUpAt) {
      updateData.nextFollowUpAt = parsed.data.follow_up_date;
    }
    if (parsed.data.remarks !== undefined && parsed.data.notes === undefined) {
      updateData.notes = parsed.data.remarks;
    }
    if (parsed.data.assignedToName && !parsed.data.counselor) {
      updateData.counselor = parsed.data.assignedToName;
    }

    const now = new Date().toISOString();
    updateData.updated_at = now;
    await ref.update(updateData);

    return res.json({ ok: true, id: leadId, updated_at: now, updates: updateData });
  } catch (err) {
    console.error('PATCH /api/leads error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to update lead.' });
  }
});

router.delete('/leads/:leadId', requireAuth, requireRole('owner'), async (req: AuthedRequest, res) => {
  try {
    const leadId = String(req.params.leadId || '').trim();
    const db = getAdminDb();
    await db.collection('leads').doc(leadId).delete();
    await writeAuditLog({
      action: 'LEAD_DELETE',
      byUid: req.user!.uid,
      byEmail: req.user!.email,
      targetId: leadId,
      summary: `Owner deleted lead ${leadId}.`,
    });
    return res.json({ ok: true, id: leadId });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to delete lead.' });
  }
});

router.get('/leads/:leadId/pii', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const leadId = String(req.params.leadId || '').trim();
    const db = getAdminDb();
    const leadSnap = await db.collection('leads').doc(leadId).get();
    if (!leadSnap.exists) {
      return res.status(404).json({ ok: false, error: 'Lead not found.' });
    }
    if (user.role === 'counselor' && leadSnap.data()?.assignedTo !== user.uid) {
      return res.status(403).json({ ok: false, error: 'Only the Owner or assigned counselor can reveal passport PII.' });
    }
    const piiSnap = await db.collection('leads').doc(leadId).collection('private').doc('pii').get();
    if (!piiSnap.exists) {
      return res.status(404).json({ ok: false, error: 'No passport record stored for this lead.' });
    }
    await writeAuditLog({
      action: 'PASSPORT_REVEAL',
      byUid: user.uid,
      byEmail: user.email,
      targetId: leadId,
      summary: `Revealed passport PII for lead ${leadId}.`,
    });
    return res.json({ ok: true, pii: piiSnap.data() });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to read passport PII.' });
  }
});

router.put('/leads/:leadId/pii', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const leadId = String(req.params.leadId || '').trim();
    const parsed = piiPutSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Valid passport number is required.' });
    }
    const db = getAdminDb();
    const leadRef = db.collection('leads').doc(leadId);
    const leadSnap = await leadRef.get();
    if (!leadSnap.exists) {
      return res.status(404).json({ ok: false, error: 'Lead not found.' });
    }
    if (user.role === 'counselor' && leadSnap.data()?.assignedTo !== user.uid) {
      return res.status(403).json({ ok: false, error: 'Only the Owner or assigned counselor can update passport PII.' });
    }
    const now = new Date().toISOString();
    const passportKey = parsed.data.passport_no.toUpperCase().replace(/[^A-Z0-9]/g, '');
    await leadRef.collection('private').doc('pii').set({
      leadId,
      passport_no: parsed.data.passport_no,
      ...(passportKey.length >= 4 ? { passport_lookup_key: passportKey } : {}),
      updatedAt: now,
      updatedBy: user.uid,
    });
    await leadRef.update({
      passport_masked: maskPassport(parsed.data.passport_no),
      updated_at: now,
    });
    await writeAuditLog({
      action: 'PASSPORT_UPDATE',
      byUid: user.uid,
      byEmail: user.email,
      targetId: leadId,
      summary: `Updated private passport PII record for lead ${leadId}.`,
    });
    return res.json({ ok: true, passport_masked: maskPassport(parsed.data.passport_no) });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to update passport PII.' });
  }
});

router.get('/leads/:leadId/activities', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const leadId = String(req.params.leadId || '').trim();
    const db = getAdminDb();
    const snap = await db
      .collection('leads')
      .doc(leadId)
      .collection('activities')
      .orderBy('createdAt', 'desc')
      .get();
    return res.json({ ok: true, activities: snap.docs.map((d) => d.data()) });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to load activities.' });
  }
});

router.post('/leads/:leadId/activities', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const leadId = String(req.params.leadId || '').trim();
    const parsed = activitySchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid activity payload.' });
    }
    const db = getAdminDb();
    const id = `ACT-${Date.now()}`;
    const activity = {
      id,
      leadId,
      type: parsed.data.type,
      text: parsed.data.text,
      byUid: user.uid,
      byName: user.displayName,
      createdAt: new Date().toISOString(),
    };
    await db.collection('leads').doc(leadId).collection('activities').doc(id).set(activity);
    return res.status(201).json({ ok: true, activity });
  } catch {
    return res.status(500).json({ ok: false, error: 'Failed to record activity.' });
  }
});

export default router;
