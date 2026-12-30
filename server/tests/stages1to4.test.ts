/**
 * Stages 1-4 API Integration Test Suite (against local Firebase Emulators + running server.ts).
 *
 * Run locally after starting emulators + demo:seed + server (DEMO_MODE=true):
 *   npx tsx server/tests/stages1to4.test.ts
 */
import assert from 'node:assert/strict';
import '../../scripts/loadDemoEnv.ts';

const API_BASE = process.env.TEST_API_BASE || 'http://127.0.0.1:3000';
const AUTH_EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST || '127.0.0.1:9099';

async function signInEmulator(email: string, password: string): Promise<string> {
  const url = `http://${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  if (!resp.ok) {
    throw new Error(`Emulator sign-in failed for ${email}: ${resp.status}`);
  }
  const data = (await resp.json()) as { idToken: string };
  return data.idToken;
}

async function runTests() {
  const ownerToken = await signInEmulator('owner@example.test', process.env.DEMO_OWNER_PASSWORD || '');
  const counselorToken = await signInEmulator('counselor1@example.test', process.env.DEMO_COUNSELOR_PASSWORD || '');
  const pendingAgentToken = await signInEmulator('agent.pending@example.test', process.env.DEMO_AGENT_PASSWORD || '');
  const approvedAgentToken = await signInEmulator('agent.approved@example.test', process.env.DEMO_AGENT_PASSWORD || '');
  const studentToken = await signInEmulator('student1@example.test', process.env.DEMO_STUDENT_PASSWORD || '');

  // Stage 1: /api/auth/me rejects unauthenticated, returns custom claim role for authenticated
  assert.equal((await fetch(`${API_BASE}/api/auth/me`)).status, 401);
  const meOwner = await (await fetch(`${API_BASE}/api/auth/me`, { headers: { Authorization: `Bearer ${ownerToken}` } })).json();
  assert.equal(meOwner.user.role, 'owner');

  // Stage 3: /api/admin/agents strictly owner-only with masked NID
  assert.equal((await fetch(`${API_BASE}/api/admin/agents`)).status, 401);
  assert.equal((await fetch(`${API_BASE}/api/admin/agents`, { headers: { Authorization: `Bearer ${studentToken}` } })).status, 403);
  assert.equal((await fetch(`${API_BASE}/api/admin/agents`, { headers: { Authorization: `Bearer ${counselorToken}` } })).status, 403);
  assert.equal((await fetch(`${API_BASE}/api/admin/agents`, { headers: { Authorization: `Bearer ${approvedAgentToken}` } })).status, 403);

  const adminAgentsRes = await fetch(`${API_BASE}/api/admin/agents`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(adminAgentsRes.status, 200);
  const adminAgentsJson = (await adminAgentsRes.json()) as { agents: Array<{ uid: string; nidMasked: string; nidNumber?: string }> };
  assert.ok(adminAgentsJson.agents.length >= 3);
  assert.equal(adminAgentsJson.agents[0].nidNumber, undefined); // Raw NID never returned in list view

  // Stage 3: Owner can download private KYC SAMPLE PNG & non-owner is denied
  assert.equal(
    (await fetch(`${API_BASE}/api/admin/agents/demo-agent-pending/kyc/nid/file`, {
      headers: { Authorization: `Bearer ${counselorToken}` },
    })).status,
    403
  );
  const kycResp = await fetch(`${API_BASE}/api/admin/agents/demo-agent-pending/kyc/nid/file`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(kycResp.status, 200);
  assert.equal(kycResp.headers.get('content-type'), 'image/png');

  // Stage 4: Pending agent blocked from /api/leads; approved agent, student, counselor, owner scoped
  assert.equal(
    (await fetch(`${API_BASE}/api/leads`, { headers: { Authorization: `Bearer ${pendingAgentToken}` } })).status,
    403
  );
  const ownerLeads = (await (await fetch(`${API_BASE}/api/leads`, { headers: { Authorization: `Bearer ${ownerToken}` } })).json()).leads as unknown[];
  const studentLeads = (await (await fetch(`${API_BASE}/api/leads`, { headers: { Authorization: `Bearer ${studentToken}` } })).json()).leads as unknown[];
  assert.ok(ownerLeads.length >= 20);
  assert.ok(studentLeads.length < ownerLeads.length);

  // Stage 3: Logged NID/trade license reveal (forbidden for counselor, audited for owner)
  assert.equal(
    (await fetch(`${API_BASE}/api/admin/agents/demo-agent-pending/kyc/reveal`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${counselorToken}` },
    })).status,
    403
  );
  const revealRes = await fetch(`${API_BASE}/api/admin/agents/demo-agent-pending/kyc/reveal`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(revealRes.status, 200);
  const revealJson = (await revealRes.json()) as { nidNumber: string; tradeLicenseNumber: string };
  assert.equal(revealJson.nidNumber, '19901234567890001');
  assert.equal(revealJson.tradeLicenseNumber, 'TRAD-DEMO-2026-001');

  // Stage 3: Reject decision REQUIRES a reason (>= 5 chars)
  const badRejectRes = await fetch(`${API_BASE}/api/admin/agents/demo-agent-pending/decision`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${ownerToken}`,
    },
    body: JSON.stringify({ decision: 'rejected', note: '' }),
  });
  assert.equal(badRejectRes.status, 400);

  // Stage 3: Audit logs recorded (including KYC_VIEW and AGENT_KYC_REVEAL)
  const auditResp = await fetch(`${API_BASE}/api/admin/audit-logs`, {
    headers: { Authorization: `Bearer ${ownerToken}` },
  });
  assert.equal(auditResp.status, 200);
  const auditLogs = (await auditResp.json()).logs as Array<{ action: string }>;
  assert.ok(auditLogs.some((l) => l.action === 'KYC_VIEW'));
  assert.ok(auditLogs.some((l) => l.action === 'AGENT_KYC_REVEAL'));

  console.log('All Stages 1-4 emulator API checks PASSED.');
}

runTests().catch((err) => {
  console.error('Stages 1-4 API test failure:', err);
  process.exit(1);
});
