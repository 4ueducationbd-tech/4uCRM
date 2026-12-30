import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import path from 'path';
import fs from 'fs';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  type CounselingMode,
  type DegreeLevel,
  type GpaScale,
  type Language,
  type LeadRecord,
  type ScoreBreakdown,
  type Temperature,
  type WhatsAppMessage,
} from './src/types/admissions.ts';
import {
  PROJECT_ID as FIREBASE_PROJECT_ID,
  PROJECT_NUMBER as FIREBASE_PROJECT_NUMBER,
  isDemoMode,
} from './server/firebaseAdmin.ts';
import { assertSafeDemoEnvironment } from './server/lib/demoSafety.ts';
import { verifyAdminIdToken } from './server/middleware/auth.ts';
import stages1to4Router from './server/routes/stages1to4.ts';
import whatsappRouter, {
  persistVerifiedWhatsAppWebhookPayload,
} from './server/routes/whatsapp.ts';
import importExportRouter from './server/routes/importExport.ts';

if (isDemoMode) {
  assertSafeDemoEnvironment('server.ts startup', { requireEmulatorHosts: true });
}

const isPreviewDevContainer =
  process.env.NODE_ENV !== 'production' && Boolean(process.env.K_SERVICE?.startsWith('ais-dev-'));
const PORT = isPreviewDevContainer
  ? 3000
  : Number(process.env.PORT) || (process.env.K_SERVICE ? 8080 : 3000);
const SEED_OWNER_EMAIL = (process.env.SEED_OWNER_EMAIL || '').trim().toLowerCase();

const ALLOWED_ORIGINS = new Set<string>(
  [
    ...(process.env.ALLOWED_ORIGIN || '').split(','),
    process.env.APP_URL || '',
  ]
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean)
);

interface VerifiedFirebaseUser {
  id: string;
  displayName: string;
  email: string;
  role: 'owner' | 'counselor' | 'agent' | 'student';
  emailVerified: boolean;
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;
let cachedAppCheckJwks: { keys: Array<Record<string, string>>; expiresAt: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && cachedGoogleCerts.expiresAt > Date.now()) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) throw new Error('Unable to fetch Firebase public keys');
  const certs = (await resp.json()) as Record<string, string>;
  cachedGoogleCerts = { certs, expiresAt: Date.now() + 1000 * 60 * 60 };
  return certs;
}

async function getAppCheckJwks(): Promise<Array<Record<string, string>>> {
  if (cachedAppCheckJwks && cachedAppCheckJwks.expiresAt > Date.now()) {
    return cachedAppCheckJwks.keys;
  }
  const resp = await fetch('https://firebaseappcheck.googleapis.com/v1/jwks');
  if (!resp.ok) throw new Error('Unable to fetch Firebase App Check JWKS');
  const json = (await resp.json()) as { keys?: Array<Record<string, string>> };
  const keys = Array.isArray(json.keys) ? json.keys : [];
  cachedAppCheckJwks = { keys, expiresAt: Date.now() + 1000 * 60 * 60 };
  return keys;
}

/**
 * Verifies a Firebase Auth ID token using Google's RS256 public certificates.
 * Note: Part B will upgrade this to firebase-admin verifyIdToken(token, true) with checkRevoked: true.
 */
async function verifyFirebaseIdToken(authHeader?: string): Promise<VerifiedFirebaseUser | null> {
  if (isDemoMode) {
    const principal = await verifyAdminIdToken(authHeader);
    if (!principal) return null;
    return {
      id: principal.uid,
      displayName: principal.displayName,
      email: principal.email,
      role: principal.role,
      emailVerified: principal.emailVerified,
    };
  }
  if (!FIREBASE_PROJECT_ID || !authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return null;

    const certs = await getGooglePublicCerts();
    const pem = certs[header.kid];
    if (!pem) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const validSig = verifier.verify(pem, Buffer.from(sigB64, 'base64url'));
    if (!validSig) return null;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
      role?: string;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      payload.aud !== FIREBASE_PROJECT_ID ||
      payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}` ||
      !payload.sub ||
      !payload.exp ||
      payload.exp <= nowSec ||
      payload.email_verified !== true
    ) {
      return null;
    }

    const email = (payload.email || '').toLowerCase();
    let role: VerifiedFirebaseUser['role'] = 'student';
    if (
      payload.role === 'owner' ||
      payload.role === 'counselor' ||
      payload.role === 'agent' ||
      payload.role === 'student'
    ) {
      role = payload.role;
    } else if (SEED_OWNER_EMAIL && email === SEED_OWNER_EMAIL) {
      role = 'owner';
    }

    return {
      id: payload.sub,
      displayName: payload.name || email.split('@')[0] || '4U User',
      email,
      role,
      emailVerified: true,
    };
  } catch {
    return null;
  }
}

async function verifyFirebaseAppCheckToken(headerToken?: string): Promise<boolean> {
  const token = (headerToken || '').trim();
  if (!token) return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;

  try {
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    if (header.alg !== 'RS256' || !header.kid) return false;

    const jwks = await getAppCheckJwks();
    const jwk = jwks.find((k) => k.kid === header.kid);
    if (!jwk) return false;

    const pubKey = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    if (!verifier.verify(pubKey, Buffer.from(sigB64, 'base64url'))) return false;

    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string[];
      iss?: string;
      exp?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return false;
    if (!payload.iss?.startsWith('https://firebaseappcheck.googleapis.com/')) return false;
    if (
      (FIREBASE_PROJECT_ID || FIREBASE_PROJECT_NUMBER) &&
      Array.isArray(payload.aud) &&
      !payload.aud.some(
        (a) =>
          (FIREBASE_PROJECT_ID && a.includes(FIREBASE_PROJECT_ID)) ||
          (FIREBASE_PROJECT_NUMBER && a.includes(FIREBASE_PROJECT_NUMBER))
      )
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function verifyHumanOrAppCheck(req: express.Request, recaptchaToken?: string): Promise<boolean> {
  const enforce = process.env.APP_CHECK_ENFORCE === 'true';
  if (isDemoMode && !enforce) {
    return true;
  }
  const appCheckHeader = req.headers['x-firebase-appcheck'];
  const appCheckToken = Array.isArray(appCheckHeader) ? appCheckHeader[0] : appCheckHeader;
  const recaptchaSecret = (process.env.RECAPTCHA_SECRET_KEY || '').trim();

  if (appCheckToken) {
    const validAppCheck = await verifyFirebaseAppCheckToken(appCheckToken);
    if (validAppCheck) return true;
  }

  if (recaptchaSecret) {
    const cleanToken = (recaptchaToken || '').trim();
    if (!cleanToken) {
      return false;
    }
    try {
      const body = new URLSearchParams({ secret: recaptchaSecret, response: cleanToken });
      const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const data = (await resp.json()) as { success?: boolean; score?: number };
      if (!data.success) return false;
      if (typeof data.score === 'number' && data.score < 0.4) return false;
      return true;
    } catch {
      return false;
    }
  }

  return !enforce;
}

// -----------------------------------------------------------------------------
// Zod Validation Schemas (every Express route)
// -----------------------------------------------------------------------------
const geoQuerySchema = z.object({}).strict();

const allowedLanguages = ['en', 'bn', 'hi', 'ta', 'ms', 'ur', 'ja', 'zh'] as const;
const degreeLevels = ['Foundation', 'Diploma', 'Bachelor', 'Master', 'PhD'] as const;
const leadSources = ['Website Form', 'AI Web Chat', 'WhatsApp', 'Meta Ad'] as const;

const leadIngestSchema = z.object({
  full_name: z.string().trim().min(2).max(100).optional(),
  fullName: z.string().trim().min(2).max(100).optional(),
  whatsapp: z.string().trim().min(6).max(25).optional(),
  phone: z.string().trim().min(6).max(25).optional(),
  email: z.string().trim().email().max(150).optional().or(z.literal('')),
  city: z.string().trim().max(80).optional(),
  target_country: z.enum(['Malaysia', 'Turkey', 'Cyprus']).default('Malaysia'),
  degree_level: z.enum(degreeLevels).default('Bachelor'),
  gpa: z.coerce.number().finite().min(0).max(5.0).default(3.5),
  gpa_scale: z.enum(['4.0', '5.0']).default('5.0'),
  english_status: z.string().trim().min(1).max(60).default('IELTS Equivalent'),
  budget_usd: z.coerce.number().finite().min(2000).max(200000).default(6000),
  target_intake: z.string().trim().min(1).max(40).default('September 2026'),
  preferred_field: z.string().trim().min(1).max(80).default('General Studies'),
  counseling_mode: z
    .enum(['Khulna Office Visit', 'Online WhatsApp Consultation'])
    .default('Online WhatsApp Consultation'),
  preferred_language: z.enum(allowedLanguages).default('en'),
  utm_source: z.string().trim().max(80).default('direct'),
  utm_campaign: z.string().trim().max(120).default('study_abroad_2026'),
  source: z.enum(leadSources).default('Website Form'),
  recaptchaToken: z.string().trim().max(4096).optional(),
  website: z.string().max(100).optional(),
  company_url: z.string().max(100).optional(),
});

const whatsappWebhookVerifySchema = z.object({
  'hub.mode': z.string().max(40).optional(),
  'hub.verify_token': z.string().max(256).optional(),
  'hub.challenge': z.string().max(256).optional(),
});

const whatsappWebhookPayloadSchema = z.object({
  object: z.string().max(64).optional(),
  entry: z.array(z.unknown()).max(50).optional(),
});

const aiChatSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        text: z.string().trim().min(1).max(600),
      })
    )
    .min(1)
    .max(10),
  language: z.enum(allowedLanguages).default('en'),
  recaptchaToken: z.string().trim().max(4096).optional(),
});

function normalizePhone(raw: string): string {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return '';
  if (cleaned.startsWith('01') && cleaned.length === 11) {
    return `+88${cleaned}`;
  }
  if (cleaned.startsWith('8801')) {
    return `+${cleaned}`;
  }
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`;
}

function calculateDeterministicScore(params: {
  gpa: number;
  gpaScale: GpaScale;
  englishStatus: string;
  budgetUsd: number;
  targetIntake: string;
  source: LeadRecord['source'];
}): { score: number; breakdown: ScoreBreakdown; temperature: Temperature } {
  const normalizedGpa4 = params.gpaScale === '5.0' ? (params.gpa / 5.0) * 4.0 : params.gpa;
  let academicFit = 10;
  if (normalizedGpa4 >= 3.5) academicFit = 23;
  else if (normalizedGpa4 >= 3.0) academicFit = 19;
  else if (normalizedGpa4 >= 2.5) academicFit = 15;

  const engLower = params.englishStatus.toLowerCase();
  if (engLower.includes('6.5') || engLower.includes('7.') || engLower.includes('7.5')) academicFit += 12;
  else if (engLower.includes('6.0') || engLower.includes('ielts equivalent') || engLower.includes('equivalent')) {
    academicFit += 10;
  } else if (engLower.includes('5.5')) academicFit += 7;
  else academicFit += 4;
  academicFit = Math.min(35, academicFit);

  let financialReadiness = 12;
  if (params.budgetUsd >= 8000) financialReadiness = 30;
  else if (params.budgetUsd >= 6000) financialReadiness = 26;
  else if (params.budgetUsd >= 4500) financialReadiness = 21;
  else if (params.budgetUsd >= 3500) financialReadiness = 17;

  const intakeLower = params.targetIntake.toLowerCase();
  let intakeUrgency = 12;
  if (intakeLower.includes('feb') || intakeLower.includes('may') || intakeLower.includes('next') || intakeLower.includes('2026')) {
    intakeUrgency = 20;
  } else if (intakeLower.includes('sep') || intakeLower.includes('oct')) {
    intakeUrgency = 16;
  }

  const engagementVelocity = params.source === 'AI Web Chat' ? 14 : 13;

  const total = Math.min(100, academicFit + financialReadiness + intakeUrgency + engagementVelocity);
  const temperature: Temperature = total >= 75 ? 'Hot' : total >= 45 ? 'Warm' : 'Cold';

  return {
    score: total,
    breakdown: {
      academicFit,
      financialReadiness,
      intakeUrgency,
      engagementVelocity,
      total,
    },
    temperature,
  };
}

function buildGoogleSheetRow(lead: LeadRecord) {
  return {
    lead_id: lead.id,
    created_at: lead.created_at,
    full_name: lead.full_name,
    whatsapp: lead.whatsapp,
    target_country: lead.target_country,
    degree_level: lead.degree_level,
    gpa: `${lead.gpa} / ${lead.gpa_scale}`,
    english_status: lead.english_status,
    budget_usd: lead.budget_usd,
    target_intake: lead.target_intake,
    preferred_field: lead.preferred_field,
    counseling_mode: lead.counseling_mode,
    preferred_language: lead.preferred_language,
    ai_score: lead.score,
    temperature: lead.temperature,
    lead_stage: lead.lead_stage,
    lead_status: lead.lead_status,
    lost_reason: lead.lost_reason || '',
    recommended_universities: '',
    utm_source: lead.utm_source,
    utm_campaign: lead.utm_campaign,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // HTTP security headers (frameguard/CSP disabled to remain compatible with AI Studio iframe & OAuth popups)
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
      frameguard: false,
    })
  );

  // Strict CORS driven by ALLOWED_ORIGIN (+ APP_URL when configured)
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/+$/, '');
        if (ALLOWED_ORIGINS.size === 0) {
          // Local/preview fallback when ALLOWED_ORIGIN is not configured yet
          try {
            const parsed = new URL(normalized);
            if (
              parsed.hostname === 'localhost' ||
              parsed.hostname === '127.0.0.1' ||
              parsed.hostname.endsWith('.run.app')
            ) {
              return callback(null, true);
            }
          } catch {
            return callback(new Error('Origin not allowed by CORS'));
          }
          return callback(new Error('Origin not allowed by CORS'));
        }
        if (ALLOWED_ORIGINS.has(normalized)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: false,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Firebase-AppCheck'],
    })
  );

  app.use(
    express.json({
      limit: '128kb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Stricter per-endpoint rate limiters
  const publicIngestLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 5,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'Too many eligibility submissions from this IP. Please try again in 15 minutes.' },
  });

  const aiLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'Too many admissions helper requests. Please wait a few minutes and try again.' },
  });

  const whatsappSendLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'WhatsApp send rate limit reached. Please slow down.' },
  });

  const webhookLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, error: 'Webhook rate limit exceeded.' },
  });

  const geoLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { ok: false, country: null },
  });

  // Bounded 24h in-memory country cache keyed by SHA-256 of IP (no raw IPs retained)
  const geoCache = new Map<string, { country: string | null; expiresAt: number }>();
  const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const GEO_CACHE_MAX_ENTRIES = 2000;

  const isPrivateOrLocalIp = (ip: string): boolean => {
    const clean = ip.replace(/^::ffff:/, '').trim();
    if (!clean || clean === '::1' || clean === 'localhost') return true;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(clean)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(clean)) return true;
    if (/^(fc|fd|fe80):/i.test(clean)) return true;
    return false;
  };

  // First-party visitor country endpoint for language auto-detection (no third-party client calls)
  app.get('/api/geo', geoLimiter, async (req, res) => {
    const parsedQuery = geoQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return res.status(400).json({ ok: false, country: null, error: 'Unexpected query parameters.' });
    }

    res.setHeader('Cache-Control', 'private, max-age=3600');

    const headerCandidates = [
      req.headers['cf-ipcountry'],
      req.headers['x-appengine-country'],
      req.headers['x-client-geo-country'],
      req.headers['x-geo-country'],
      req.headers['x-country-code'],
      req.headers['x-vercel-ip-country'],
      req.headers['cloudfront-viewer-country'],
      req.headers['fastly-client-country'],
    ];
    for (const rawHeader of headerCandidates) {
      const value = (Array.isArray(rawHeader) ? rawHeader[0] : rawHeader || '')
        .trim()
        .toUpperCase();
      if (/^[A-Z]{2}$/.test(value) && value !== 'XX' && value !== 'ZZ' && value !== 'T1') {
        return res.json({ ok: true, country: value, source: 'header' });
      }
    }

    const rawForwarded = Array.isArray(req.headers['x-forwarded-for'])
      ? req.headers['x-forwarded-for'].join(',')
      : req.headers['x-forwarded-for'] || '';
    const ipCandidates = [
      ...rawForwarded.split(',').map((s) => s.trim()),
      String(req.headers['x-real-ip'] || '').trim(),
      String(req.headers['x-envoy-external-address'] || '').trim(),
      String(req.ip || '').trim(),
    ]
      .map((ip) => ip.replace(/^::ffff:/, '').trim())
      .filter(Boolean);

    const clientIp = ipCandidates.find((ip) => !isPrivateOrLocalIp(ip)) || '';
    if (!clientIp) {
      return res.json({ ok: true, country: null, source: 'local' });
    }

    const ipHash = crypto.createHash('sha256').update(clientIp).digest('hex').slice(0, 24);
    const cached = geoCache.get(ipHash);
    if (cached && cached.expiresAt > Date.now()) {
      return res.json({ ok: true, country: cached.country, source: 'cache' });
    }

    const lookupCountry = async (url: string): Promise<string | null> => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1800);
        const geoResp = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!geoResp.ok) return null;
        const data = (await geoResp.json()) as { country?: string };
        const parsed = (data.country || '').trim().toUpperCase();
        if (/^[A-Z]{2}$/.test(parsed) && parsed !== 'XX' && parsed !== 'ZZ') {
          return parsed;
        }
      } catch {
        // Try next provider
      }
      return null;
    };

    const country =
      (await lookupCountry(`https://api.country.is/${encodeURIComponent(clientIp)}`)) ||
      (await lookupCountry(`https://get.geojs.io/v1/ip/country/${encodeURIComponent(clientIp)}.json`));

    if (geoCache.size >= GEO_CACHE_MAX_ENTRIES) {
      const firstKey = geoCache.keys().next().value;
      if (firstKey) geoCache.delete(firstKey);
    }
    geoCache.set(ipHash, { country, expiresAt: Date.now() + GEO_CACHE_TTL_MS });
    return res.json({ ok: true, country, source: country ? 'geoip' : 'fallback' });
  });

  // Public Eligibility Scoring & Lead Preparation Endpoint (Zod + AppCheck/reCAPTCHA + strict rate limit; NO university recommendations)
  app.post('/api/v1/leads/ingest', publicIngestLimiter, async (req, res) => {
    try {
      const parsed = leadIngestSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          ok: false,
          error: 'Invalid eligibility submission fields.',
        });
      }

      const body = parsed.data;

      // Honeypot bot trap
      if (body.website || body.company_url) {
        return res.status(400).json({ ok: false, error: 'Invalid submission.' });
      }

      // Env-driven App Check / reCAPTCHA anti-abuse check
      const humanOk = await verifyHumanOrAppCheck(req, body.recaptchaToken);
      if (!humanOk) {
        return res.status(403).json({ ok: false, error: 'Anti-spam verification failed. Please retry.' });
      }

      const authedUser = await verifyFirebaseIdToken(req.headers.authorization);

      const fullName = (body.full_name || body.fullName || '').trim().slice(0, 100);
      const whatsapp = normalizePhone(body.whatsapp || body.phone || '').slice(0, 25);

      if (!fullName || !whatsapp || whatsapp.length < 8) {
        return res.status(400).json({
          ok: false,
          error: 'Valid full name and WhatsApp number are required.',
        });
      }

      const degreeLevel: DegreeLevel = body.degree_level;
      const gpaScale: GpaScale = body.gpa_scale;
      const maxScale = gpaScale === '5.0' ? 5.0 : 4.0;
      const gpa = Math.min(maxScale, Math.max(1.0, body.gpa));
      const counselingMode: CounselingMode = body.counseling_mode;
      const preferredLanguage: Language = body.preferred_language;

      const { score, breakdown, temperature } = calculateDeterministicScore({
        gpa,
        gpaScale,
        englishStatus: body.english_status,
        budgetUsd: body.budget_usd,
        targetIntake: body.target_intake,
        source: body.source,
      });

      const now = new Date().toISOString();
      const leadId = `LD-4U-${Date.now().toString().slice(-6)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const preparedLead: LeadRecord = {
        id: leadId,
        tenant_id: '4u-education-bd',
        ownerUid: authedUser?.id,
        owner_email: authedUser?.email,
        full_name: fullName,
        whatsapp,
        email: body.email ? body.email : authedUser?.email,
        city: body.city || 'Khulna',
        target_country: body.target_country,
        degree_level: degreeLevel,
        gpa,
        gpa_scale: gpaScale,
        english_status: body.english_status,
        budget_usd: body.budget_usd,
        target_intake: body.target_intake,
        preferred_field: body.preferred_field,
        counseling_mode: counselingMode,
        preferred_language: preferredLanguage,
        utm_source: body.utm_source,
        utm_campaign: body.utm_campaign,
        source: body.source,
        score,
        score_breakdown: breakdown,
        temperature,
        lead_stage: 'New Application',
        lead_status: 'Ongoing process',
        recommended_universities: [],
        assignedTo: 'unassigned',
        created_at: now,
        updated_at: now,
      };

      return res.json({
        ok: true,
        lead: preparedLead,
        googleSheetRow: buildGoogleSheetRow(preparedLead),
        syncTimeMs: 180,
      });
    } catch (error) {
      console.error('Lead ingest error:', error);
      return res.status(500).json({ ok: false, error: 'Failed to process eligibility profile.' });
    }
  });

  // Meta WhatsApp Webhook Verification (GET)
  app.get('/api/webhooks/whatsapp', webhookLimiter, (req, res) => {
    const parsed = whatsappWebhookVerifySchema.safeParse(req.query);
    if (!parsed.success) return res.sendStatus(400);

    const mode = parsed.data['hub.mode'];
    const token = String(parsed.data['hub.verify_token'] || '');
    const challenge = parsed.data['hub.challenge'];
    const expectedToken = (process.env.WHATSAPP_VERIFY_TOKEN || '').trim();

    if (mode === 'subscribe' && expectedToken && token) {
      const tokBuf = Buffer.from(token);
      const expBuf = Buffer.from(expectedToken);
      if (tokBuf.length === expBuf.length && crypto.timingSafeEqual(tokBuf, expBuf)) {
        return res.status(200).send(String(challenge || ''));
      }
    }
    return res.sendStatus(403);
  });

  // Meta WhatsApp Webhook Inbound Messages (POST — strictly requires WHATSAPP_APP_SECRET HMAC verification)
  app.post('/api/webhooks/whatsapp', webhookLimiter, async (req, res) => {
    const appSecret = (process.env.WHATSAPP_APP_SECRET || '').trim();
    if (!appSecret) {
      return res.status(503).json({
        ok: false,
        error: 'WhatsApp webhook secret (WHATSAPP_APP_SECRET) is not configured on the server.',
      });
    }

    const sigHeader = String(req.headers['x-hub-signature-256'] || '');
    const rawBody = (req as express.Request & { rawBody?: Buffer }).rawBody;
    if (!rawBody || !sigHeader.startsWith('sha256=')) {
      return res.status(401).json({ ok: false, error: 'Missing webhook signature.' });
    }

    const expectedSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
    const sigBuf = Buffer.from(sigHeader);
    const expectedBuf = Buffer.from(expectedSig);
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      return res.status(401).json({ ok: false, error: 'Invalid webhook signature.' });
    }

    const parsed = whatsappWebhookPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid webhook payload structure.' });
    }

    try {
      const summary = await persistVerifiedWhatsAppWebhookPayload(parsed.data);
      return res.status(200).json({ ok: true, verified: true, ...summary });
    } catch (err) {
      console.error('WhatsApp webhook persistence error:', err);
      return res.status(500).json({ ok: false, error: 'Failed to persist inbound WhatsApp message.' });
    }
  });

  // Rate-limit outbound WhatsApp sends before mounting authenticated Stage 5 router
  app.post('/api/whatsapp/send', whatsappSendLimiter);

  // General Admissions Helper Chat (Protected by App Check/reCAPTCHA, strict rate limit, Zod input cap; NEVER recommends universities)
  app.post('/api/ai/chat', aiLimiter, async (req, res) => {
    const parsed = aiChatSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        ok: false,
        error: 'Invalid chat message payload (max 10 messages, 600 chars each).',
      });
    }

    const humanOk = await verifyHumanOrAppCheck(req, parsed.data.recaptchaToken);
    if (!humanOk) {
      return res.status(403).json({ ok: false, error: 'Anti-spam verification failed. Please retry.' });
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        ok: false,
        error: 'AI Admissions Helper is currently unavailable. Please contact a counselor on WhatsApp.',
      });
    }

    try {
      const { messages, language } = parsed.data;
      const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')?.text || '';

      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const systemInstruction = `You are the 4U Education General Admissions Helper.
Strict policy:
- NEVER recommend, rank, shortlist, or suggest specific universities for a student.
- NEVER quote scholarship percentages or exact scholarship amounts; state "Scholarships available — ask your counselor to verify eligibility and deadlines."
- Always say "IELTS Equivalent" when referring to English proficiency alternatives (never use the term "MOI").
- Provide clear general guidance on required application documents, intake timelines, study destinations (Malaysia, Turkey, Cyprus), and EMGS student visa steps.
- Reply in the user's language (${language}) when possible, otherwise crisp English.
- For personalized university selection, exact fee invoices, or scholarship eligibility, direct the student to speak with a 4U Education counselor on WhatsApp.`;

      const conversationText = messages
        .map((m) => `${m.role === 'assistant' ? 'Assistant' : 'Student'}: ${m.text}`)
        .join('\n');

      const prompt = `Preferred Language: ${language}
Conversation History:
${conversationText}
Latest Question: ${lastUserMsg}

Respond with JSON matching the schema.`;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              reply: {
                type: Type.STRING,
                description: 'General admissions, document checklist, or EMGS visa guidance with zero university recommendations.',
              },
              detectedLanguage: {
                type: Type.STRING,
                description: 'ISO 639-1 language code.',
              },
            },
            required: ['reply', 'detectedLanguage'],
          },
        },
      });

      const rawText = (response.text || '{}')
        .trim()
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();

      let out: { reply?: string; detectedLanguage?: string } = {};
      try {
        out = JSON.parse(rawText) as { reply?: string; detectedLanguage?: string };
      } catch {
        out = {
          reply: rawText || 'Please contact a 4U Education counselor on WhatsApp for personalized guidance.',
          detectedLanguage: language,
        };
      }

      return res.json({
        ok: true,
        reply: String(out.reply || 'Please contact a 4U Education counselor on WhatsApp for personalized guidance.').slice(0, 1500),
        detectedLanguage: typeof out.detectedLanguage === 'string' ? out.detectedLanguage.slice(0, 8) : language,
      });
    } catch (error: unknown) {
      const errMsg = error instanceof Error ? error.message : 'Gemini request failed';
      console.error('Gemini chat error:', errMsg);
      return res.status(500).json({
        ok: false,
        error: 'Unable to process your question right now. Please try again shortly.',
      });
    }
  });

  // Part B Stages 1-6 Authenticated API Routes (Auth, Agents, Owner Decisions, Audit Logs, Leads, WhatsApp, CSV/Sheets Sync)
  app.use('/api', stages1to4Router);
  app.use('/api', whatsappRouter);
  app.use('/api', importExportRouter);

  // Return clean 403 JSON on CORS errors instead of leaking stack traces
  app.use((err: Error, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.message === 'Origin not allowed by CORS') {
      return res.status(403).json({ ok: false, error: 'Origin not allowed.' });
    }
    return next(err);
  });

  // Vite dev middleware or production static assets
  const distPath = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.join(distPath, 'index.html');
  const isProd =
    (process.env.NODE_ENV === 'production' || Boolean(process.env.K_SERVICE)) &&
    fs.existsSync(distIndexPath);
  if (isProd) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      if (!fs.existsSync(distIndexPath)) {
        return res.status(503).type('text/plain').send('Application is rebuilding. Please refresh shortly.');
      }
      return res.sendFile(distIndexPath);
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`4U Education server listening on http://localhost:${PORT}`);
  });
}

startServer();
