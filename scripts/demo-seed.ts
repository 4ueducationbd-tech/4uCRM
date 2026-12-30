/**
 * Idempotent Firebase Emulator Suite seed script (fake data only — @example.test).
 *
 * SAFETY: Refuses to run unless FIRESTORE_EMULATOR_HOST, FIREBASE_AUTH_EMULATOR_HOST,
 * and FIREBASE_STORAGE_EMULATOR_HOST are set so it can NEVER touch a live project.
 */
import './loadDemoEnv.ts';
import { getAdminAuth, getAdminDb } from '../server/firebaseAdmin.ts';
import { assertSafeDemoEnvironment } from '../server/lib/demoSafety.ts';
import { uploadPrivateKycFile, maskIdentifier } from '../server/lib/kycStorage.ts';
import { generateSampleKycPng } from '../server/lib/samplePng.ts';

function assertEmulatorsOnly() {
  assertSafeDemoEnvironment('scripts/demo-seed.ts', { requireEmulatorHosts: true });
}

function getRequiredPassword(envName: string): string {
  const val = (process.env[envName] || '').trim();
  if (val.length < 6) {
    throw new Error(
      `Missing or short ${envName} in local .env.demo (must be at least 6 characters). Copy .env.example to .env.demo and fill demo passwords.`
    );
  }
  return val;
}

async function upsertAuthUser(params: {
  uid: string;
  email: string;
  password: string;
  displayName: string;
  claims: Record<string, unknown>;
}) {
  const auth = getAdminAuth();
  try {
    await auth.getUser(params.uid);
    await auth.updateUser(params.uid, {
      email: params.email,
      password: params.password,
      displayName: params.displayName,
      emailVerified: true,
    });
  } catch {
    await auth.createUser({
      uid: params.uid,
      email: params.email,
      password: params.password,
      displayName: params.displayName,
      emailVerified: true,
    });
  }
  await auth.setCustomUserClaims(params.uid, params.claims);
}

export async function runDemoSeed() {
  assertEmulatorsOnly();

  const ownerPw = getRequiredPassword('DEMO_OWNER_PASSWORD');
  const counselorPw = getRequiredPassword('DEMO_COUNSELOR_PASSWORD');
  const agentPw = getRequiredPassword('DEMO_AGENT_PASSWORD');
  const studentPw = getRequiredPassword('DEMO_STUDENT_PASSWORD');

  const db = getAdminDb();
  const now = new Date().toISOString();

  // 1. Seed 1 Owner
  const owner = { uid: 'demo-owner', email: 'owner@example.test', displayName: 'Demo Owner (TEST)' };
  await upsertAuthUser({ ...owner, password: ownerPw, claims: { role: 'owner' } });
  await db.collection('admins').doc(owner.uid).set({ uid: owner.uid, role: 'owner' });
  await db.collection('users').doc(owner.uid).set({
    uid: owner.uid,
    displayName: owner.displayName,
    email: owner.email,
    role: 'owner',
    active: true,
    preferredLanguage: 'en',
    createdAt: now,
    updatedAt: now,
  });

  // 2. Seed 3 Counselors
  const counselors = [
    { uid: 'demo-counselor-1', email: 'counselor1@example.test', displayName: 'Nadia Rahman (Counselor 1)' },
    { uid: 'demo-counselor-2', email: 'counselor2@example.test', displayName: 'Tariq Hasan (Counselor 2)' },
    { uid: 'demo-counselor-3', email: 'counselor3@example.test', displayName: 'Farhana Islam (Counselor 3)' },
  ];
  for (const c of counselors) {
    await upsertAuthUser({ ...c, password: counselorPw, claims: { role: 'counselor' } });
    await db.collection('users').doc(c.uid).set({
      uid: c.uid,
      displayName: c.displayName,
      email: c.email,
      role: 'counselor',
      active: true,
      preferredLanguage: 'en',
      createdAt: now,
      updatedAt: now,
    });
  }

  // 3. Seed 3 Agents (pending, approved, rejected) + SAMPLE PNG KYC files in private Storage emulator
  const sampleNidPng = generateSampleKycPng('SAMPLE NID', 'blue');
  const sampleTradePng = generateSampleKycPng('SAMPLE TRADE', 'orange');

  const agents = [
    {
      uid: 'demo-agent-pending',
      memberCode: '4U-A-000001',
      email: 'agent.pending@example.test',
      fullName: 'Rafi Ahmed (Sample)',
      agencyName: 'BridgePath Edu Sample',
      agentType: 'company' as const,
      status: 'pending' as const,
      nidNumber: '19901234567890001',
      tradeLicenseNumber: 'TRAD-DEMO-2026-001',
      phone: '+8801000000101',
      reviewNote: '',
    },
    {
      uid: 'demo-agent-approved',
      memberCode: '4U-A-000002',
      email: 'agent.approved@example.test',
      fullName: 'Sadia Karim (Sample)',
      agencyName: 'Horizon Study Sample',
      agentType: 'company' as const,
      status: 'approved' as const,
      nidNumber: '19911234567890002',
      tradeLicenseNumber: 'TRAD-DEMO-2026-002',
      phone: '+8801000000102',
      reviewNote: 'Verified sample KYC documents.',
    },
    {
      uid: 'demo-agent-rejected',
      memberCode: '4U-A-000003',
      email: 'agent.rejected@example.test',
      fullName: 'Kamal Hossain (Sample)',
      agencyName: 'Kamal Solo Sample',
      agentType: 'individual' as const,
      status: 'rejected' as const,
      nidNumber: '19921234567890003',
      tradeLicenseNumber: '',
      phone: '+8801000000103',
      reviewNote: 'Sample blurry document — resubmission requested.',
    },
  ];

  for (const ag of agents) {
    await upsertAuthUser({
      uid: ag.uid,
      email: ag.email,
      password: agentPw,
      displayName: ag.fullName,
      claims: { role: 'agent', agentStatus: ag.status },
    });

    const nidUpload = await uploadPrivateKycFile({
      uid: ag.uid,
      docType: 'nid',
      buffer: sampleNidPng,
      originalName: `${ag.uid}-sample-nid.png`,
    });
    const tradeUpload =
      ag.agentType === 'company'
        ? await uploadPrivateKycFile({
            uid: ag.uid,
            docType: 'tradeLicense',
            buffer: sampleTradePng,
            originalName: `${ag.uid}-sample-trade.png`,
          })
        : null;

    await db.collection('agents').doc(ag.uid).set({
      uid: ag.uid,
      memberCode: ag.memberCode,
      fullName: ag.fullName,
      agencyName: ag.agencyName,
      email: ag.email,
      phone: ag.phone,
      address: 'Sample Road, Demo City',
      agentType: ag.agentType,
      status: ag.status,
      nidNumber: ag.nidNumber,
      nidMasked: maskIdentifier(ag.nidNumber),
      tradeLicenseNumber: ag.tradeLicenseNumber,
      tradeLicenseMasked: maskIdentifier(ag.tradeLicenseNumber),
      kycFiles: {
        nid: nidUpload,
        ...(tradeUpload ? { tradeLicense: tradeUpload } : {}),
      },
      consentAcceptedAt: now,
      reviewNote: ag.reviewNote,
      createdAt: now,
      updatedAt: now,
    });

    await db.collection('users').doc(ag.uid).set({
      uid: ag.uid,
      displayName: ag.fullName,
      email: ag.email,
      role: 'agent',
      active: ag.status === 'approved',
      agentStatus: ag.status,
      agentType: ag.agentType,
      memberCode: ag.memberCode,
      preferredLanguage: 'en',
      createdAt: now,
      updatedAt: now,
    });
  }

  // 4. Seed 5 Students
  const students = [1, 2, 3, 4, 5].map((n) => ({
    uid: `demo-student-${n}`,
    memberCode: `4U-S-${String(n).padStart(6, '0')}`,
    email: `student${n}@example.test`,
    displayName: `Demo Student ${n}`,
  }));
  for (const s of students) {
    await upsertAuthUser({ ...s, password: studentPw, claims: { role: 'student' } });
    await db.collection('users').doc(s.uid).set({
      uid: s.uid,
      displayName: s.displayName,
      email: s.email,
      role: 'student',
      active: true,
      memberCode: s.memberCode,
      preferredLanguage: nLang(s.memberCode),
      createdAt: now,
      updatedAt: now,
    });
  }

  // 5. Seed 20 Leads across all 7 stages, sources, countries, and counselors
  const stages = [
    'New Application',
    'File Submitted',
    'LOE Released / Offer Letter',
    'Visa Submission',
    'SEV (Single Entry Visa) Submission',
    'Flight Booking',
    'Fly to MY',
  ] as const;
  const sources = ['Website Form', 'AI Web Chat', 'WhatsApp', 'Meta Ad'] as const;
  const countries = ['Malaysia', 'Turkey', 'Cyprus'] as const;
  const degrees = ['Foundation', 'Diploma', 'Bachelor', 'Master', 'PhD'] as const;
  const fields = ['Computer Science & AI', 'Business Management', 'Engineering', 'Healthcare', 'Architecture'];
  const sampleNames = [
    'Arafat Demo', 'Mehedi Demo', 'Nusrat Demo', 'Sami Demo', 'Tania Demo',
    'Imran Demo', 'Lamia Demo', 'Fahim Demo', 'Raisa Demo', 'Nabil Demo',
    'Jannat Demo', 'Shakib Demo', 'Toma Demo', 'Reza Demo', 'Mitu Demo',
    'Arman Demo', 'Prity Demo', 'Sajib Demo', 'Nabila Demo', 'Zahin Demo',
  ];

  const qualifications = ['HSC (Science)', 'A-Levels', 'Bachelor of Science', 'O-Levels', 'Diploma in IT'];
  const studyGaps = ['None', '1 year', 'None', '2 years', '6 months'];
  const intakeMonthOptions = ['September 2026', 'February 2027', 'May 2027'];
  const nationalities = ['Bangladeshi', 'Bangladeshi', 'Bangladeshi', 'Indian', 'Pakistani'];

  for (let i = 0; i < 20; i += 1) {
    const id = `LD-4U-${String(i + 1).padStart(6, '0')}`;
    const stage = stages[i % stages.length];
    const leadStatus =
      stage === 'Fly to MY' ? 'Fly' : i % 6 === 4 ? 'Need Followup' : i % 9 === 8 ? 'Lost' : 'Ongoing process';
    const assignee = i % 4 === 3 ? null : counselors[i % counselors.length];
    const ownerStudent = students[i % students.length];
    const isAgentSubmitted = i % 5 === 0;
    const country = countries[i % countries.length];
    const budget = 3500 + (i % 6) * 1200;
    const createdAt = new Date(Date.now() - (20 - i) * 86400_000).toISOString();
    const fakePassport = `TEST${String(10000 + i)}`;
    const intakeLabel = intakeMonthOptions[i % intakeMonthOptions.length];

    await db.collection('leads').doc(id).set({
      id,
      tenant_id: '4u-education-bd',
      ownerUid: isAgentSubmitted ? 'demo-agent-approved' : ownerStudent.uid,
      owner_email: isAgentSubmitted ? 'agent.approved@example.test' : ownerStudent.email,
      ...(isAgentSubmitted ? { agent_uid: 'demo-agent-approved', agent_id: '4U-A-000002' } : {}),
      student_id: ownerStudent.memberCode,
      full_name: sampleNames[i],
      whatsapp: `+880100000${String(1000 + i)}`,
      email: `lead${i + 1}@example.test`,
      city: i % 2 === 0 ? 'Khulna' : 'Dhaka',
      nationality: nationalities[i % nationalities.length],
      highest_qualification: qualifications[i % qualifications.length],
      study_gap: studyGaps[i % studyGaps.length],
      passport_masked: `*****${fakePassport.slice(-4)}`,
      target_country: country,
      degree_level: degrees[i % degrees.length],
      gpa: Number((3.0 + (i % 10) * 0.18).toFixed(2)),
      gpa_scale: '5.0',
      english_status: i % 3 === 0 ? 'IELTS Taken' : 'IELTS Equivalent',
      budget_usd: budget,
      target_intake: intakeLabel,
      intake_months: intakeLabel.split(' ')[0],
      intake_year: intakeLabel.split(' ')[1],
      preferred_field: fields[i % fields.length],
      counseling_mode: i % 2 === 0 ? 'Khulna Office Visit' : 'Online WhatsApp Consultation',
      preferred_language: i % 3 === 1 ? 'bn' : 'en',
      utm_source: sources[i % sources.length].toLowerCase().replace(/\s+/g, '_'),
      utm_campaign: 'demo_campaign_2026',
      source: sources[i % sources.length],
      score: 62 + (i % 35),
      score_breakdown: {
        academicFit: 20 + (i % 10),
        financialReadiness: 18 + (i % 8),
        intakeUrgency: 14,
        engagementVelocity: 10 + (i % 7),
        total: 62 + (i % 35),
      },
      temperature: i % 3 === 0 ? 'Hot' : i % 3 === 1 ? 'Warm' : 'Cold',
      lead_stage: stage,
      lead_status: leadStatus,
      recommended_universities: [],
      assignedTo: assignee ? assignee.uid : 'unassigned',
      assignedToName: assignee ? assignee.displayName : 'Unassigned',
      notes: `DEMO test record #${i + 1} (${country}). No real personal data.`,
      created_at: createdAt,
      updated_at: now,
    });

    await db.collection('leads').doc(id).collection('private').doc('pii').set({
      leadId: id,
      passport_no: fakePassport,
      updatedAt: now,
      updatedBy: owner.uid,
    });
  }

  // 6. Seed 4 Audit Entries
  const auditEntries = [
    {
      id: 'AUD-DEMO-001',
      action: 'LEAD_CREATE',
      byUid: owner.uid,
      byEmail: owner.email,
      targetId: 'LD-4U-000001',
      summary: 'Seeded initial demo lead records.',
      createdAt: now,
    },
    {
      id: 'AUD-DEMO-002',
      action: 'AGENT_REGISTER',
      byUid: 'demo-agent-pending',
      byEmail: 'agent.pending@example.test',
      targetId: 'demo-agent-pending',
      summary: 'Sample partner agent application submitted (4U-A-000001).',
      createdAt: now,
    },
    {
      id: 'AUD-DEMO-003',
      action: 'AGENT_DECISION',
      byUid: owner.uid,
      byEmail: owner.email,
      targetId: 'demo-agent-approved',
      summary: 'Approved demo partner agent 4U-A-000002.',
      createdAt: now,
    },
    {
      id: 'AUD-DEMO-004',
      action: 'AGENT_DECISION',
      byUid: owner.uid,
      byEmail: owner.email,
      targetId: 'demo-agent-rejected',
      summary: 'Rejected demo partner agent 4U-A-000003: Sample blurry document — resubmission requested.',
      createdAt: now,
    },
  ];
  for (const entry of auditEntries) {
    await db.collection('auditLogs').doc(entry.id).set(entry);
  }

  // 7. Sync sequential counters
  await db.collection('counters').doc('students').set({ value: students.length, updatedAt: now });
  await db.collection('counters').doc('agents').set({ value: agents.length, updatedAt: now });
  await db.collection('counters').doc('leads').set({ value: 20, updatedAt: now });

  console.log(
    'Demo seed complete: 1 owner, 3 counselors, 3 agents (with SAMPLE KYC PNGs), 5 students, 20 leads, 3 audit entries.'
  );
}

function nLang(memberCode: string): 'en' | 'bn' {
  return memberCode.endsWith('2') ? 'bn' : 'en';
}

if (typeof process !== 'undefined' && process.argv[1]?.includes('demo-seed')) {
  runDemoSeed().catch((err) => {
    console.error('demo-seed failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
