/**
 * 4U Education Firestore Security Rules Emulator Test Suite (Phase 1 — Part A)
 *
 * Covers all 7 roles + edge cases across every collection:
 *  1. Logged-out (unauthenticated)
 *  2. No-role user (unverified & verified Google sign-in without profile/admin doc)
 *  3. Student (isolated to own leads only; denied activities, WhatsApp, private PII, settings, auditLogs, agents)
 *  4. Pending agent (role: 'agent', active: false, agentStatus: 'pending' — zero client CRM or /agents access)
 *  5. Approved agent (role: 'agent', active: true, agentStatus: 'approved' — zero client CRM or /agents access until Part B API)
 *  6. Counselor A & Counselor B (isolated per-counselor WhatsApp threads, private PII only on own assigned lead,
 *     denied other counselor's leads/activities, denied Fly-stage edits, denied /admins owner elevation, denied /agents)
 *  7. Owner (/admins/{uid} with role == 'owner' — hardcoded email alone no longer passes isOwner(); denied /agents on client SDK)
 *
 * Prerequisites to run locally:
 *  - Java 21+ (e.g., Eclipse Temurin JDK 21)
 *  - Firebase CLI (`firebase` 15+)
 *
 * Command:
 *   firebase emulators:exec --only firestore "npx tsx firestore.rules.test.ts"
 */
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

export const RULES_TEST_MANIFEST = [
  // Public Zone
  '01_public_universities_read_unauth_ALLOW',
  '02_public_programs_list_unauth_ALLOW',
  '03_public_blog_read_unauth_ALLOW',
  '04_public_faqs_read_unauth_ALLOW',
  '05_public_universities_write_owner_DENY',
  '06_public_programs_delete_owner_DENY',

  // /admins & isOwner() hardening (email-only bypass removed)
  '07_admins_counselor_role_cannot_pass_isOwner_auditLogs_DENY',
  '08_admins_counselor_role_cannot_list_all_leads_DENY',
  '09_admins_hardcoded_email_without_admin_doc_DENY',
  '10_admins_owner_role_can_list_auditLogs_ALLOW',

  // /users self-signup isolation & anti-escalation
  '11_users_student_self_create_valid_ALLOW',
  '12_users_self_create_as_counselor_DENY',
  '13_users_self_create_as_agent_DENY',
  '14_users_student_self_escalate_role_DENY',
  '15_users_pending_agent_self_escalate_role_DENY',
  '16_users_approved_agent_self_escalate_status_DENY',
  '17_users_counselor_read_other_user_DENY',
  '18_users_owner_promote_counselor_ALLOW',

  // /agents deny-all across all 7 roles
  '19_agents_logged_out_get_DENY',
  '20_agents_no_role_get_DENY',
  '21_agents_student_get_DENY',
  '22_agents_pending_agent_get_and_create_DENY',
  '23_agents_approved_agent_get_and_update_DENY',
  '24_agents_counselor_get_and_list_DENY',
  '25_agents_owner_get_list_create_update_delete_DENY',
  '26_agents_subcollection_owner_get_DENY',

  // /leads role matrix & raw passport rejection
  '27_leads_logged_out_read_DENY',
  '28_leads_logged_out_list_DENY',
  '29_leads_unverified_google_user_read_DENY',
  '30_leads_no_role_google_user_list_all_DENY',
  '31_leads_student_create_own_new_application_ALLOW',
  '32_leads_student_create_with_raw_passport_no_DENY',
  '33_leads_student_read_own_lead_ALLOW',
  '34_leads_student_read_other_student_lead_DENY',
  '35_leads_pending_agent_get_list_create_DENY',
  '36_leads_approved_agent_get_list_create_DENY',
  '37_leads_counselorA_read_assigned_lead_ALLOW',
  '38_leads_counselorA_read_unassigned_lead_ALLOW',
  '39_leads_counselorA_read_counselorB_lead_DENY',
  '40_leads_counselorA_update_fly_stage_lead_DENY',
  '41_leads_counselorA_delete_lead_DENY',
  '42_leads_owner_read_all_and_delete_ALLOW',

  // /leads/{leadId}/private/pii (Passport isolation)
  '43_pii_logged_out_get_DENY',
  '44_pii_student_get_own_lead_pii_DENY',
  '45_pii_pending_agent_get_DENY',
  '46_pii_approved_agent_get_DENY',
  '47_pii_counselorA_get_unassigned_lead_pii_DENY',
  '48_pii_counselorB_get_counselorA_lead_pii_DENY',
  '49_pii_owner_list_collection_DENY',
  '50_pii_counselorA_get_and_set_own_assigned_lead_ALLOW',
  '51_pii_owner_get_and_set_any_lead_ALLOW',

  // /leads/{leadId}/activities (Staff-only immutable timeline)
  '52_activities_student_get_own_lead_activity_DENY',
  '53_activities_student_list_own_lead_activities_DENY',
  '54_activities_approved_agent_get_DENY',
  '55_activities_counselorA_get_counselorB_lead_activity_DENY',
  '56_activities_counselorA_create_and_read_own_lead_activity_ALLOW',
  '57_activities_owner_update_immutable_activity_DENY',

  // /whatsapp_messages (Per-counselor isolated threads; no 'shared')
  '58_whatsapp_logged_out_read_DENY',
  '59_whatsapp_student_read_DENY',
  '60_whatsapp_pending_agent_read_DENY',
  '61_whatsapp_approved_agent_read_DENY',
  '62_whatsapp_counselorB_read_counselorA_thread_DENY',
  '63_whatsapp_counselorA_create_shared_thread_DENY',
  '64_whatsapp_counselorA_create_for_unassigned_lead_DENY',
  '65_whatsapp_counselorA_create_and_read_own_assigned_thread_ALLOW',
  '66_whatsapp_owner_list_all_threads_ALLOW',
  '67_whatsapp_owner_update_or_delete_DENY',

  // /auditLogs & /settings & default deny
  '68_auditLogs_counselor_read_DENY',
  '69_auditLogs_approved_agent_read_and_create_DENY',
  '70_auditLogs_forged_byUid_create_DENY',
  '71_auditLogs_counselor_valid_create_ALLOW',
  '72_auditLogs_owner_update_or_delete_DENY',
  '73_settings_student_read_DENY',
  '74_settings_pending_agent_read_DENY',
  '75_settings_approved_agent_read_DENY',
  '76_settings_counselor_get_ALLOW_and_write_DENY',
  '77_settings_owner_write_ALLOW',
  '78_unmapped_collection_owner_DENY',
] as const;

function makeLeadDoc(overrides: Record<string, unknown> = {}) {
  const now = '2026-12-14T08:00:00.000Z';
  return {
    id: 'LD-4U-101',
    ownerUid: 'student-1',
    full_name: 'Tanvir Ahmed',
    whatsapp: '+8801711234567',
    target_country: 'Malaysia',
    degree_level: 'Bachelor',
    gpa: 4.5,
    gpa_scale: '5.0',
    english_status: 'IELTS Equivalent',
    budget_usd: 6000,
    target_intake: 'September 2026',
    preferred_field: 'Computer Science & AI',
    counseling_mode: 'Khulna Office Visit',
    preferred_language: 'en',
    source: 'Website Eligibility Form',
    score: 85,
    temperature: 'Hot',
    lead_stage: 'New Application',
    lead_status: 'Ongoing process',
    recommended_universities: [],
    assignedTo: 'unassigned',
    created_at: now,
    updated_at: now,
    ...overrides,
  };
}

async function runEmulatorRulesTests() {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rulesText = fs.readFileSync(rulesPath, 'utf8');

  const { initializeTestEnvironment, assertFails, assertSucceeds } = await import(
    '@firebase/rules-unit-testing'
  );
  const { doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, collection, query, where } =
    await import('firebase/firestore');

  const hostPort = (process.env.FIRESTORE_EMULATOR_HOST || '127.0.0.1:8080').split(':');
  const testEnv = await initializeTestEnvironment({
    projectId: 'demo-4u-education',
    firestore: {
      rules: rulesText,
      host: hostPort[0] || '127.0.0.1',
      port: Number(hostPort[1] || 8080),
    },
  });

  try {
    const now = '2026-12-14T08:00:00.000Z';

    // Seed baseline records bypassing security rules
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();

      // Public catalog docs
      await setDoc(doc(adminDb, 'universities', 'msu'), { id: 'msu', name: 'MSU Malaysia' });
      await setDoc(doc(adminDb, 'programs', 'p1'), { id: 'p1', title: 'BSc Computer Science' });
      await setDoc(doc(adminDb, 'blog', 'post-1'), { id: 'post-1', title: 'Malaysia Visa Guide' });
      await setDoc(doc(adminDb, 'faqs', 'faq-1'), { id: 'faq-1', question: 'What English proof is accepted?' });

      // /admins docs: owner-2 has role 'owner'; counselor-a has role 'counselor' (must NOT pass isOwner)
      await setDoc(doc(adminDb, 'admins', 'owner-2'), { uid: 'owner-2', role: 'owner' });
      await setDoc(doc(adminDb, 'admins', 'counselor-a'), { uid: 'counselor-a', role: 'counselor' });

      // /users profiles (counselors, student, pending agent, approved agent)
      await setDoc(doc(adminDb, 'users', 'counselor-a'), {
        uid: 'counselor-a',
        displayName: 'Counselor A',
        email: 'counselor.a@4ueducation.com',
        role: 'counselor',
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'users', 'counselor-b'), {
        uid: 'counselor-b',
        displayName: 'Counselor B',
        email: 'counselor.b@4ueducation.com',
        role: 'counselor',
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'users', 'student-1'), {
        uid: 'student-1',
        displayName: 'Student One',
        email: 'student1@example.com',
        role: 'student',
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'users', 'agent-pending'), {
        uid: 'agent-pending',
        displayName: 'Pending Partner Agency',
        email: 'pending.agent@example.com',
        role: 'agent',
        active: false,
        agentStatus: 'pending',
        agentType: 'company',
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'users', 'agent-approved'), {
        uid: 'agent-approved',
        displayName: 'Approved Partner Agency',
        email: 'approved.agent@example.com',
        role: 'agent',
        active: true,
        agentStatus: 'approved',
        agentType: 'company',
        createdAt: now,
        updatedAt: now,
      });

      // /agents records (must remain strictly deny-all on client SDK in Part A)
      await setDoc(doc(adminDb, 'agents', 'agent-pending'), {
        uid: 'agent-pending',
        agencyName: 'Pending Partner Agency',
        status: 'pending',
        nidNumber: 'TEST-NID-0001',
        tradeLicense: 'TEST-TL-0001',
      });
      await setDoc(doc(adminDb, 'agents', 'agent-pending', 'kyc', 'docs'), {
        nidFrontPath: 'agents/agent-pending/nid-front.png',
      });

      // Leads across ownership & assignment scenarios
      await setDoc(
        doc(adminDb, 'leads', 'LD-ASSIGNED-A'),
        makeLeadDoc({
          id: 'LD-ASSIGNED-A',
          ownerUid: 'student-1',
          assignedTo: 'counselor-a',
          passport_masked: '*****5678',
        })
      );
      await setDoc(
        doc(adminDb, 'leads', 'LD-ASSIGNED-B'),
        makeLeadDoc({
          id: 'LD-ASSIGNED-B',
          ownerUid: 'student-2',
          assignedTo: 'counselor-b',
          passport_masked: '*****9999',
        })
      );
      await setDoc(
        doc(adminDb, 'leads', 'LD-UNASSIGNED'),
        makeLeadDoc({
          id: 'LD-UNASSIGNED',
          ownerUid: 'student-2',
          assignedTo: 'unassigned',
        })
      );
      await setDoc(
        doc(adminDb, 'leads', 'LD-OWNED-BY-APPROVED-AGENT'),
        makeLeadDoc({
          id: 'LD-OWNED-BY-APPROVED-AGENT',
          ownerUid: 'agent-approved',
          assignedTo: 'unassigned',
        })
      );
      await setDoc(
        doc(adminDb, 'leads', 'LD-FLY-A'),
        makeLeadDoc({
          id: 'LD-FLY-A',
          ownerUid: 'student-1',
          assignedTo: 'counselor-a',
          lead_stage: 'Fly to MY',
          lead_status: 'Fly',
        })
      );

      // Private PII subcollection docs
      await setDoc(doc(adminDb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii'), {
        leadId: 'LD-ASSIGNED-A',
        passport_no: 'A12345678',
        updatedAt: now,
        updatedBy: 'owner-2',
      });
      await setDoc(doc(adminDb, 'leads', 'LD-UNASSIGNED', 'private', 'pii'), {
        leadId: 'LD-UNASSIGNED',
        passport_no: 'B87654321',
        updatedAt: now,
        updatedBy: 'owner-2',
      });

      // Staff-only activities
      await setDoc(doc(adminDb, 'leads', 'LD-ASSIGNED-A', 'activities', 'ACT-A1'), {
        id: 'ACT-A1',
        leadId: 'LD-ASSIGNED-A',
        type: 'note',
        text: 'Internal counselor review: verified HSC transcript.',
        byUid: 'counselor-a',
        byName: 'Counselor A',
        createdAt: now,
      });
      await setDoc(doc(adminDb, 'leads', 'LD-ASSIGNED-B', 'activities', 'ACT-B1'), {
        id: 'ACT-B1',
        leadId: 'LD-ASSIGNED-B',
        type: 'call',
        text: 'Called student B about EMGS.',
        byUid: 'counselor-b',
        byName: 'Counselor B',
        createdAt: now,
      });

      // Isolated WhatsApp thread messages
      await setDoc(doc(adminDb, 'whatsapp_messages', 'WA-A1'), {
        id: 'WA-A1',
        leadId: 'LD-ASSIGNED-A',
        phone: '+8801711234567',
        sender: 'counselor',
        body: 'Hi Tanvir, your offer letter is ready.',
        counselorUid: 'counselor-a',
        counselorName: 'Counselor A',
        byUid: 'counselor-a',
        deliveryStatus: 'sent',
        timestamp: now,
      });

      // Audit logs & Settings
      await setDoc(doc(adminDb, 'auditLogs', 'AUD-1'), {
        id: 'AUD-1',
        action: 'LEAD_CREATE',
        byUid: 'owner-2',
        byEmail: 'co-owner@4ueducation.com',
        targetId: 'LD-ASSIGNED-A',
        summary: 'Seed audit record',
        createdAt: now,
      });
      await setDoc(doc(adminDb, 'settings', 'crm'), {
        id: 'crm',
        updatedBy: 'owner-2',
        updatedAt: now,
        defaultOffice: 'Khulna',
      });
    });

    // Contexts covering all 7 roles + edge cases
    const anonDb = testEnv.unauthenticatedContext().firestore();
    const unverifiedDb = testEnv
      .authenticatedContext('unverified-1', { email: 'unverified@example.com', email_verified: false })
      .firestore();
    const noRoleDb = testEnv
      .authenticatedContext('norole-1', { email: 'newgoogle@example.com', email_verified: true })
      .firestore();
    const studentDb = testEnv
      .authenticatedContext('student-1', { email: 'student1@example.com', email_verified: true })
      .firestore();
    const pendingAgentDb = testEnv
      .authenticatedContext('agent-pending', { email: 'pending.agent@example.com', email_verified: true })
      .firestore();
    const approvedAgentDb = testEnv
      .authenticatedContext('agent-approved', { email: 'approved.agent@example.com', email_verified: true })
      .firestore();
    const counselorADb = testEnv
      .authenticatedContext('counselor-a', { email: 'counselor.a@4ueducation.com', email_verified: true })
      .firestore();
    const counselorBDb = testEnv
      .authenticatedContext('counselor-b', { email: 'counselor.b@4ueducation.com', email_verified: true })
      .firestore();
    const emailOnlyNoAdminDocDb = testEnv
      .authenticatedContext('legacy-email-only', { email: '4ueducationbd@gmail.com', email_verified: true })
      .firestore();
    const ownerDb = testEnv
      .authenticatedContext('owner-2', { email: 'co-owner@4ueducation.com', email_verified: true })
      .firestore();

    // --- 01-06: Public Zone ---
    await assertSucceeds(getDoc(doc(anonDb, 'universities', 'msu')));
    await assertSucceeds(getDocs(collection(anonDb, 'programs')));
    await assertSucceeds(getDoc(doc(anonDb, 'blog', 'post-1')));
    await assertSucceeds(getDoc(doc(anonDb, 'faqs', 'faq-1')));
    await assertFails(setDoc(doc(ownerDb, 'universities', 'fake'), { id: 'fake' }));
    await assertFails(deleteDoc(doc(ownerDb, 'programs', 'p1')));

    // --- 07-10: /admins & isOwner() role == 'owner' check (email-only bypass removed) ---
    await assertFails(getDocs(collection(counselorADb, 'auditLogs')));
    await assertFails(getDocs(collection(counselorADb, 'leads')));
    await assertFails(getDocs(collection(emailOnlyNoAdminDocDb, 'auditLogs')));
    await assertSucceeds(getDocs(collection(ownerDb, 'auditLogs')));

    // --- 11-18: /users self-registration & anti-escalation ---
    await assertSucceeds(
      setDoc(doc(noRoleDb, 'users', 'norole-1'), {
        uid: 'norole-1',
        displayName: 'New Student',
        email: 'newgoogle@example.com',
        role: 'student',
        active: true,
        createdAt: now,
        updatedAt: now,
      })
    );
    await assertFails(
      setDoc(
        doc(testEnv.authenticatedContext('attacker-1', { email: 'a@b.com', email_verified: true }).firestore(), 'users', 'attacker-1'),
        {
          uid: 'attacker-1',
          displayName: 'Attacker',
          email: 'a@b.com',
          role: 'counselor',
          active: true,
          createdAt: now,
          updatedAt: now,
        }
      )
    );
    await assertFails(
      setDoc(
        doc(testEnv.authenticatedContext('attacker-agent', { email: 'ag@b.com', email_verified: true }).firestore(), 'users', 'attacker-agent'),
        {
          uid: 'attacker-agent',
          displayName: 'Attacker Agent',
          email: 'ag@b.com',
          role: 'agent',
          active: false,
          agentStatus: 'pending',
          agentType: 'company',
          createdAt: now,
          updatedAt: now,
        }
      )
    );
    await assertFails(updateDoc(doc(studentDb, 'users', 'student-1'), { role: 'owner', updatedAt: now }));
    await assertFails(updateDoc(doc(pendingAgentDb, 'users', 'agent-pending'), { role: 'counselor', updatedAt: now }));
    await assertFails(
      updateDoc(doc(approvedAgentDb, 'users', 'agent-approved'), { active: true, agentStatus: 'approved', role: 'owner', updatedAt: now })
    );
    await assertFails(getDoc(doc(counselorADb, 'users', 'counselor-b')));
    await assertSucceeds(updateDoc(doc(ownerDb, 'users', 'norole-1'), { role: 'counselor', updatedAt: now }));

    // --- 19-26: /agents strictly deny-all on client SDK across all 7 roles ---
    await assertFails(getDoc(doc(anonDb, 'agents', 'agent-pending')));
    await assertFails(getDoc(doc(noRoleDb, 'agents', 'agent-pending')));
    await assertFails(getDoc(doc(studentDb, 'agents', 'agent-pending')));
    await assertFails(getDoc(doc(pendingAgentDb, 'agents', 'agent-pending')));
    await assertFails(setDoc(doc(pendingAgentDb, 'agents', 'agent-new'), { status: 'approved' }));
    await assertFails(getDoc(doc(approvedAgentDb, 'agents', 'agent-pending')));
    await assertFails(updateDoc(doc(approvedAgentDb, 'agents', 'agent-pending'), { status: 'approved' }));
    await assertFails(getDoc(doc(counselorADb, 'agents', 'agent-pending')));
    await assertFails(getDocs(collection(counselorADb, 'agents')));
    await assertFails(getDoc(doc(ownerDb, 'agents', 'agent-pending')));
    await assertFails(getDocs(collection(ownerDb, 'agents')));
    await assertFails(setDoc(doc(ownerDb, 'agents', 'agent-new'), { status: 'pending' }));
    await assertFails(updateDoc(doc(ownerDb, 'agents', 'agent-pending'), { status: 'approved' }));
    await assertFails(deleteDoc(doc(ownerDb, 'agents', 'agent-pending')));
    await assertFails(getDoc(doc(ownerDb, 'agents', 'agent-pending', 'kyc', 'docs')));

    // --- 27-42: /leads isolation & validation ---
    await assertFails(getDoc(doc(anonDb, 'leads', 'LD-ASSIGNED-A')));
    await assertFails(getDocs(collection(anonDb, 'leads')));
    await assertFails(getDoc(doc(unverifiedDb, 'leads', 'LD-ASSIGNED-A')));
    await assertFails(getDocs(collection(noRoleDb, 'leads')));
    await assertSucceeds(
      setDoc(
        doc(studentDb, 'leads', 'LD-STU-NEW'),
        makeLeadDoc({ id: 'LD-STU-NEW', ownerUid: 'student-1', assignedTo: 'unassigned' })
      )
    );
    await assertFails(
      setDoc(
        doc(studentDb, 'leads', 'LD-STU-RAW-PP'),
        makeLeadDoc({
          id: 'LD-STU-RAW-PP',
          ownerUid: 'student-1',
          assignedTo: 'unassigned',
          passport_no: 'RAW123456',
        })
      )
    );
    await assertSucceeds(getDoc(doc(studentDb, 'leads', 'LD-ASSIGNED-A')));
    await assertFails(getDoc(doc(studentDb, 'leads', 'LD-ASSIGNED-B')));
    await assertFails(getDoc(doc(pendingAgentDb, 'leads', 'LD-ASSIGNED-A')));
    await assertFails(getDocs(collection(pendingAgentDb, 'leads')));
    await assertFails(
      setDoc(
        doc(pendingAgentDb, 'leads', 'LD-AG-PEND'),
        makeLeadDoc({ id: 'LD-AG-PEND', ownerUid: 'agent-pending', assignedTo: 'unassigned' })
      )
    );
    await assertFails(getDoc(doc(approvedAgentDb, 'leads', 'LD-OWNED-BY-APPROVED-AGENT')));
    await assertFails(getDocs(collection(approvedAgentDb, 'leads')));
    await assertFails(
      setDoc(
        doc(approvedAgentDb, 'leads', 'LD-AG-APPR'),
        makeLeadDoc({ id: 'LD-AG-APPR', ownerUid: 'agent-approved', assignedTo: 'unassigned' })
      )
    );
    await assertSucceeds(getDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-A')));
    await assertSucceeds(getDoc(doc(counselorADb, 'leads', 'LD-UNASSIGNED')));
    await assertFails(getDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-B')));
    await assertFails(
      updateDoc(doc(counselorADb, 'leads', 'LD-FLY-A'), { notes: 'Cannot edit flown lead', updated_at: now })
    );
    await assertFails(deleteDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-A')));
    await assertSucceeds(getDocs(collection(ownerDb, 'leads')));
    await assertSucceeds(deleteDoc(doc(ownerDb, 'leads', 'LD-STU-NEW')));

    // --- 43-51: /leads/{leadId}/private/pii (Passport isolation) ---
    await assertFails(getDoc(doc(anonDb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii')));
    await assertFails(getDoc(doc(studentDb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii')));
    await assertFails(getDoc(doc(pendingAgentDb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii')));
    await assertFails(getDoc(doc(approvedAgentDb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii')));
    await assertFails(getDoc(doc(counselorADb, 'leads', 'LD-UNASSIGNED', 'private', 'pii')));
    await assertFails(getDoc(doc(counselorBDb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii')));
    await assertFails(getDocs(collection(ownerDb, 'leads', 'LD-ASSIGNED-A', 'private')));
    await assertSucceeds(getDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii')));
    await assertSucceeds(
      setDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-A', 'private', 'pii'), {
        leadId: 'LD-ASSIGNED-A',
        passport_no: 'A99998888',
        updatedAt: now,
        updatedBy: 'counselor-a',
      })
    );
    await assertSucceeds(getDoc(doc(ownerDb, 'leads', 'LD-UNASSIGNED', 'private', 'pii')));
    await assertSucceeds(
      setDoc(doc(ownerDb, 'leads', 'LD-UNASSIGNED', 'private', 'pii'), {
        leadId: 'LD-UNASSIGNED',
        passport_no: 'C00001111',
        updatedAt: now,
        updatedBy: 'owner-2',
      })
    );

    // --- 52-57: /leads/{leadId}/activities (Staff-only immutable timeline) ---
    await assertFails(getDoc(doc(studentDb, 'leads', 'LD-ASSIGNED-A', 'activities', 'ACT-A1')));
    await assertFails(getDocs(collection(studentDb, 'leads', 'LD-ASSIGNED-A', 'activities')));
    await assertFails(getDoc(doc(approvedAgentDb, 'leads', 'LD-ASSIGNED-A', 'activities', 'ACT-A1')));
    await assertFails(getDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-B', 'activities', 'ACT-B1')));
    await assertSucceeds(
      setDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-A', 'activities', 'ACT-A2'), {
        id: 'ACT-A2',
        leadId: 'LD-ASSIGNED-A',
        type: 'call',
        text: 'Confirmed intake date.',
        byUid: 'counselor-a',
        byName: 'Counselor A',
        createdAt: now,
      })
    );
    await assertSucceeds(getDoc(doc(counselorADb, 'leads', 'LD-ASSIGNED-A', 'activities', 'ACT-A2')));
    await assertFails(
      updateDoc(doc(ownerDb, 'leads', 'LD-ASSIGNED-A', 'activities', 'ACT-A1'), { text: 'Tampered' })
    );

    // --- 58-67: /whatsapp_messages (Per-counselor isolated threads) ---
    await assertFails(getDoc(doc(anonDb, 'whatsapp_messages', 'WA-A1')));
    await assertFails(getDoc(doc(studentDb, 'whatsapp_messages', 'WA-A1')));
    await assertFails(getDoc(doc(pendingAgentDb, 'whatsapp_messages', 'WA-A1')));
    await assertFails(getDoc(doc(approvedAgentDb, 'whatsapp_messages', 'WA-A1')));
    await assertFails(getDoc(doc(counselorBDb, 'whatsapp_messages', 'WA-A1')));
    await assertFails(
      setDoc(doc(counselorADb, 'whatsapp_messages', 'WA-SHARED'), {
        id: 'WA-SHARED',
        leadId: 'LD-ASSIGNED-A',
        phone: '+8801711234567',
        sender: 'counselor',
        body: 'Should fail because shared is disallowed',
        counselorUid: 'shared',
        byUid: 'counselor-a',
        deliveryStatus: 'simulated',
        timestamp: now,
      })
    );
    await assertFails(
      setDoc(doc(counselorADb, 'whatsapp_messages', 'WA-UNASSIGNED'), {
        id: 'WA-UNASSIGNED',
        leadId: 'LD-UNASSIGNED',
        phone: '+8801711234567',
        sender: 'counselor',
        body: 'Should fail because lead is unassigned',
        counselorUid: 'counselor-a',
        byUid: 'counselor-a',
        deliveryStatus: 'simulated',
        timestamp: now,
      })
    );
    await assertSucceeds(
      setDoc(doc(counselorADb, 'whatsapp_messages', 'WA-A2'), {
        id: 'WA-A2',
        leadId: 'LD-ASSIGNED-A',
        phone: '+8801711234567',
        sender: 'counselor',
        body: 'Sending EMGS checklist now.',
        counselorUid: 'counselor-a',
        counselorName: 'Counselor A',
        byUid: 'counselor-a',
        deliveryStatus: 'simulated',
        timestamp: now,
      })
    );
    await assertSucceeds(
      getDocs(query(collection(counselorADb, 'whatsapp_messages'), where('counselorUid', '==', 'counselor-a')))
    );
    await assertSucceeds(getDocs(collection(ownerDb, 'whatsapp_messages')));
    await assertFails(updateDoc(doc(ownerDb, 'whatsapp_messages', 'WA-A1'), { body: 'Edited' }));
    await assertFails(deleteDoc(doc(ownerDb, 'whatsapp_messages', 'WA-A1')));

    // --- 68-78: /auditLogs, /settings, and default deny ---
    await assertFails(getDocs(collection(counselorADb, 'auditLogs')));
    await assertFails(getDocs(collection(approvedAgentDb, 'auditLogs')));
    await assertFails(
      setDoc(doc(approvedAgentDb, 'auditLogs', 'AUD-AG'), {
        id: 'AUD-AG',
        action: 'AGENT_PROBE',
        byUid: 'agent-approved',
        targetId: 'LD-ASSIGNED-A',
        createdAt: now,
      })
    );
    await assertFails(
      setDoc(doc(counselorADb, 'auditLogs', 'AUD-FORGED'), {
        id: 'AUD-FORGED',
        action: 'PASSPORT_REVEAL',
        byUid: 'owner-2',
        targetId: 'LD-ASSIGNED-A',
        createdAt: now,
      })
    );
    await assertSucceeds(
      setDoc(doc(counselorADb, 'auditLogs', 'AUD-VALID'), {
        id: 'AUD-VALID',
        action: 'PASSPORT_REVEAL',
        byUid: 'counselor-a',
        byEmail: 'counselor.a@4ueducation.com',
        targetId: 'LD-ASSIGNED-A',
        summary: 'Revealed passport for LD-ASSIGNED-A',
        createdAt: now,
      })
    );
    await assertFails(updateDoc(doc(ownerDb, 'auditLogs', 'AUD-1'), { summary: 'Tampered' }));
    await assertFails(deleteDoc(doc(ownerDb, 'auditLogs', 'AUD-1')));
    await assertFails(getDoc(doc(studentDb, 'settings', 'crm')));
    await assertFails(getDoc(doc(pendingAgentDb, 'settings', 'crm')));
    await assertFails(getDoc(doc(approvedAgentDb, 'settings', 'crm')));
    await assertSucceeds(getDoc(doc(counselorADb, 'settings', 'crm')));
    await assertFails(
      setDoc(doc(counselorADb, 'settings', 'crm'), {
        id: 'crm',
        updatedAt: now,
        defaultOffice: 'Dhaka',
      })
    );
    await assertSucceeds(
      setDoc(doc(ownerDb, 'settings', 'crm'), {
        id: 'crm',
        updatedBy: 'owner-2',
        updatedAt: now,
        defaultOffice: 'Khulna HQ',
      })
    );
    await assertFails(getDoc(doc(ownerDb, 'secrets', 'apiKey')));

    assert.equal(RULES_TEST_MANIFEST.length, 78);
    console.log(`All ${RULES_TEST_MANIFEST.length} hardened Firestore Security Rules emulator checks PASSED.`);
  } finally {
    await testEnv.cleanup();
  }
}

if (typeof process !== 'undefined' && process.argv[1]?.includes('firestore.rules.test')) {
  runEmulatorRulesTests().catch((err) => {
    console.error('Firestore rules test failure:', err);
    process.exit(1);
  });
}
