/**
 * Part B Stage 5 Integration Tests — WhatsApp Isolation & Webhook HMAC Security.
 *
 * Requires:
 *  - Local Express server running on API_BASE (default http://127.0.0.1:3000)
 *  - Firebase Emulator Suite running + seeded via npm run demo:seed (or matching env credentials)
 */
import crypto from 'node:crypto';
import assert from 'node:assert/strict';

const API_BASE = (process.env.API_BASE || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const AUTH_EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';
const WEBHOOK_SECRET = (process.env.WHATSAPP_APP_SECRET || '').trim();

async function signInEmulator(email: string, password: string): Promise<string> {
  const url = `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const json = (await resp.json()) as { idToken?: string; error?: { message?: string } };
  if (!resp.ok || !json.idToken) {
    throw new Error(`Emulator sign-in failed for ${email}: ${json.error?.message || resp.status}`);
  }
  return json.idToken;
}

function hmacHeader(rawBody: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
}

async function runStage5Tests() {
  // 1. Invalid HMAC signature MUST be rejected (401) or 503 if secret unset
  const samplePayload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [],
  });
  const badSigRes = await fetch(`${API_BASE}/api/webhooks/whatsapp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Hub-Signature-256': 'sha256=deadbeef',
    },
    body: samplePayload,
  });
  if (WEBHOOK_SECRET) {
    assert.equal(badSigRes.status, 401, 'Invalid HMAC must return 401');
    const goodSigRes = await fetch(`${API_BASE}/api/webhooks/whatsapp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': hmacHeader(samplePayload, WEBHOOK_SECRET),
      },
      body: samplePayload,
    });
    assert.equal(goodSigRes.status, 200, 'Valid HMAC must return 200');
  } else {
    assert.equal(badSigRes.status, 503, 'Missing WHATSAPP_APP_SECRET must fail closed with 503');
  }

  // 2. Unauthenticated WhatsApp routes MUST return 401
  const unauthThread = await fetch(`${API_BASE}/api/whatsapp/threads/LD-4U-000001`);
  assert.equal(unauthThread.status, 401, 'Unauthenticated thread read must return 401');

  const unauthSend = await fetch(`${API_BASE}/api/whatsapp/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ leadId: 'LD-4U-000001', phone: '+8801000001000', body: 'hi' }),
  });
  assert.equal(unauthSend.status, 401, 'Unauthenticated send must return 401');

  // 3. Role isolation checks (requires demo passwords from .env.demo)
  const ownerPw = (process.env.DEMO_OWNER_PASSWORD || '').trim();
  const counselorPw = (process.env.DEMO_COUNSELOR_PASSWORD || '').trim();
  const agentPw = (process.env.DEMO_AGENT_PASSWORD || '').trim();
  const studentPw = (process.env.DEMO_STUDENT_PASSWORD || '').trim();
  if (!ownerPw || !counselorPw || !agentPw || !studentPw) {
    console.log('Stage 5 unauthenticated/HMAC checks passed. Set .env.demo passwords to run role matrix tests.');
    return;
  }

  const [ownerToken, c1Token, c2Token, agentToken, studentToken] = await Promise.all([
    signInEmulator('owner@example.test', ownerPw),
    signInEmulator('counselor1@example.test', counselorPw),
    signInEmulator('counselor2@example.test', counselorPw),
    signInEmulator('agent.approved@example.test', agentPw),
    signInEmulator('student1@example.test', studentPw),
  ]);

  // Student & Approved Agent MUST be denied (403)
  for (const [label, tok] of [
    ['student', studentToken],
    ['approved agent', agentToken],
  ] as const) {
    const r = await fetch(`${API_BASE}/api/whatsapp/threads/LD-4U-000001`, {
      headers: { Authorization: `Bearer ${tok}` },
    });
    assert.equal(r.status, 403, `${label} must receive 403 on WhatsApp thread read`);
  }

  // Seeded LD-4U-000001 is assigned to counselor1; counselor2 MUST be denied (403)
  const c2Cross = await fetch(`${API_BASE}/api/whatsapp/threads/LD-4U-000001`, {
    headers: { Authorization: `Bearer ${c2Token}` },
  });
  assert.equal(c2Cross.status, 403, 'Counselor B must receive 403 on Counselor A thread');

  const c2CrossSend = await fetch(`${API_BASE}/api/whatsapp/send`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${c2Token}`,
    },
    body: JSON.stringify({
      leadId: 'LD-4U-000001',
      phone: '+8801000001000',
      body: 'Unauthorized cross-counselor message',
    }),
  });
  assert.equal(c2CrossSend.status, 403, 'Counselor B must receive 403 sending on Counselor A lead');

  // Assigned Counselor 1 and Owner can send & read
  const c1Send = await fetch(`${API_BASE}/api/whatsapp/send`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${c1Token}`,
    },
    body: JSON.stringify({
      leadId: 'LD-4U-000001',
      phone: '+8801000001000',
      body: 'Stage 5 integration test message',
    }),
  });
  assert.equal(c1Send.status, 201, 'Assigned Counselor A send must succeed (201)');

  const ownerThread = await fetch(`${API_BASE}/api/whatsapp/threads/LD-4U-000001`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(ownerThread.status, 200, 'Owner must read any lead WhatsApp thread');
  const ownerJson = (await ownerThread.json()) as { messages?: Array<{ counselorUid?: string }> };
  assert.ok(
    (ownerJson.messages || []).length > 0 &&
      (ownerJson.messages || []).every((m) => m.counselorUid !== 'shared'),
    'Persisted WhatsApp messages must never use shared counselorUid'
  );

  console.log('Stage 5 WhatsApp isolation & HMAC tests PASSED.');
}

runStage5Tests().catch((err) => {
  console.error('Stage 5 test failed:', err);
  process.exit(1);
});
