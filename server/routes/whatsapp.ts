import crypto from 'crypto';
import express from 'express';
import { z } from 'zod';
import { getAdminDb } from '../firebaseAdmin.ts';
import {
  requireAuth,
  requireRole,
  type AuthedRequest,
} from '../middleware/auth.ts';
import { writeAuditLog } from '../lib/audit.ts';
import type { WhatsAppMessage } from '../../src/types/admissions.ts';

const router = express.Router();

const SAFE_DOC_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function normalizePhoneDigits(raw: string): string {
  return String(raw || '').replace(/\D/g, '').slice(0, 20);
}

function normalizePhoneE164(raw: string): string {
  const trimmed = String(raw || '').trim();
  const digits = normalizePhoneDigits(trimmed);
  if (!digits) return '';
  if (trimmed.startsWith('+')) return `+${digits}`;
  if (digits.startsWith('01') && digits.length === 11) return `+88${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `+880${digits}`;
  return `+${digits}`;
}

function isSafeDocId(id: string): boolean {
  return SAFE_DOC_ID_RE.test(id);
}

function makeInboundMessageId(providerMsgId: string, fallbackSeed: string): string {
  const digest = crypto
    .createHash('sha256')
    .update(providerMsgId || fallbackSeed)
    .digest('hex')
    .slice(0, 24)
    .toUpperCase();
  return `WA-IN-${digest}`;
}

function makeOutboundMessageId(): string {
  return `WA-OUT-${Date.now()}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function makeActivityId(): string {
  return `ACT-${Date.now()}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

const LOCK_TTL_MS = 45_000;

const sendWhatsAppSchema = z.object({
  leadId: z
    .string()
    .trim()
    .min(1)
    .max(128)
    .refine((v) => isSafeDocId(v), { message: 'Invalid lead ID format.' }),
  phone: z.string().trim().min(8).max(25),
  body: z.string().trim().min(1).max(2000),
  isWhisper: z.boolean().optional(),
});

const inboundMetaMessageSchema = z.object({
  id: z.string().trim().max(256).optional(),
  from: z.string().trim().min(6).max(32),
  timestamp: z.string().trim().max(32).optional(),
  type: z.string().trim().max(40).optional(),
  text: z
    .object({
      body: z.string().max(4000).optional(),
    })
    .optional(),
  image: z.object({ caption: z.string().max(1000).optional() }).optional(),
  document: z
    .object({
      filename: z.string().max(200).optional(),
      caption: z.string().max(1000).optional(),
    })
    .optional(),
});

const inboundWebhookEntrySchema = z.object({
  changes: z
    .array(
      z.object({
        field: z.string().max(64).optional(),
        value: z
          .object({
            messages: z.array(inboundMetaMessageSchema).max(50).optional(),
          })
          .optional(),
      })
    )
    .max(20)
    .optional(),
});

function extractInboundMessageBody(msg: z.infer<typeof inboundMetaMessageSchema>): string {
  if (msg.type === 'text' || msg.text?.body) {
    return (msg.text?.body || '').trim().slice(0, 2000);
  }
  if (msg.type === 'image') {
    const cap = msg.image?.caption?.trim();
    return cap ? `[Image] ${cap}`.slice(0, 2000) : '[Image received via WhatsApp]';
  }
  if (msg.type === 'document') {
    const name = msg.document?.filename?.trim();
    const cap = msg.document?.caption?.trim();
    const label = name ? `[Document: ${name}]` : '[Document received via WhatsApp]';
    return cap ? `${label} ${cap}`.slice(0, 2000) : label;
  }
  const safeType = (msg.type || 'message').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  return `[Received WhatsApp ${safeType || 'message'}]`;
}

async function resolveDefaultOwnerQueueUid(): Promise<string> {
  const db = getAdminDb();
  const snap = await db.collection('admins').where('role', '==', 'owner').limit(1).get();
  const ownerId = snap.docs[0]?.id;
  if (ownerId && isSafeDocId(ownerId) && ownerId !== 'shared') {
    return ownerId;
  }
  return 'owner_queue';
}

function phonesLikelyMatch(aRaw: string, bRaw: string): boolean {
  const a = normalizePhoneDigits(aRaw);
  const b = normalizePhoneDigits(bRaw);
  if (!a || !b) return false;
  if (a === b) return true;
  // Match Bangladesh / international variants using trailing 10 digits when both have >= 10 digits.
  if (a.length >= 10 && b.length >= 10) {
    return a.slice(-10) === b.slice(-10);
  }
  return false;
}

/**
 * Persists a verified inbound Meta WhatsApp webhook payload via firebase-admin.
 * Must ONLY be called after HMAC-SHA256 signature verification succeeds.
 * Never routes messages into a 'shared' counselor bucket.
 */
export async function persistVerifiedWhatsAppWebhookPayload(payload: {
  object?: string;
  entry?: unknown[];
}): Promise<{ persistedCount: number; duplicateCount: number; unmatchedCount: number }> {
  const entries = Array.isArray(payload.entry) ? payload.entry.slice(0, 20) : [];
  if (entries.length === 0) {
    return { persistedCount: 0, duplicateCount: 0, unmatchedCount: 0 };
  }

  const db = getAdminDb();
  let persistedCount = 0;
  let duplicateCount = 0;
  let unmatchedCount = 0;

  // Lazy-loaded only if at least one inbound message exists.
  let cachedLeads: Array<{ id: string; whatsapp: string; assignedTo: string; assignedToName?: string }> | null =
    null;
  let cachedOwnerQueueUid: string | null = null;

  for (const rawEntry of entries) {
    const parsedEntry = inboundWebhookEntrySchema.safeParse(rawEntry);
    if (!parsedEntry.success) continue;

    for (const change of parsedEntry.data.changes || []) {
      const messages = change.value?.messages || [];
      if (messages.length === 0) continue;

      if (!cachedLeads) {
        const snap = await db.collection('leads').orderBy('updated_at', 'desc').limit(500).get();
        cachedLeads = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            whatsapp: String(data.whatsapp || ''),
            assignedTo: String(data.assignedTo || 'unassigned'),
            assignedToName: typeof data.assignedToName === 'string' ? data.assignedToName : undefined,
          };
        });
      }

      for (const msg of messages) {
        const phoneE164 = normalizePhoneE164(msg.from);
        if (phoneE164.length < 8) continue;

        const body = extractInboundMessageBody(msg);
        if (!body) continue;

        const matchedLead = cachedLeads.find((l) => phonesLikelyMatch(l.whatsapp, phoneE164));
        const hasAssignedCounselor =
          matchedLead &&
          matchedLead.assignedTo &&
          matchedLead.assignedTo !== 'unassigned' &&
          matchedLead.assignedTo !== 'shared' &&
          isSafeDocId(matchedLead.assignedTo);

        let counselorUid: string;
        let counselorName: string | undefined;
        if (hasAssignedCounselor && matchedLead) {
          counselorUid = matchedLead.assignedTo;
          counselorName = matchedLead.assignedToName;
        } else {
          counselorUid = 'unassigned';
          counselorName = 'Unassigned Queue';
          unmatchedCount += matchedLead ? 0 : 1;
        }

        const leadId =
          matchedLead && isSafeDocId(matchedLead.id)
            ? matchedLead.id
            : `INBOUND-${normalizePhoneDigits(phoneE164).slice(-12)}`;
        const timestampSeconds = Number(msg.timestamp);
        const timestamp =
          Number.isFinite(timestampSeconds) && timestampSeconds > 0
            ? new Date(timestampSeconds * 1000).toISOString()
            : new Date().toISOString();

        const msgId = makeInboundMessageId(
          msg.id || '',
          `${phoneE164}|${msg.timestamp || ''}|${body.slice(0, 64)}`
        );

        const docData: WhatsAppMessage = {
          id: msgId,
          leadId,
          phone: phoneE164.slice(0, 25),
          sender: 'student',
          body,
          counselorUid,
          ...(counselorName ? { counselorName: counselorName.slice(0, 100) } : {}),
          byUid: 'meta_webhook',
          deliveryStatus: 'received',
          timestamp,
        };

        try {
          await db.collection('whatsapp_messages').doc(msgId).create(docData);
          persistedCount += 1;

          if (matchedLead && isSafeDocId(matchedLead.id)) {
            const actId = makeActivityId();
            await db
              .collection('leads')
              .doc(matchedLead.id)
              .collection('activities')
              .doc(actId)
              .set({
                id: actId,
                leadId: matchedLead.id,
                type: 'whatsapp',
                text: `Inbound WhatsApp message received (${body.slice(0, 180)}).`,
                byUid: 'meta_webhook',
                byName: 'Meta WhatsApp Webhook',
                createdAt: timestamp,
              });
          }
        } catch (err: unknown) {
          const code = (err as { code?: number | string })?.code;
          if (code === 6 || code === 'already-exists') {
            duplicateCount += 1;
          } else {
            throw err;
          }
        }
      }
    }
  }

  return { persistedCount, duplicateCount, unmatchedCount };
}

/**
 * GET /api/whatsapp/status
 * Staff-only boolean integration flags (never exposes secret values).
 */
router.get('/whatsapp/status', requireAuth, requireRole('owner', 'counselor'), (_req, res) => {
  return res.json({
    ok: true,
    cloudApiConfigured: Boolean(
      (process.env.WHATSAPP_TOKEN || '').trim() &&
        (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim()
    ),
    webhookSecretConfigured: Boolean((process.env.WHATSAPP_APP_SECRET || '').trim()),
    verifyTokenConfigured: Boolean((process.env.WHATSAPP_VERIFY_TOKEN || '').trim()),
  });
});

/**
 * GET /api/whatsapp/threads
 * Owner sees all threads; Counselor sees strictly their own counselorUid threads (never 'shared').
 */
router.get('/whatsapp/threads', requireAuth, requireRole('owner', 'counselor'), async (req: AuthedRequest, res) => {
  try {
    const user = req.user!;
    const db = getAdminDb();

    let messages: WhatsAppMessage[] = [];
    if (user.role === 'owner') {
      const snap = await db.collection('whatsapp_messages').orderBy('timestamp', 'desc').limit(400).get();
      messages = snap.docs.map((d) => d.data() as WhatsAppMessage);
    } else {
      const [ownSnap, unassignedSnap] = await Promise.all([
        db.collection('whatsapp_messages').where('counselorUid', '==', user.uid).limit(200).get(),
        db.collection('whatsapp_messages').where('counselorUid', '==', 'unassigned').limit(150).get(),
      ]);
      const deduped = new Map<string, WhatsAppMessage>();
      for (const d of [...ownSnap.docs, ...unassignedSnap.docs]) {
        const m = d.data() as WhatsAppMessage;
        deduped.set(m.id, m);
      }
      messages = Array.from(deduped.values());
    }

    messages = messages
      .filter((m) => m.counselorUid !== 'shared')
      .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ ok: true, messages });
  } catch (err) {
    console.error('GET /api/whatsapp/threads error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load WhatsApp threads.' });
  }
});

/**
 * GET /api/whatsapp/locks
 * Returns active (non-expired) "Active Agent Viewing" locks across threads.
 */
router.get('/whatsapp/locks', requireAuth, requireRole('owner', 'counselor'), async (_req, res) => {
  try {
    const db = getAdminDb();
    const nowMs = Date.now();
    const snap = await db.collection('whatsapp_locks').limit(200).get();
    const locks = snap.docs
      .map((d) => d.data() as { leadId: string; uid: string; displayName: string; expiresAt: string; updatedAt: string })
      .filter((lock) => Date.parse(lock.expiresAt || '') > nowMs);
    res.setHeader('Cache-Control', 'private, no-store');
    return res.json({ ok: true, locks });
  } catch (err) {
    console.error('GET /api/whatsapp/locks error:', err);
    return res.status(500).json({ ok: false, error: 'Failed to load viewing locks.' });
  }
});

/**
 * POST /api/whatsapp/threads/:leadId/lock
 * Acquires or refreshes a 45-second viewing heartbeat lock to avoid duplicate replies.
 */
router.post(
  '/whatsapp/threads/:leadId/lock',
  requireAuth,
  requireRole('owner', 'counselor'),
  async (req: AuthedRequest, res) => {
    try {
      const leadId = String(req.params.leadId || '').trim();
      if (!isSafeDocId(leadId)) {
        return res.status(400).json({ ok: false, error: 'Invalid lead ID.' });
      }
      const user = req.user!;
      const db = getAdminDb();
      const ref = db.collection('whatsapp_locks').doc(leadId);
      const snap = await ref.get();
      const nowMs = Date.now();
      const now = new Date(nowMs).toISOString();

      if (snap.exists) {
        const existing = snap.data() as { uid: string; displayName: string; expiresAt: string; updatedAt: string };
        const active = Date.parse(existing.expiresAt || '') > nowMs;
        if (active && existing.uid !== user.uid) {
          return res.json({ ok: true, lockedByOther: true, lock: existing });
        }
      }

      const lock = {
        leadId,
        uid: user.uid,
        displayName: user.displayName.slice(0, 100),
        expiresAt: new Date(nowMs + LOCK_TTL_MS).toISOString(),
        updatedAt: now,
      };
      await ref.set(lock);
      return res.json({ ok: true, lockedByOther: false, lock });
    } catch (err) {
      console.error('POST /api/whatsapp/threads/:leadId/lock error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to update viewing lock.' });
    }
  }
);

router.delete(
  '/whatsapp/threads/:leadId/lock',
  requireAuth,
  requireRole('owner', 'counselor'),
  async (req: AuthedRequest, res) => {
    try {
      const leadId = String(req.params.leadId || '').trim();
      if (!isSafeDocId(leadId)) {
        return res.status(400).json({ ok: false, error: 'Invalid lead ID.' });
      }
      const db = getAdminDb();
      const ref = db.collection('whatsapp_locks').doc(leadId);
      const snap = await ref.get();
      if (snap.exists && (snap.data()?.uid === req.user!.uid || req.user!.role === 'owner')) {
        await ref.delete();
      }
      return res.json({ ok: true });
    } catch {
      return res.status(500).json({ ok: false, error: 'Failed to release lock.' });
    }
  }
);

/**
 * POST /api/whatsapp/threads/:leadId/read
 * Marks inbound student messages in this thread as read by the current staff member.
 */
router.post(
  '/whatsapp/threads/:leadId/read',
  requireAuth,
  requireRole('owner', 'counselor'),
  async (req: AuthedRequest, res) => {
    try {
      const leadId = String(req.params.leadId || '').trim();
      if (!isSafeDocId(leadId)) {
        return res.status(400).json({ ok: false, error: 'Invalid lead ID.' });
      }
      const user = req.user!;
      const db = getAdminDb();
      const snap = await db.collection('whatsapp_messages').where('leadId', '==', leadId).limit(200).get();
      const batch = db.batch();
      let count = 0;
      for (const docSnap of snap.docs) {
        const msg = docSnap.data() as WhatsAppMessage;
        if (msg.sender !== 'student') continue;
        const readBy = Array.isArray(msg.readBy) ? msg.readBy : [];
        if (!readBy.includes(user.uid)) {
          batch.update(docSnap.ref, { readBy: [...readBy, user.uid] });
          count += 1;
        }
      }
      if (count > 0) await batch.commit();
      return res.json({ ok: true, markedRead: count });
    } catch (err) {
      console.error('POST /api/whatsapp/threads/:leadId/read error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to mark thread read.' });
    }
  }
);

/**
 * GET /api/whatsapp/threads/:leadId
 * Strictly Owner or the lead's specifically assigned Counselor.
 */
router.get(
  '/whatsapp/threads/:leadId',
  requireAuth,
  requireRole('owner', 'counselor'),
  async (req: AuthedRequest, res) => {
    try {
      const leadId = String(req.params.leadId || '').trim();
      if (!isSafeDocId(leadId)) {
        return res.status(400).json({ ok: false, error: 'Invalid lead ID.' });
      }

      const user = req.user!;
      const db = getAdminDb();
      const leadSnap = await db.collection('leads').doc(leadId).get();
      if (!leadSnap.exists) {
        return res.status(404).json({ ok: false, error: 'Lead not found.' });
      }

      const lead = leadSnap.data()!;
      if (
        user.role === 'counselor' &&
        lead.assignedTo &&
        lead.assignedTo !== 'unassigned' &&
        lead.assignedTo !== user.uid
      ) {
        return res.status(403).json({
          ok: false,
          error: 'Access denied. You can only view your assigned chats or the Unassigned queue.',
        });
      }

      const snap = await db.collection('whatsapp_messages').where('leadId', '==', leadId).limit(200).get();

      const messages = snap.docs
        .map((d) => d.data() as WhatsAppMessage)
        .filter((m) => {
          if (m.counselorUid === 'shared') return false;
          if (user.role === 'owner') return true;
          return m.counselorUid === user.uid || m.counselorUid === 'unassigned';
        })
        .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

      res.setHeader('Cache-Control', 'private, no-store');
      return res.json({ ok: true, leadId, messages });
    } catch (err) {
      console.error('GET /api/whatsapp/threads/:leadId error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to load WhatsApp thread.' });
    }
  }
);

/**
 * POST /api/whatsapp/send
 * Authenticated outbound counselor/owner reply:
 *  - Verifies Firebase ID token with checkRevoked: true
 *  - Enforces lead assignment isolation (counselor must own assignedTo)
 *  - Sends via Meta WhatsApp Cloud API when configured
 *  - Persists message & activity server-side via firebase-admin (never 'shared')
 */
router.post(
  '/whatsapp/send',
  requireAuth,
  requireRole('owner', 'counselor'),
  async (req: AuthedRequest, res) => {
    try {
      const parsed = sendWhatsAppSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          error: parsed.error.issues[0]?.message || 'Valid leadId, WhatsApp number, and message body are required.',
        });
      }

      const user = req.user!;
      const normalized = normalizePhoneE164(parsed.data.phone).slice(0, 25);
      if (normalized.length < 8) {
        return res.status(400).json({ ok: false, error: 'Invalid WhatsApp phone number.' });
      }

      const db = getAdminDb();
      const leadRef = db.collection('leads').doc(parsed.data.leadId);
      const leadSnap = await leadRef.get();
      if (!leadSnap.exists) {
        return res.status(404).json({ ok: false, error: 'Lead not found.' });
      }

      const isWhisper = Boolean(parsed.data.isWhisper);
      const lead = leadSnap.data()!;
      if (
        !isWhisper &&
        user.role === 'counselor' &&
        lead.assignedTo !== user.uid
      ) {
        return res.status(403).json({
          ok: false,
          error: 'Claim this lead before sending WhatsApp replies to the student.',
        });
      }
      if (
        isWhisper &&
        user.role === 'counselor' &&
        lead.assignedTo &&
        lead.assignedTo !== 'unassigned' &&
        lead.assignedTo !== user.uid
      ) {
        return res.status(403).json({
          ok: false,
          error: 'You can only add whisper notes to your assigned chats or Unassigned leads.',
        });
      }

      // Derive isolated counselorUid strictly on the server (never trusts client input, never 'shared').
      const assignedUid = typeof lead.assignedTo === 'string' ? lead.assignedTo.trim() : '';
      const counselorUid =
        user.role === 'owner'
          ? assignedUid && assignedUid !== 'unassigned' && assignedUid !== 'shared' && isSafeDocId(assignedUid)
            ? assignedUid
            : user.uid
          : assignedUid === 'unassigned'
            ? 'unassigned'
            : user.uid;

      const token = (process.env.WHATSAPP_TOKEN || '').trim();
      const phoneNumberId = (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
      let deliveryStatus: WhatsAppMessage['deliveryStatus'] = isWhisper ? 'internal' : 'simulated';
      let cloudError: string | undefined;

      // Whisper notes are strictly internal staff-only — NEVER dispatched to Meta Cloud API.
      if (!isWhisper && token && phoneNumberId) {
        try {
          const waRes = await fetch(
            `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                messaging_product: 'whatsapp',
                to: normalized.replace(/[^\d]/g, ''),
                type: 'text',
                text: { body: parsed.data.body },
              }),
            }
          );
          if (waRes.ok) {
            deliveryStatus = 'sent';
          } else {
            const errJson = await waRes.json().catch(() => ({}));
            cloudError =
              (errJson as { error?: { message?: string } })?.error?.message ||
              `WhatsApp Cloud API returned ${waRes.status}`;
          }
        } catch (err) {
          cloudError = err instanceof Error ? err.message : 'WhatsApp Cloud API request failed';
        }
      }

      const now = new Date().toISOString();
      const msgId = makeOutboundMessageId();
      const message: WhatsAppMessage = {
        id: msgId,
        leadId: parsed.data.leadId,
        phone: normalized,
        sender: 'counselor',
        body: parsed.data.body,
        counselorUid,
        counselorName: user.displayName.slice(0, 100),
        byUid: user.uid,
        deliveryStatus,
        isWhisper,
        readBy: [user.uid],
        timestamp: now,
      };

      await db.collection('whatsapp_messages').doc(msgId).set(message);

      const actId = makeActivityId();
      await leadRef.collection('activities').doc(actId).set({
        id: actId,
        leadId: parsed.data.leadId,
        type: isWhisper ? 'note' : 'whatsapp',
        text: isWhisper
          ? `Internal whisper note: ${parsed.data.body.slice(0, 160)}`
          : `Outbound WhatsApp reply (${deliveryStatus}): ${parsed.data.body.slice(0, 160)}`,
        byUid: user.uid,
        byName: user.displayName.slice(0, 100),
        createdAt: now,
      });

      await writeAuditLog({
        action: isWhisper ? 'WHATSAPP_WHISPER' : 'WHATSAPP_SEND',
        byUid: user.uid,
        byEmail: user.email,
        targetId: parsed.data.leadId,
        summary: isWhisper
          ? `Added internal staff whisper note on lead ${parsed.data.leadId}.`
          : `Sent WhatsApp reply (${deliveryStatus}) on thread ${counselorUid}.`,
      });

      return res.status(201).json({
        ok: true,
        message,
        leadId: parsed.data.leadId,
        deliveryStatus,
        isWhisper,
        cloudApiSent: !isWhisper && deliveryStatus === 'sent',
        ...(cloudError ? { cloudError } : {}),
      });
    } catch (err) {
      console.error('POST /api/whatsapp/send error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to process counselor message.' });
    }
  }
);

export default router;
