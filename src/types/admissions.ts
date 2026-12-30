export type Language = 'en' | 'bn' | 'hi' | 'ta' | 'ms' | 'ur' | 'ja' | 'zh';
export type StudyCountry = 'Malaysia' | 'Turkey' | 'Cyprus';

export const DESTINATION_COUNTRIES = [
  'Malaysia',
  'UK',
  'Europe',
  'Canada',
  'Australia',
  'Norway',
  'Hungary',
  'South Korea',
  'USA',
  'India',
  'Romania',
  'Turkey',
  'Cyprus',
] as const;

export type DestinationCountry = (typeof DESTINATION_COUNTRIES)[number] | string;

export const KHULNA_COUNSELORS = [
  'Farha',
  'Ahona',
  'Mohsinat',
  'Abid',
  'Ihsan Jamal',
  'Tanvir',
  'Mehedi',
  'Araf',
] as const;

export type ArrivalStatus = 'In Malaysia' | 'Arrived';

export const LEAD_STAGES = [
  'New Application',
  'File Submitted',
  'LOE Released / Offer Letter',
  'Visa Submission',
  'SEV (Single Entry Visa) Submission',
  'Flight Booking',
  'Fly to MY',
] as const;

export type LeadStage = (typeof LEAD_STAGES)[number];

export const LEAD_STATUSES = [
  'Ongoing process',
  'Fly',
  'Lost',
  'Need Followup',
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export type DegreeLevel = 'Foundation' | 'Diploma' | 'Bachelor' | 'Master' | 'PhD';
export type GpaScale = '5.0' | '4.0';
export type CounselingMode = 'Khulna Office Visit' | 'Online WhatsApp Consultation';
export type Temperature = 'Hot' | 'Warm' | 'Cold';

export type StaffRole = 'owner' | 'counselor';
export type UserRole = StaffRole | 'student' | 'agent';
export type AgentApprovalStatus = 'pending' | 'approved' | 'rejected';
export type AgentRegistrationType = 'company' | 'individual';
export type EnglishRequirementType = 'IELTS Equivalent' | 'IELTS Required' | null;

export interface ScoreBreakdown {
  academicFit: number;
  financialReadiness: number;
  intakeUrgency: number;
  engagementVelocity: number;
  total: number;
}

export interface University {
  id: string;
  country: StudyCountry;
  featuredOrder?: number;
  isTodo?: boolean;
  todoNote?: string;
  name: string;
  shortName: string;
  city: string;
  ranking: string;
  availableProgramsCount: number;
  tuitionMinUsd: number;
  tuitionMaxUsd: number;
  tuitionRange: string;
  minGpa4: number;
  minGpa5: number;
  minIelts: number;
  acceptsMoi: boolean;
  englishRequirement: EnglishRequirementType;
  levels: DegreeLevel[];
  programs: string[];
  scholarship: string;
  intakeMonths: string;
  image: string;
  highlightsEn: string[];
  highlightsBn: string[];
}

export interface ProgramCatalogItem {
  id: string;
  title: string;
  universityId: string;
  universityName: string;
  country?: StudyCountry;
  city: string;
  level: DegreeLevel;
  rawLevel?: string;
  subject: string;
  duration: string;
  tuitionRmTotal: string;
  tuitionAnnualUsd: number;
  url?: string;
  fromPage12?: boolean;
}

export interface AuthSessionUser {
  id: string;
  displayName: string;
  email: string;
  whatsapp?: string;
  role: UserRole;
  active?: boolean;
  emailVerified: boolean;
  provider: 'firebase' | 'portal';
  memberCode?: string;
  agentStatus?: AgentApprovalStatus;
  agentType?: AgentRegistrationType;
}

export interface LeadRecord {
  id: string;
  tenant_id: string;
  ownerUid?: string;
  owner_email?: string;
  student_id?: string;
  agent_id?: string;
  full_name: string;
  whatsapp: string;
  alt_phone?: string;
  email?: string;
  nationality?: string;
  passport_masked?: string;
  address?: string;
  city?: string;
  district?: string;
  contact_method?: string;
  target_country: DestinationCountry;
  preferred_country?: DestinationCountry;
  degree_level: DegreeLevel;
  interested_level?: string;
  highest_qualification?: string;
  last_education?: string;
  fields_of_study?: string;
  university?: string;
  programme?: string;
  intake?: string;
  emgs_status?: string;
  emgs_percent?: number;
  fees_paid_rm?: number;
  arrival_status?: ArrivalStatus | string;
  arrival_datetime?: string;
  location?: string;
  gpa: number;
  gpa_scale: GpaScale;
  english_status: string;
  budget_usd: number;
  target_intake: string;
  intake_months?: string;
  intake_year?: string;
  study_gap?: string;
  preferred_field: string;
  counseling_mode: CounselingMode;
  preferred_language: Language;
  utm_source: string;
  utm_campaign: string;
  utm?: Record<string, string>;
  campaign?: string;
  source: 'Website Form' | 'AI Web Chat' | 'WhatsApp' | 'Meta Ad' | string;
  lead_source?: string;
  source_detail?: string;
  score: number;
  score_breakdown: ScoreBreakdown;
  temperature: Temperature;
  lead_stage: LeadStage;
  lead_status: LeadStatus;
  lost_reason?: string;
  recommended_universities: string[];
  assignedTo?: string;
  assignedToName?: string;
  counselor?: string;
  nextFollowUpAt?: string;
  follow_up_date?: string;
  notes?: string;
  remarks?: string;
  aiSummary?: string;
  needs_contact_info?: boolean;
  extra?: Record<string, unknown>;
  created_by?: string;
  created_at: string;
  updated_at: string;
}

export interface UserProfileRecord {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  active: boolean;
  whatsapp?: string;
  preferredLanguage?: Language;
  memberCode?: string;
  agentStatus?: AgentApprovalStatus | 'suspended';
  agentType?: AgentRegistrationType;
  accountStatus?: 'active' | 'pending' | 'approved' | 'rejected' | 'suspended';
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogRecord {
  id: string;
  action: string;
  byUid: string;
  byEmail?: string;
  targetId: string;
  summary?: string;
  createdAt: string;
}

export type LeadActivityType = 'call' | 'whatsapp' | 'note' | 'stage_change' | 'assignment';

export interface LeadActivity {
  id: string;
  leadId: string;
  type: LeadActivityType;
  text: string;
  byUid: string;
  byName?: string;
  createdAt: string;
}

export interface LeadPiiRecord {
  leadId: string;
  passport_no: string;
  updatedAt: string;
  updatedBy: string;
}

export interface ExtractedSlots {
  fullName?: string;
  whatsapp?: string;
  degreeLevel?: DegreeLevel;
  gpa?: number;
  gpaScale?: GpaScale;
  englishStatus?: string;
  budgetUsd?: number;
  targetIntake?: string;
  preferredField?: string;
  counselingMode?: CounselingMode;
}

export interface WhatsAppMessage {
  id: string;
  leadId: string;
  phone: string;
  sender: 'student' | 'counselor';
  body: string;
  counselorUid?: string;
  counselorName?: string;
  byUid?: string;
  timestamp: string;
  deliveryStatus: 'received' | 'sent' | 'delivered' | 'simulated' | 'internal';
  isWhisper?: boolean;
  readBy?: string[];
}

export interface WhatsAppViewingLock {
  leadId: string;
  uid: string;
  displayName: string;
  expiresAt: string;
  updatedAt: string;
}

export interface WhatsAppIntegrationStatus {
  cloudApiConfigured: boolean;
  webhookSecretConfigured: boolean;
  verifyTokenConfigured: boolean;
}

export interface SheetsSyncReport {
  source: 'csv' | 'google_sheets';
  label: string;
  spreadsheetId?: string;
  tabsRead?: string[];
  totalRows: number;
  created: number;
  updated: number;
  flownLocked: number;
  skipped: number;
  errorCount: number;
  errors: string[];
  unmappedHeaders: string[];
  syncedAt: string;
  byEmail: string;
}
