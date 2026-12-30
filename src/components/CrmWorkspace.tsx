import React, { useState, useEffect, useMemo, useCallback } from 'react';
import type { User } from 'firebase/auth';
import {
  LayoutDashboard,
  Kanban,
  MessageCircle,
  Users,
  FileSpreadsheet,
  Plus,
  X,
  ArrowLeft,
  Download,
  Upload,
  Phone,
  Calendar,
  Trash2,
  CheckCircle2,
  Shield,
  Clock,
  Menu,
  Eye,
  EyeOff,
  Lock,
  Briefcase,
  RefreshCw,
  Plane,
  AlertCircle,
} from 'lucide-react';
import { OwnerAgentsTab } from './OwnerAgentsTab';
import { KanbanBoard } from './crm/KanbanBoard';
import { FlownStudentsDrawer } from './crm/FlownStudentsDrawer';
import { WhatsAppInbox } from './crm/WhatsAppInbox';
import {
  DESTINATION_COUNTRIES,
  LEAD_STAGES,
  LEAD_STATUSES,
  type ArrivalStatus,
  type AuditLogRecord,
  type CounselingMode,
  type DegreeLevel,
  type LeadActivity,
  type LeadActivityType,
  type LeadRecord,
  type LeadStage,
  type LeadStatus,
  type SheetsSyncReport,
  type UserProfileRecord,
  type UserRole,
  type WhatsAppMessage,
  type WhatsAppViewingLock,
} from '../types/admissions';
import {
  addLeadActivityViaApi,
  claimLeadViaApi,
  createLeadViaApi,
  deleteLeadViaApi,
  exportLeadsCsvViaApi,
  fetchAdminUsersViaApi,
  fetchAuditLogsViaApi,
  fetchLeadActivitiesViaApi,
  fetchLeadsViaApi,
  fetchSheetsStatusViaApi,
  fetchTeamCounselorsViaApi,
  fetchWhatsAppLocksViaApi,
  fetchWhatsAppMessagesViaApi,
  importCsvViaApi,
  parseCsvText,
  revealLeadPassportViaApi,
  saveLeadPassportViaApi,
  sendWhatsAppMessageViaApi,
  syncMasterSheetViaApi,
  updateLeadViaApi,
  updateTeamMemberViaApi,
  DEFAULT_POLL_INTERVAL_MS,
  type CounselorSummary,
  type SheetsStatusPayload,
} from '../lib/crmStore';

type CrmNavSection = 'overview' | 'pipeline' | 'whatsapp' | 'import_export' | 'agents' | 'team';

interface CrmWorkspaceProps {
  firebaseUser: User | null;
  userRole: UserRole;
  displayName: string;
  email: string;
  leads: LeadRecord[];
  apiError?: string | null;
  firestoreConnected: boolean;
  onLeadsChanged?: (leads: LeadRecord[]) => void;
  onFallbackUpdateLead: (
    id: string,
    payload: { lead_stage?: LeadStage; lead_status?: LeadStatus; lost_reason?: string }
  ) => Promise<void>;
  onOpenAuthModal: () => void;
  onExitCrm: () => void;
  onNotify: (msg: string) => void;
}

const STAGE_SHORT_LABELS: Record<LeadStage, string> = {
  'New Application': '1. New Application',
  'File Submitted': '2. File Submitted',
  'LOE Released / Offer Letter': '3. Offer Letter (LOE)',
  'Visa Submission': '4. Visa Submission',
  'SEV (Single Entry Visa) Submission': '5. SEV Submission',
  'Flight Booking': '6. Flight Booking',
  'Fly to MY': '7. Fly to MY',
};

const LOGO_URL = '/assets/aistudio/4ueducationlogoa_9a76d6ba.png';

export const CrmWorkspace: React.FC<CrmWorkspaceProps> = ({
  firebaseUser,
  userRole,
  displayName,
  email,
  leads,
  apiError,
  firestoreConnected,
  onLeadsChanged,
  onFallbackUpdateLead,
  onOpenAuthModal,
  onExitCrm,
  onNotify,
}) => {
  const isOwner = userRole === 'owner';

  const [activeNav, setActiveNav] = useState<CrmNavSection>('overview');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [pipelineView, setPipelineView] = useState<'board' | 'table'>('board');
  const [flownDrawerOpen, setFlownDrawerOpen] = useState(false);

  // Pipeline Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [counselorFilter, setCounselorFilter] = useState('ALL');
  const [intakeFilter, setIntakeFilter] = useState('ALL');
  const [countryFilter, setCountryFilter] = useState('ALL');
  const [showLost, setShowLost] = useState(false);

  // Manual Refresh & Sync State
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [localApiNotice, setLocalApiNotice] = useState<string | null>(null);
  const [sheetStatus, setSheetStatus] = useState<SheetsStatusPayload | null>(null);
  const [lastSyncReport, setLastSyncReport] = useState<SheetsSyncReport | null>(null);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [sheetIdInput, setSheetIdInput] = useState('');

  // Selected Lead Detail Drawer
  const [selectedLeadId, setSelectedLeadId] = useState<string | null>(null);
  const [leadActivities, setLeadActivities] = useState<LeadActivity[]>([]);
  const [newActivityType, setNewActivityType] = useState<LeadActivityType>('call');
  const [newActivityText, setNewActivityText] = useState('');
  const [savingDetail, setSavingDetail] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Editable Detail Form State
  const [editUniversity, setEditUniversity] = useState('');
  const [editProgramme, setEditProgramme] = useState('');
  const [editCountry, setEditCountry] = useState('Malaysia');
  const [editIntake, setEditIntake] = useState('');
  const [editEmgsStatus, setEditEmgsStatus] = useState('');
  const [editEmgsPercent, setEditEmgsPercent] = useState('');
  const [editFeesPaidRm, setEditFeesPaidRm] = useState('');
  const [editArrivalStatus, setEditArrivalStatus] = useState('');
  const [editArrivalDatetime, setEditArrivalDatetime] = useState('');
  const [editNextFollowUp, setEditNextFollowUp] = useState('');
  const [editCity, setEditCity] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editLostReason, setEditLostReason] = useState('');

  // Private Passport PII State (masked by default; audited reveal)
  const [revealedPassport, setRevealedPassport] = useState<string | null>(null);
  const [revealingPassport, setRevealingPassport] = useState(false);
  const [editingPassport, setEditingPassport] = useState(false);
  const [newPassportInput, setNewPassportInput] = useState('');
  const [savingPassport, setSavingPassport] = useState(false);

  // Directory, Team, Audit Logs & WhatsApp State
  const [counselors, setCounselors] = useState<CounselorSummary[]>([]);
  const [teamUsers, setTeamUsers] = useState<UserProfileRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>([]);
  const [waMessages, setWaMessages] = useState<WhatsAppMessage[]>([]);
  const [waLocks, setWaLocks] = useState<WhatsAppViewingLock[]>([]);
  const [activeWaLeadId, setActiveWaLeadId] = useState<string>('');
  const [refreshingWa, setRefreshingWa] = useState(false);

  // Add Lead Modal
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newLeadName, setNewLeadName] = useState('');
  const [newLeadPhone, setNewLeadPhone] = useState('');
  const [newLeadEmail, setNewLeadEmail] = useState('');
  const [newLeadCountry, setNewLeadCountry] = useState('Malaysia');
  const [newLeadUniversity, setNewLeadUniversity] = useState('');
  const [newLeadProgramme, setNewLeadProgramme] = useState('');
  const [newLeadDegree, setNewLeadDegree] = useState<DegreeLevel>('Bachelor');
  const [newLeadIntake, setNewLeadIntake] = useState('September 2026');
  const [newLeadMode, setNewLeadMode] = useState<CounselingMode>('Khulna Office Visit');
  const [creatingLead, setCreatingLead] = useState(false);

  // CSV Import / Export State
  const [csvFile, setCsvFile] = useState<File | null>(null);
  const [csvPreviewRows, setCsvPreviewRows] = useState<Array<Record<string, string>>>([]);
  const [importingCsv, setImportingCsv] = useState(false);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [exportingFlownCsv, setExportingFlownCsv] = useState(false);

  const selectedLead = useMemo(
    () => leads.find((l) => l.id === selectedLeadId) || null,
    [leads, selectedLeadId]
  );

  const canAccessPassport = Boolean(
    selectedLead &&
      firebaseUser &&
      firestoreConnected &&
      (isOwner || (userRole === 'counselor' && selectedLead.assignedTo === firebaseUser.uid))
  );

  // Sync detail drawer fields when switching leads
  useEffect(() => {
    if (!selectedLead) return;
    setEditUniversity(selectedLead.university || '');
    setEditProgramme(selectedLead.programme || '');
    setEditCountry(selectedLead.target_country || selectedLead.preferred_country || 'Malaysia');
    setEditIntake(selectedLead.intake || selectedLead.target_intake || '');
    setEditEmgsStatus(selectedLead.emgs_status || '');
    setEditEmgsPercent(
      typeof selectedLead.emgs_percent === 'number' ? String(selectedLead.emgs_percent) : ''
    );
    setEditFeesPaidRm(
      typeof selectedLead.fees_paid_rm === 'number' ? String(selectedLead.fees_paid_rm) : ''
    );
    setEditArrivalStatus(selectedLead.arrival_status || '');
    setEditArrivalDatetime(
      selectedLead.arrival_datetime ? selectedLead.arrival_datetime.slice(0, 16) : ''
    );
    setEditNextFollowUp(selectedLead.follow_up_date || selectedLead.nextFollowUpAt || '');
    setEditCity(selectedLead.city || selectedLead.location || '');
    setEditNotes(selectedLead.remarks || selectedLead.notes || '');
    setEditLostReason(selectedLead.lost_reason || '');
    setConfirmDeleteId(null);
  }, [selectedLead]);

  useEffect(() => {
    setRevealedPassport(null);
    setEditingPassport(false);
    setNewPassportInput('');
  }, [selectedLeadId]);

  // API-only loaders
  const reloadLeads = useCallback(async () => {
    if (!firebaseUser || !firestoreConnected) return;
    try {
      const next = await fetchLeadsViaApi(firebaseUser);
      setLocalApiNotice(null);
      onLeadsChanged?.(next);
    } catch (err) {
      setLocalApiNotice(err instanceof Error ? err.message : 'Unable to reach CRM API.');
    }
  }, [firebaseUser, firestoreConnected, onLeadsChanged]);

  const reloadWhatsApp = useCallback(async () => {
    if (!firebaseUser || !firestoreConnected) return;
    setRefreshingWa(true);
    try {
      const [msgs, lks] = await Promise.all([
        fetchWhatsAppMessagesViaApi(firebaseUser),
        fetchWhatsAppLocksViaApi(firebaseUser).catch(() => []),
      ]);
      setWaMessages(msgs);
      setWaLocks(lks);
    } catch {
      // Quietly keep previous state on transient network hiccup
    } finally {
      setRefreshingWa(false);
    }
  }, [firebaseUser, firestoreConnected]);

  const reloadSheetsStatus = useCallback(async () => {
    if (!firebaseUser || !firestoreConnected || !isOwner) return;
    try {
      const status = await fetchSheetsStatusViaApi(firebaseUser);
      setSheetStatus(status);
      if (status.lastReport) setLastSyncReport(status.lastReport);
    } catch {
      // Ignore transient status fetch failure
    }
  }, [firebaseUser, firestoreConnected, isOwner]);

  const reloadTeamAndAudit = useCallback(async () => {
    if (!firebaseUser || !firestoreConnected) return;
    try {
      const dir = await fetchTeamCounselorsViaApi(firebaseUser);
      setCounselors(dir);
    } catch {
      // Keep previous list
    }
    if (!isOwner) return;
    try {
      const [users, logs] = await Promise.all([
        fetchAdminUsersViaApi(firebaseUser),
        fetchAuditLogsViaApi(firebaseUser),
      ]);
      setTeamUsers(users);
      setAuditLogs(logs);
    } catch {
      // Keep previous list
    }
  }, [firebaseUser, firestoreConnected, isOwner]);

  // Initial load + 12s auto-refresh for counselors & Owner sheets status
  useEffect(() => {
    if (!firebaseUser || !firestoreConnected) return;
    void reloadTeamAndAudit();
    void reloadSheetsStatus();
    void reloadWhatsApp();
  }, [firebaseUser, firestoreConnected, reloadTeamAndAudit, reloadSheetsStatus, reloadWhatsApp]);

  // Poll WhatsApp threads & locks every 12s (pauses when tab is hidden)
  useEffect(() => {
    if (!firebaseUser || !firestoreConnected) {
      setWaMessages([]);
      setWaLocks([]);
      return;
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void reloadWhatsApp();
      }
    }, DEFAULT_POLL_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [firebaseUser, firestoreConnected, reloadWhatsApp]);

  // Load activities for selected lead
  useEffect(() => {
    if (!selectedLeadId || !firebaseUser || !firestoreConnected) {
      setLeadActivities([]);
      return;
    }
    let cancelled = false;
    void fetchLeadActivitiesViaApi(selectedLeadId, firebaseUser)
      .then((items) => {
        if (!cancelled) setLeadActivities(items);
      })
      .catch(() => {
        if (!cancelled) setLeadActivities([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedLeadId, firebaseUser, firestoreConnected]);

  // Refresh team & audit logs when opening Team tab
  useEffect(() => {
    if (activeNav === 'team' && isOwner) {
      void reloadTeamAndAudit();
    }
    if (activeNav === 'import_export' && isOwner) {
      void reloadSheetsStatus();
    }
  }, [activeNav, isOwner, reloadTeamAndAudit, reloadSheetsStatus]);

  useEffect(() => {
    if (!activeWaLeadId && leads.length > 0) {
      setActiveWaLeadId(leads[0].id);
    }
  }, [leads, activeWaLeadId]);

  const handleManualRefresh = async () => {
    setRefreshingAll(true);
    try {
      await Promise.all([
        reloadLeads(),
        reloadWhatsApp(),
        reloadTeamAndAudit(),
        isOwner ? reloadSheetsStatus() : Promise.resolve(),
      ]);
      onNotify('Workspace refreshed.');
    } finally {
      setRefreshingAll(false);
    }
  };

  // Owner KPIs
  const metrics = useMemo(() => {
    const total = leads.length;
    const activePipeline = leads.filter(
      (l) => l.lead_status === 'Ongoing process' || l.lead_status === 'Need Followup'
    ).length;
    const flown = leads.filter(
      (l) => l.lead_status === 'Fly' || l.lead_stage === 'Fly to MY'
    ).length;
    const lost = leads.filter((l) => l.lead_status === 'Lost').length;
    const needFollowup = leads.filter((l) => l.lead_status === 'Need Followup').length;
    const stageCounts = LEAD_STAGES.map((stage) => ({
      stage,
      count: leads.filter((l) => l.lead_stage === stage).length,
    }));
    return { total, activePipeline, flown, lost, needFollowup, stageCounts };
  }, [leads]);

  const handleLeadUpdate = async (
    lead: LeadRecord,
    patch: Partial<LeadRecord>,
    successMsg?: string
  ) => {
    setSavingDetail(true);
    try {
      if (firebaseUser && firestoreConnected) {
        const res = await updateLeadViaApi(lead.id, patch as Record<string, unknown>, firebaseUser);
        if (onLeadsChanged) {
          const applied = (res.updates || patch) as Partial<LeadRecord>;
          onLeadsChanged(
            leads.map((item) =>
              item.id === lead.id ? { ...item, ...applied, updated_at: res.updated_at } : item
            )
          );
        }
      } else {
        await onFallbackUpdateLead(lead.id, {
          lead_stage: patch.lead_stage,
          lead_status: patch.lead_status,
          lost_reason: patch.lost_reason,
        });
      }
      if (successMsg) onNotify(successMsg);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update lead.';
      onNotify(msg);
      throw err;
    } finally {
      setSavingDetail(false);
    }
  };

  const handleMoveLeadStage = async (
    lead: LeadRecord,
    nextStage: LeadStage,
    extra?: {
      lead_status?: LeadStatus;
      arrival_status?: ArrivalStatus;
      arrival_datetime?: string;
    }
  ) => {
    const patch: Partial<LeadRecord> = {
      lead_stage: nextStage,
      ...(extra?.lead_status ? { lead_status: extra.lead_status } : {}),
      ...(nextStage === 'Fly to MY' ? { lead_status: 'Fly' as LeadStatus } : {}),
      ...(extra?.arrival_status ? { arrival_status: extra.arrival_status } : {}),
      ...(extra?.arrival_datetime ? { arrival_datetime: extra.arrival_datetime } : {}),
    };
    await handleLeadUpdate(lead, patch, `Moved ${lead.full_name} to ${nextStage}`);
  };

  const handleClaimLead = async (lead: LeadRecord) => {
    if (!firebaseUser || !firestoreConnected) return;
    try {
      const res = await claimLeadViaApi(lead.id, firebaseUser);
      if (onLeadsChanged) {
        onLeadsChanged(
          leads.map((item) =>
            item.id === lead.id
              ? {
                  ...item,
                  assignedTo: res.assignedTo,
                  assignedToName: res.assignedToName,
                  counselor: res.counselor,
                  updated_at: res.updated_at,
                }
              : item
          )
        );
      }
      onNotify(`Claimed ${lead.full_name} — assigned to you.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not claim this lead.');
    }
  };

  const handleSaveDetailFields = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead) return;
    const emgsNum = editEmgsPercent.trim() === '' ? undefined : Math.min(100, Math.max(0, Number(editEmgsPercent)));
    const feesNum = editFeesPaidRm.trim() === '' ? undefined : Math.max(0, Number(editFeesPaidRm));
    await handleLeadUpdate(
      selectedLead,
      {
        university: editUniversity.trim(),
        programme: editProgramme.trim(),
        target_country: editCountry,
        preferred_country: editCountry,
        intake: editIntake.trim(),
        target_intake: editIntake.trim(),
        emgs_status: editEmgsStatus.trim(),
        ...(emgsNum !== undefined && Number.isFinite(emgsNum) ? { emgs_percent: emgsNum } : {}),
        ...(feesNum !== undefined && Number.isFinite(feesNum) ? { fees_paid_rm: feesNum } : {}),
        ...(isOwner && editArrivalStatus ? { arrival_status: editArrivalStatus } : {}),
        ...(isOwner && editArrivalDatetime
          ? { arrival_datetime: new Date(editArrivalDatetime).toISOString() }
          : {}),
        follow_up_date: editNextFollowUp,
        nextFollowUpAt: editNextFollowUp,
        city: editCity.trim(),
        location: editCity.trim(),
        remarks: editNotes,
        notes: editNotes,
        ...(selectedLead.lead_status === 'Lost' ? { lost_reason: editLostReason } : {}),
      },
      `Saved updates for ${selectedLead.full_name}`
    );
  };

  const handleRevealPassport = async () => {
    if (!selectedLead || !firebaseUser || !canAccessPassport) return;
    if (revealedPassport) {
      setRevealedPassport(null);
      return;
    }
    setRevealingPassport(true);
    try {
      const value = await revealLeadPassportViaApi(selectedLead.id, firebaseUser);
      if (!value) {
        onNotify('No private passport number is stored for this student yet.');
      } else {
        setRevealedPassport(value);
        onNotify('Passport revealed and recorded in the audit log.');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Permission denied for passport reveal.');
    } finally {
      setRevealingPassport(false);
    }
  };

  const handleSavePassport = async () => {
    if (!selectedLead || !firebaseUser || !canAccessPassport) return;
    const trimmed = newPassportInput.trim();
    if (trimmed.length < 4) {
      onNotify('Enter a valid passport number (at least 4 characters).');
      return;
    }
    setSavingPassport(true);
    try {
      const masked = await saveLeadPassportViaApi(selectedLead.id, trimmed, firebaseUser);
      if (onLeadsChanged) {
        onLeadsChanged(
          leads.map((item) =>
            item.id === selectedLead.id ? { ...item, passport_masked: masked } : item
          )
        );
      }
      setRevealedPassport(null);
      setEditingPassport(false);
      setNewPassportInput('');
      onNotify(`Saved private passport record (${masked}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to save passport record.');
    } finally {
      setSavingPassport(false);
    }
  };

  const handleAddActivity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLead || !newActivityText.trim() || !firebaseUser || !firestoreConnected) return;
    try {
      const act = await addLeadActivityViaApi(
        selectedLead.id,
        newActivityType,
        newActivityText.trim(),
        firebaseUser
      );
      setLeadActivities((prev) => [act, ...prev]);
      setNewActivityText('');
      onNotify('Activity logged.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to log activity.');
    }
  };

  const handleCreateLead = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadName.trim() || !firebaseUser || !firestoreConnected) return;
    setCreatingLead(true);
    try {
      const created = await createLeadViaApi(
        {
          full_name: newLeadName.trim(),
          whatsapp: newLeadPhone.trim(),
          email: newLeadEmail.trim() || undefined,
          target_country: newLeadCountry,
          preferred_country: newLeadCountry,
          university: newLeadUniversity.trim() || undefined,
          programme: newLeadProgramme.trim() || undefined,
          degree_level: newLeadDegree,
          target_intake: newLeadIntake.trim() || 'September 2026',
          intake: newLeadIntake.trim() || 'September 2026',
          preferred_field: newLeadProgramme.trim() || 'General Studies',
          counseling_mode: newLeadMode,
          source: 'CRM Manual Entry',
          lead_stage: 'New Application',
          lead_status: 'Ongoing process',
          assignedTo: isOwner ? 'unassigned' : firebaseUser.uid,
          assignedToName: isOwner ? 'Unassigned' : displayName,
          counselor: isOwner ? undefined : displayName,
        },
        firebaseUser
      );
      if (onLeadsChanged) onLeadsChanged([created, ...leads]);
      onNotify(`Added ${created.full_name} to CRM.`);
      setAddModalOpen(false);
      setNewLeadName('');
      setNewLeadPhone('');
      setNewLeadEmail('');
      setNewLeadUniversity('');
      setNewLeadProgramme('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to create lead.');
    } finally {
      setCreatingLead(false);
    }
  };

  const handleSendWhatsApp = async (payload: {
    leadId: string;
    phone: string;
    body: string;
    isWhisper: boolean;
  }) => {
    if (!firebaseUser || !firestoreConnected) return;
    try {
      const res = await sendWhatsAppMessageViaApi(payload, firebaseUser);
      setWaMessages((prev) => [...prev, res.message]);
      if (res.isWhisper) {
        onNotify('Internal Whisper Note saved (never sent to WhatsApp).');
      } else if (res.cloudApiSent) {
        onNotify('WhatsApp reply sent.');
      } else {
        onNotify('Reply saved to thread.');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to send message.');
    }
  };

  const handleSyncMasterSheet = async (customSpreadsheetId?: string) => {
    if (!firebaseUser || !isOwner) return;
    setSyncingSheets(true);
    try {
      const report = await syncMasterSheetViaApi(firebaseUser, customSpreadsheetId);
      setLastSyncReport(report);
      onNotify(
        `Sync complete — Created: ${report.created}, Updated: ${report.updated}, Flown Locked: ${report.flownLocked}, Skipped: ${report.skipped}`
      );
      await Promise.all([reloadLeads(), reloadSheetsStatus()]);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Master Sheet sync failed.');
    } finally {
      setSyncingSheets(false);
    }
  };

  const handleCsvFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      setCsvPreviewRows(parseCsvText(String(reader.result || '')));
    };
    reader.readAsText(file);
  };

  const handleImportCsv = async () => {
    if (!firebaseUser || !isOwner || (!csvFile && csvPreviewRows.length === 0)) return;
    setImportingCsv(true);
    try {
      const report = await importCsvViaApi(firebaseUser, {
        file: csvFile || undefined,
        rows: csvFile ? undefined : csvPreviewRows,
        label: csvFile?.name || 'CSV Upload',
      });
      setLastSyncReport(report);
      setCsvFile(null);
      setCsvPreviewRows([]);
      onNotify(
        `CSV imported — Created: ${report.created}, Updated: ${report.updated}, Flown Locked: ${report.flownLocked}, Skipped: ${report.skipped}`
      );
      await reloadLeads();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV import failed.');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleExportCsv = async (onlyFlown = false) => {
    if (!firebaseUser || !isOwner) return;
    if (onlyFlown) setExportingFlownCsv(true);
    else setExportingCsv(true);
    try {
      await exportLeadsCsvViaApi(firebaseUser, onlyFlown);
      onNotify(
        onlyFlown
          ? 'Flown students CSV downloaded (passports masked).'
          : 'Full pipeline CSV downloaded (passports masked).'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'CSV export failed.');
    } finally {
      if (onlyFlown) setExportingFlownCsv(false);
      else setExportingCsv(false);
    }
  };

  const statusTextClass = (status: LeadStatus) => {
    if (status === 'Fly') return 'text-emerald-700 font-semibold';
    if (status === 'Need Followup') return 'text-amber-700 font-semibold';
    if (status === 'Lost') return 'text-red-700 font-semibold';
    return 'text-[#003366] font-semibold';
  };

  const combinedApiError = localApiNotice || apiError || null;

  const navItems: Array<{
    id: CrmNavSection;
    label: string;
    icon: React.ReactNode;
    ownerOnly?: boolean;
  }> = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'pipeline', label: '7-Stage Pipeline', icon: <Kanban className="w-4 h-4" /> },
    { id: 'whatsapp', label: 'WhatsApp Inbox', icon: <MessageCircle className="w-4 h-4" /> },
    { id: 'import_export', label: 'Excel / Sheet Sync', icon: <FileSpreadsheet className="w-4 h-4" /> },
    { id: 'agents', label: 'Agents', icon: <Briefcase className="w-4 h-4" />, ownerOnly: true },
    { id: 'team', label: 'Team & Audit Logs', icon: <Users className="w-4 h-4" />, ownerOnly: true },
  ];

  const breadcrumbTitle: Record<CrmNavSection, string> = {
    overview: 'Executive Overview',
    pipeline: '7-Stage Admissions Pipeline',
    whatsapp: 'Shared WhatsApp Counselor Inbox',
    import_export: 'Master Sheet & CSV Sync',
    agents: 'Partner Agent KYC Verification',
    team: 'Team Roles & Security Audit Log',
  };

  const lastSyncedText = lastSyncReport?.syncedAt
    ? `Last sync: ${new Date(lastSyncReport.syncedAt).toLocaleString()}`
    : null;

  return (
    <div className="min-h-screen bg-[#F5F7FA] text-slate-900 flex">
      {/* LEFT SIDEBAR (#003366 MSU Navy) */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[244px] bg-[#003366] text-white flex flex-col justify-between transition-transform duration-200 lg:static lg:translate-x-0 ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between gap-2">
            <div className="bg-white px-2.5 py-1 rounded-md">
              <img src={LOGO_URL} alt="4U Education BD" className="h-7 w-auto object-contain" />
            </div>
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(false)}
              aria-label="Close sidebar"
              className="lg:hidden p-1.5 rounded-md hover:bg-white/10 text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <nav className="p-3 space-y-1">
            {navItems
              .filter((item) => !item.ownerOnly || isOwner)
              .map((item) => {
                const active = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveNav(item.id);
                      setMobileSidebarOpen(false);
                    }}
                    className={`w-full px-3.5 py-2.5 rounded-lg text-xs font-semibold flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#FF6600] text-white'
                        : 'text-blue-100 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {item.icon}
                    <span>{item.label}</span>
                  </button>
                );
              })}
          </nav>
        </div>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="text-xs space-y-0.5">
            <div className="font-semibold text-white truncate">{displayName}</div>
            <div className="text-[11px] text-blue-200 truncate">{email}</div>
            <div className="text-[11px] text-[#FFB380] capitalize pt-0.5">
              {userRole} · API Mode
            </div>
          </div>

          <button
            type="button"
            onClick={onExitCrm}
            className="w-full py-2 px-3 rounded-lg bg-white/10 hover:bg-white/20 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Website</span>
          </button>
        </div>
      </aside>

      {mobileSidebarOpen && (
        <div
          onClick={() => setMobileSidebarOpen(false)}
          className="fixed inset-0 z-30 bg-slate-950/50 lg:hidden"
        />
      )}

      {/* MAIN CONTENT */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              aria-label="Open navigation"
              className="lg:hidden p-2 rounded-lg border border-slate-200 text-slate-700"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm text-slate-500 flex items-center gap-2 truncate">
                <span className="font-semibold text-[#003366] whitespace-nowrap">4uCMS</span>
                <span aria-hidden="true">/</span>
                <span className="text-slate-900 font-semibold truncate">{breadcrumbTitle[activeNav]}</span>
              </div>
              {lastSyncedText && (
                <div className="text-[11px] font-mono text-slate-400 truncate tabular-nums">
                  {lastSyncedText}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => void handleManualRefresh()}
              disabled={refreshingAll}
              className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-60 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingAll ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>

            {isOwner && (
              <button
                type="button"
                onClick={() => void handleSyncMasterSheet()}
                disabled={syncingSheets || !firestoreConnected}
                className="px-3.5 py-2 rounded-lg bg-[#003366] hover:bg-[#00264d] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-[#FF6600]" />
                <span>{syncingSheets ? 'Syncing Sheet...' : 'Sync Master Sheet Now'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setAddModalOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-[#FF6600] hover:bg-[#e55a00] text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Lead</span>
            </button>
          </div>
        </header>

        {!firestoreConnected && (
          <div className="bg-amber-50 border-b border-amber-200 px-4 sm:px-6 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-amber-950">
            <span>Please sign in with a verified 4U staff email account to access live CRM records.</span>
            <button
              type="button"
              onClick={onOpenAuthModal}
              className="px-3 py-1.5 rounded-lg bg-[#003366] text-white text-xs font-semibold whitespace-nowrap shrink-0"
            >
              Sign In
            </button>
          </div>
        )}

        {combinedApiError && (
          <div className="bg-slate-100 border-b border-slate-200 px-4 sm:px-6 py-2.5 flex items-center gap-2 text-xs text-slate-700">
            <AlertCircle className="w-4 h-4 text-[#FF6600] shrink-0" />
            <span className="truncate">
              CRM backend unavailable in this environment ({combinedApiError}). Live data syncs automatically once Cloud Run IAM roles are active on test-project-5ddf0.
            </span>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 space-y-5 max-w-[1600px] w-full mx-auto">
          {/* TOP 4-COLUMN OWNER KPI STRIP (Shown on Overview & Pipeline) */}
          {(activeNav === 'overview' || activeNav === 'pipeline') && (
            <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 overflow-hidden">
              <button
                type="button"
                onClick={() => {
                  setShowLost(true);
                  setActiveNav('pipeline');
                }}
                className="p-4 sm:p-5 text-left hover:bg-slate-50 transition-colors"
              >
                <div className="text-xs text-slate-500">Total Leads</div>
                <div className="font-display font-bold text-2xl text-[#003366] tabular-nums mt-1">
                  {metrics.total}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">All countries &amp; intakes</div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowLost(false);
                  setActiveNav('pipeline');
                }}
                className="p-4 sm:p-5 text-left hover:bg-slate-50 transition-colors"
              >
                <div className="text-xs text-slate-500">Active Pipeline</div>
                <div className="font-display font-bold text-2xl text-[#FF6600] tabular-nums mt-1">
                  {metrics.activePipeline}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Ongoing &amp; Need Followup ({metrics.needFollowup})
                </div>
              </button>

              <button
                type="button"
                onClick={() => setFlownDrawerOpen(true)}
                className="p-4 sm:p-5 text-left hover:bg-emerald-50/40 transition-colors"
              >
                <div className="text-xs text-slate-500 inline-flex items-center gap-1">
                  <Plane className="w-3 h-3 text-emerald-700" />
                  <span>Students Flown (Fly to MY)</span>
                </div>
                <div className="font-display font-bold text-2xl text-emerald-700 tabular-nums mt-1">
                  {metrics.flown}
                </div>
                <div className="text-[11px] text-emerald-700 font-medium mt-0.5">
                  Open flown archive →
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowLost(true);
                  setActiveNav('pipeline');
                }}
                className="p-4 sm:p-5 text-left hover:bg-slate-50 transition-colors"
              >
                <div className="text-xs text-slate-500">Lost / Unreachable</div>
                <div className="font-display font-bold text-2xl text-slate-700 tabular-nums mt-1">
                  {metrics.lost}
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">Hidden on board by default</div>
              </button>
            </div>
          )}

          {/* VIEW 1: EXECUTIVE OVERVIEW */}
          {activeNav === 'overview' && (
            <div className="space-y-5">
              {isOwner && leads.length === 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <h2 className="font-display font-bold text-base text-[#003366]">
                      Ready to Sync 4U_Master_CRM_2026
                    </h2>
                    <p className="text-xs text-slate-600 max-w-2xl">
                      No leads are currently loaded. Click <strong>Sync Master Sheet Now</strong> to pull both <code className="font-mono">Students_Pipeline</code> and <code className="font-mono">Leads_Master</code> tabs into Firestore, upload a CSV backup, or add a student manually.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={syncingSheets || !firestoreConnected}
                      onClick={() => void handleSyncMasterSheet()}
                      className="px-4 py-2 rounded-lg bg-[#003366] hover:bg-[#00264d] text-white text-xs font-semibold whitespace-nowrap disabled:opacity-60"
                    >
                      {syncingSheets ? 'Syncing...' : 'Sync Master Sheet Now'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setAddModalOpen(true)}
                      className="px-4 py-2 rounded-lg bg-[#FF6600] hover:bg-[#e55a00] text-white text-xs font-semibold whitespace-nowrap"
                    >
                      Add First Lead
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h2 className="font-display font-bold text-base text-slate-900">
                        7-Stage Admissions Funnel
                      </h2>
                      <p className="text-xs text-slate-500">
                        Live distribution across all admissions stages
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveNav('pipeline')}
                      className="text-xs font-semibold text-[#003366] hover:underline whitespace-nowrap"
                    >
                      Open Kanban Board →
                    </button>
                  </div>

                  <div className="space-y-3">
                    {metrics.stageCounts.map(({ stage, count }) => {
                      const pct = metrics.total > 0 ? Math.round((count / metrics.total) * 100) : 0;
                      return (
                        <button
                          key={stage}
                          type="button"
                          onClick={() => setActiveNav('pipeline')}
                          className="w-full text-left group"
                        >
                          <div className="flex items-center justify-between text-xs mb-1">
                            <span className="font-medium text-slate-800 group-hover:text-[#003366]">
                              {STAGE_SHORT_LABELS[stage]}
                            </span>
                            <span className="font-mono tabular-nums text-slate-600">
                              {count} · {pct}%
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full bg-[#003366] group-hover:bg-[#FF6600] transition-colors"
                              style={{ width: `${Math.max(pct, count > 0 ? 5 : 0)}%` }}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>

                <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
                  <div>
                    <h2 className="font-display font-bold text-base text-slate-900">
                      Recent Active Applications
                    </h2>
                    <p className="text-xs text-slate-500">
                      Click any student to open their full dossier
                    </p>
                  </div>

                  {leads.filter((l) => l.lead_status !== 'Fly' && l.lead_status !== 'Lost').length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      No active students in pipeline yet.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {leads
                        .filter((l) => l.lead_status !== 'Fly' && l.lead_status !== 'Lost')
                        .slice(0, 7)
                        .map((lead) => (
                          <button
                            key={lead.id}
                            type="button"
                            onClick={() => setSelectedLeadId(lead.id)}
                            className="w-full py-2.5 text-left flex items-center justify-between gap-3 hover:bg-slate-50 px-2 rounded-lg transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-xs text-slate-900 truncate">
                                {lead.full_name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {lead.university || lead.target_country} · {lead.lead_stage}
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <div className={`text-[11px] ${statusTextClass(lead.lead_status)}`}>
                                {lead.lead_status}
                              </div>
                              <div className="text-[10px] font-mono text-slate-400 tabular-nums">
                                {lead.counselor || lead.assignedToName || 'Unassigned'}
                              </div>
                            </div>
                          </button>
                        ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* VIEW 2: 7-STAGE DRAG-AND-DROP KANBAN & TABLE */}
          {activeNav === 'pipeline' && (
            <KanbanBoard
              leads={leads}
              counselors={counselors}
              isOwner={isOwner}
              pipelineView={pipelineView}
              onChangePipelineView={setPipelineView}
              searchQuery={searchQuery}
              onSearchQueryChange={setSearchQuery}
              counselorFilter={counselorFilter}
              onCounselorFilterChange={setCounselorFilter}
              intakeFilter={intakeFilter}
              onIntakeFilterChange={setIntakeFilter}
              countryFilter={countryFilter}
              onCountryFilterChange={setCountryFilter}
              showLost={showLost}
              onToggleShowLost={() => setShowLost((prev) => !prev)}
              onSelectLead={(id) => setSelectedLeadId(id)}
              onJumpToWhatsApp={(leadId) => {
                setActiveWaLeadId(leadId);
                setActiveNav('whatsapp');
              }}
              onOpenFlownDrawer={() => setFlownDrawerOpen(true)}
              onMoveLeadStage={handleMoveLeadStage}
            />
          )}

          {/* VIEW 3: 3-PANE SHARED WHATSAPP INBOX */}
          {activeNav === 'whatsapp' && (
            <WhatsAppInbox
              firebaseUser={firebaseUser}
              isOwner={isOwner}
              displayName={displayName}
              leads={leads}
              counselors={counselors}
              messages={waMessages}
              locks={waLocks}
              activeLeadId={activeWaLeadId}
              onSelectLeadId={setActiveWaLeadId}
              onRefresh={() => void reloadWhatsApp()}
              refreshing={refreshingWa}
              onSendMessage={handleSendWhatsApp}
              onClaimLead={handleClaimLead}
              onUpdateLead={handleLeadUpdate}
              onOpenFullDrawer={(id) => setSelectedLeadId(id)}
            />
          )}

          {/* VIEW 4: MASTER SHEET & CSV IMPORT / EXPORT */}
          {activeNav === 'import_export' && (
            !isOwner ? (
              <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-600">
                Master Sheet sync and CSV bulk import/export are restricted to the Owner account.
              </div>
            ) : (
              <div className="space-y-5">
                <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="space-y-1">
                      <h2 className="font-display font-bold text-base text-[#003366]">
                        Live Google Sheet Sync (4U_Master_CRM_2026)
                      </h2>
                      <p className="text-xs text-slate-600 max-w-2xl leading-relaxed">
                        Reads <code className="font-mono">Students_Pipeline!A1:R500</code> and <code className="font-mono">Leads_Master!A1:M2000</code> in a single batch call. Deduplicates by passport first, then normalized E.164 phone (<code className="font-mono">+880</code> for BD), then email. Protects existing <strong>Fly</strong> records and arrival details automatically.
                      </p>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-1.5 shrink-0">
                      ID: {sheetStatus?.spreadsheetIdPreview || 'Default 4U Sheet'}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={sheetIdInput}
                      onChange={(e) => setSheetIdInput(e.target.value)}
                      placeholder="Optional override Sheet ID (leave blank for 4U_Master_CRM_2026)"
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs font-mono text-slate-900"
                    />
                    <button
                      type="button"
                      disabled={syncingSheets}
                      onClick={() => void handleSyncMasterSheet(sheetIdInput.trim() || undefined)}
                      className="px-5 py-2 rounded-lg bg-[#003366] hover:bg-[#00264d] disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap"
                    >
                      {syncingSheets ? 'Syncing Both Tabs...' : 'Sync Master Sheet Now'}
                    </button>
                  </div>
                </section>

                {lastSyncReport && (
                  <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div className="font-display font-bold text-sm text-[#003366]">
                        Last Sync Report — {lastSyncReport.label}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {new Date(lastSyncReport.syncedAt).toLocaleString()} · {lastSyncReport.byEmail}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-slate-500">Rows Read</div>
                        <div className="font-mono font-bold text-lg text-slate-900 tabular-nums">
                          {lastSyncReport.totalRows}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200">
                        <div className="text-emerald-700">Created</div>
                        <div className="font-mono font-bold text-lg text-emerald-800 tabular-nums">
                          {lastSyncReport.created}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-blue-50 border border-blue-200">
                        <div className="text-[#003366]">Updated</div>
                        <div className="font-mono font-bold text-lg text-[#003366] tabular-nums">
                          {lastSyncReport.updated}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
                        <div className="text-amber-800">Flown Locked</div>
                        <div className="font-mono font-bold text-lg text-amber-900 tabular-nums">
                          {lastSyncReport.flownLocked}
                        </div>
                      </div>
                      <div className="p-3 rounded-lg bg-slate-50 border border-slate-200">
                        <div className="text-slate-500">Skipped</div>
                        <div className="font-mono font-bold text-lg text-slate-700 tabular-nums">
                          {lastSyncReport.skipped}
                        </div>
                      </div>
                    </div>

                    {lastSyncReport.errors.length > 0 && (
                      <div className="text-[11px] font-mono bg-red-50 border border-red-200 rounded-lg p-3 space-y-1 text-red-800 max-h-40 overflow-y-auto">
                        {lastSyncReport.errors.slice(0, 15).map((errText, idx) => (
                          <div key={idx}>{errText}</div>
                        ))}
                      </div>
                    )}
                  </section>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div>
                      <h3 className="font-display font-bold text-sm text-[#003366]">
                        Upload CSV Backup (Deduplicated)
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Raw passports are saved strictly in <code className="font-mono">/private/pii</code> and masked on lead docs.
                      </p>
                    </div>
                    <label className="block border border-dashed border-slate-300 hover:border-[#003366] rounded-xl p-6 text-center cursor-pointer transition-colors">
                      <Upload className="w-5 h-5 text-[#003366] mx-auto mb-2" />
                      <div className="text-xs font-semibold text-slate-800">
                        {csvFile ? csvFile.name : 'Choose a .CSV file'}
                      </div>
                      <input
                        type="file"
                        accept=".csv,text/csv"
                        onChange={handleCsvFileChange}
                        className="hidden"
                      />
                    </label>
                    {csvPreviewRows.length > 0 && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-700 tabular-nums">
                          {csvPreviewRows.length} rows ready
                        </span>
                        <button
                          type="button"
                          disabled={importingCsv}
                          onClick={() => void handleImportCsv()}
                          className="px-4 py-2 rounded-lg bg-[#FF6600] hover:bg-[#e55a00] text-white text-xs font-semibold disabled:opacity-60"
                        >
                          {importingCsv ? 'Importing...' : 'Import Rows'}
                        </button>
                      </div>
                    )}
                  </section>

                  <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <div>
                      <h3 className="font-display font-bold text-sm text-[#003366]">
                        Formula-Safe CSV Exports
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5">
                        Passports are always masked in exported CSVs and every export is recorded in the audit log.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2.5">
                      <button
                        type="button"
                        disabled={exportingCsv}
                        onClick={() => void handleExportCsv(false)}
                        className="px-4 py-2 rounded-lg bg-[#003366] hover:bg-[#00264d] disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{exportingCsv ? 'Exporting...' : 'Export Full Pipeline CSV'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={exportingFlownCsv}
                        onClick={() => void handleExportCsv(true)}
                        className="px-4 py-2 rounded-lg border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-60 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        <Plane className="w-3.5 h-3.5" />
                        <span>{exportingFlownCsv ? 'Exporting...' : 'Export Flown Students CSV'}</span>
                      </button>
                    </div>
                  </section>
                </div>
              </div>
            )
          )}

          {/* VIEW 5: PARTNER AGENTS */}
          {activeNav === 'agents' && isOwner && (
            <OwnerAgentsTab firebaseUser={firebaseUser} onNotify={onNotify} />
          )}

          {/* VIEW 6: TEAM & AUDIT LOGS */}
          {activeNav === 'team' && isOwner && (
            <div className="space-y-5">
              <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display font-bold text-base text-[#003366]">
                      Team Members &amp; Role Controls
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Changing roles or suspending accounts updates Firebase Auth claims immediately.
                    </p>
                  </div>
                  <div className="text-xs font-mono text-slate-500 tabular-nums">
                    {teamUsers.length} user(s)
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="py-3 px-4 font-semibold">User</th>
                        <th className="py-3 px-4 font-semibold">Email</th>
                        <th className="py-3 px-4 font-semibold">Role</th>
                        <th className="py-3 px-4 font-semibold">Status</th>
                        <th className="py-3 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {teamUsers.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="py-8 text-center text-slate-500">
                            No user profiles loaded yet.
                          </td>
                        </tr>
                      ) : (
                        teamUsers.map((member) => {
                          const isSelfOwner = member.role === 'owner' && member.uid === firebaseUser?.uid;
                          const isSuspended =
                            member.accountStatus === 'suspended' || member.active === false;
                          return (
                            <tr key={member.uid}>
                              <td className="py-3 px-4 font-semibold text-slate-900">
                                {member.displayName}
                              </td>
                              <td className="py-3 px-4 font-mono text-slate-600">{member.email}</td>
                              <td className="py-3 px-4 capitalize font-semibold text-[#003366]">
                                {member.role}
                              </td>
                              <td className="py-3 px-4">
                                <span
                                  className={
                                    isSuspended
                                      ? 'text-red-700 font-semibold'
                                      : 'text-emerald-700 font-semibold'
                                  }
                                >
                                  {isSuspended ? 'Suspended' : 'Active'}
                                </span>
                              </td>
                              <td className="py-3 px-4 text-right">
                                {isSelfOwner ? (
                                  <span className="text-[11px] text-slate-400">Primary Owner</span>
                                ) : (
                                  <div className="inline-flex items-center gap-2">
                                    <select
                                      aria-label={`Change role for ${member.email}`}
                                      value={member.role}
                                      onChange={async (e) => {
                                        if (!firebaseUser) return;
                                        const nextRole = e.target.value as UserRole;
                                        try {
                                          await updateTeamMemberViaApi(
                                            member.uid,
                                            { role: nextRole, active: !isSuspended },
                                            firebaseUser
                                          );
                                          onNotify(`Updated ${member.displayName} to ${nextRole}.`);
                                          await reloadTeamAndAudit();
                                        } catch (err) {
                                          onNotify(err instanceof Error ? err.message : 'Role update failed.');
                                        }
                                      }}
                                      className="px-2.5 py-1 rounded-md border border-slate-200 text-xs bg-white"
                                    >
                                      <option value="student">Student</option>
                                      <option value="counselor">Counselor</option>
                                      <option value="agent">Agent</option>
                                      <option value="owner">Owner</option>
                                    </select>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        if (!firebaseUser) return;
                                        const nextActive = isSuspended;
                                        try {
                                          await updateTeamMemberViaApi(
                                            member.uid,
                                            {
                                              role: member.role,
                                              active: nextActive,
                                              accountStatus: nextActive ? 'active' : 'suspended',
                                            },
                                            firebaseUser
                                          );
                                          onNotify(
                                            `${member.displayName} is now ${nextActive ? 'Active' : 'Suspended'}.`
                                          );
                                          await reloadTeamAndAudit();
                                        } catch (err) {
                                          onNotify(err instanceof Error ? err.message : 'Status update failed.');
                                        }
                                      }}
                                      className="px-2.5 py-1 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700"
                                    >
                                      {isSuspended ? 'Reactivate' : 'Suspend'}
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </section>

              <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-[#003366]" />
                  <h3 className="font-display font-bold text-sm text-slate-900">
                    Immutable Security Audit Log
                  </h3>
                </div>
                {auditLogs.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Master Sheet syncs, role changes, passport reveals, and deletions are recorded here.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {auditLogs.slice(0, 25).map((log) => (
                      <div key={log.id} className="py-2.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <span className="font-mono font-semibold text-[#003366]">{log.action}</span>
                          <span className="text-slate-600 ml-2">{log.summary}</span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
                          {new Date(log.createdAt).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </main>
      </div>

      {/* FLOWN STUDENTS ARCHIVE DRAWER */}
      <FlownStudentsDrawer
        open={flownDrawerOpen}
        onClose={() => setFlownDrawerOpen(false)}
        leads={leads}
        isOwner={isOwner}
        exporting={exportingFlownCsv}
        onExportFlownCsv={() => void handleExportCsv(true)}
        onSelectLead={(id) => setSelectedLeadId(id)}
      />

      {/* SLIDE-OVER LEAD DETAIL DRAWER */}
      {selectedLead && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
          <div className="bg-white w-full max-w-xl h-full shadow-2xl border-l border-slate-200 flex flex-col">
            <div className="px-6 py-4 bg-[#003366] text-white flex items-start justify-between gap-4 shrink-0">
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-blue-200">
                  {selectedLead.id} · {selectedLead.target_country || 'Malaysia'}
                </div>
                <h2 className="font-display font-bold text-lg truncate mt-0.5">
                  {selectedLead.full_name}
                </h2>
                <div className="text-xs text-blue-100 mt-0.5 truncate">
                  {selectedLead.university || 'University TBD'} · {selectedLead.programme || selectedLead.preferred_field}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLeadId(null)}
                aria-label="Close lead details"
                className="p-2 rounded-lg hover:bg-white/10 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-slate-200 text-xs">
                <div className="space-y-0.5">
                  <div className="font-mono font-semibold text-slate-900">
                    {selectedLead.whatsapp || 'No phone on file'}
                  </div>
                  {selectedLead.email && <div className="text-slate-500">{selectedLead.email}</div>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActiveWaLeadId(selectedLead.id);
                      setSelectedLeadId(null);
                      setActiveNav('whatsapp');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#003366] hover:bg-[#00264d] text-white font-semibold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Open Inbox</span>
                  </button>
                  {selectedLead.whatsapp && (
                    <a
                      href={`tel:${selectedLead.whatsapp}`}
                      className="px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Call</span>
                    </a>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Pipeline Stage
                  </label>
                  <select
                    value={selectedLead.lead_stage}
                    disabled={savingDetail}
                    onChange={(e) =>
                      void handleMoveLeadStage(selectedLead, e.target.value as LeadStage)
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 bg-white"
                  >
                    {LEAD_STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Status
                  </label>
                  <select
                    value={selectedLead.lead_status}
                    disabled={savingDetail}
                    onChange={(e) =>
                      void handleLeadUpdate(
                        selectedLead,
                        { lead_status: e.target.value as LeadStatus },
                        `Updated status to ${e.target.value}`
                      )
                    }
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900 bg-white"
                  >
                    {LEAD_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Counselor
                  </label>
                  <select
                    value={selectedLead.assignedTo || 'unassigned'}
                    disabled={savingDetail}
                    onChange={(e) => {
                      const val = e.target.value;
                      const found = counselors.find((c) => c.uid === val);
                      const nextName =
                        val === 'unassigned'
                          ? 'Unassigned'
                          : val === firebaseUser?.uid
                          ? displayName
                          : found?.displayName || val;
                      void handleLeadUpdate(
                        selectedLead,
                        { assignedTo: val, assignedToName: nextName, counselor: nextName },
                        `Assigned to ${nextName}`
                      );
                    }}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white text-slate-900"
                  >
                    <option value="unassigned">Unassigned</option>
                    {firebaseUser && (
                      <option value={firebaseUser.uid}>{displayName} (Me)</option>
                    )}
                    {counselors
                      .filter((c) => c.uid !== firebaseUser?.uid)
                      .map((c) => (
                        <option key={c.uid} value={c.uid}>
                          {c.displayName}
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {/* Private Passport PII */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#003366]">
                    <Lock className="w-3.5 h-3.5 text-[#FF6600]" />
                    <span>Passport Number (Private PII)</span>
                  </div>
                  {canAccessPassport && (
                    <div className="flex items-center gap-1.5">
                      {selectedLead.passport_masked && (
                        <button
                          type="button"
                          disabled={revealingPassport}
                          onClick={() => void handleRevealPassport()}
                          className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-semibold text-[#003366] inline-flex items-center gap-1"
                        >
                          {revealedPassport ? (
                            <>
                              <EyeOff className="w-3 h-3" />
                              <span>Hide</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3" />
                              <span>{revealingPassport ? 'Logging...' : 'Reveal'}</span>
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPassport((p) => !p);
                          setNewPassportInput('');
                        }}
                        className="px-2.5 py-1 rounded-md border border-slate-300 bg-white text-[11px] font-semibold text-slate-700"
                      >
                        {editingPassport ? 'Cancel' : selectedLead.passport_masked ? 'Update' : 'Add'}
                      </button>
                    </div>
                  )}
                </div>

                <div className="font-mono text-xs text-slate-900 bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between">
                  <span>{revealedPassport ?? selectedLead.passport_masked ?? 'Not recorded'}</span>
                  <span className="text-[10px] font-sans text-slate-500">
                    {revealedPassport ? 'Revealed (audited)' : 'Masked'}
                  </span>
                </div>

                {canAccessPassport && editingPassport && (
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={newPassportInput}
                      onChange={(e) => setNewPassportInput(e.target.value)}
                      placeholder="Full passport number"
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                    />
                    <button
                      type="button"
                      disabled={savingPassport || newPassportInput.trim().length < 4}
                      onClick={() => void handleSavePassport()}
                      className="px-3.5 py-2 rounded-lg bg-[#003366] text-white text-xs font-semibold disabled:opacity-60"
                    >
                      {savingPassport ? 'Saving...' : 'Save'}
                    </button>
                  </div>
                )}
              </div>

              {/* Extended Dossier Form */}
              <form onSubmit={handleSaveDetailFields} className="space-y-3 pt-2 border-t border-slate-200 text-xs">
                <div className="font-bold text-[#003366]">Student Dossier, EMGS &amp; Arrival</div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">University</label>
                    <input
                      type="text"
                      value={editUniversity}
                      onChange={(e) => setEditUniversity(e.target.value)}
                      placeholder="UNITAR, UIU, MSU..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Programme</label>
                    <input
                      type="text"
                      value={editProgramme}
                      onChange={(e) => setEditProgramme(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Country</label>
                    <select
                      value={editCountry}
                      onChange={(e) => setEditCountry(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                    >
                      {DESTINATION_COUNTRIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Intake</label>
                    <input
                      type="text"
                      value={editIntake}
                      onChange={(e) => setEditIntake(e.target.value)}
                      placeholder="September 2026"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">EMGS Status</label>
                    <input
                      type="text"
                      value={editEmgsStatus}
                      onChange={(e) => setEditEmgsStatus(e.target.value)}
                      placeholder="e.g. VAL Approved"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">EMGS %</label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        value={editEmgsPercent}
                        onChange={(e) => setEditEmgsPercent(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 mb-1">Fees (RM)</label>
                      <input
                        type="number"
                        min="0"
                        value={editFeesPaidRm}
                        onChange={(e) => setEditFeesPaidRm(e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Follow-Up Date</label>
                    <div className="relative">
                      <Calendar className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                      <input
                        type="date"
                        value={editNextFollowUp ? editNextFollowUp.slice(0, 10) : ''}
                        onChange={(e) => setEditNextFollowUp(e.target.value)}
                        className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-300 font-mono"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">Location / City</label>
                    <input
                      type="text"
                      value={editCity}
                      onChange={(e) => setEditCity(e.target.value)}
                      placeholder="Khulna"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300"
                    />
                  </div>
                  {isOwner && (
                    <>
                      <div>
                        <label className="block text-[11px] font-medium text-emerald-700 mb-1">
                          Arrival Status (Owner)
                        </label>
                        <select
                          value={editArrivalStatus}
                          onChange={(e) => setEditArrivalStatus(e.target.value)}
                          className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                        >
                          <option value="">Not set</option>
                          <option value="In Malaysia">In Malaysia</option>
                          <option value="Arrived">Arrived</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-emerald-700 mb-1">
                          Arrival Date/Time
                        </label>
                        <input
                          type="datetime-local"
                          value={editArrivalDatetime}
                          onChange={(e) => setEditArrivalDatetime(e.target.value)}
                          className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                        />
                      </div>
                    </>
                  )}
                </div>

                {selectedLead.lead_status === 'Lost' && (
                  <div>
                    <label className="block text-[11px] font-medium text-red-700 mb-1">Lost Reason</label>
                    <input
                      type="text"
                      value={editLostReason}
                      onChange={(e) => setEditLostReason(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-red-300"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">Remarks / Notes</label>
                  <textarea
                    rows={3}
                    value={editNotes}
                    onChange={(e) => setEditNotes(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="submit"
                    disabled={savingDetail}
                    className="px-4 py-2 rounded-lg bg-[#003366] hover:bg-[#00264d] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#FF6600]" />
                    <span>{savingDetail ? 'Saving...' : 'Save Changes'}</span>
                  </button>

                  {isOwner && firestoreConnected && (
                    <div>
                      {confirmDeleteId === selectedLead.id ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              if (!firebaseUser) return;
                              await deleteLeadViaApi(selectedLead.id, firebaseUser);
                              if (onLeadsChanged) {
                                onLeadsChanged(leads.filter((item) => item.id !== selectedLead.id));
                              }
                              setSelectedLeadId(null);
                              onNotify(`Deleted ${selectedLead.full_name}.`);
                            }}
                            className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-600"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(selectedLead.id)}
                          className="font-semibold text-red-600 hover:text-red-700 inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </form>

              {/* Activity Timeline */}
              <div className="space-y-3 pt-4 border-t border-slate-200">
                <div className="text-xs font-bold text-[#003366] flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#FF6600]" />
                  <span>Counselor Activity Timeline</span>
                </div>
                <form onSubmit={handleAddActivity} className="flex gap-2">
                  <select
                    aria-label="Activity type"
                    value={newActivityType}
                    onChange={(e) => setNewActivityType(e.target.value as LeadActivityType)}
                    className="px-2.5 py-2 rounded-lg border border-slate-300 text-xs bg-white"
                  >
                    <option value="call">Call</option>
                    <option value="whatsapp">WhatsApp</option>
                    <option value="note">Note</option>
                  </select>
                  <input
                    type="text"
                    value={newActivityText}
                    onChange={(e) => setNewActivityText(e.target.value)}
                    placeholder="Log a call or note..."
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 text-xs"
                  />
                  <button
                    type="submit"
                    className="px-3.5 py-2 rounded-lg bg-[#FF6600] text-white text-xs font-semibold"
                  >
                    Log
                  </button>
                </form>

                {leadActivities.length === 0 ? (
                  <p className="text-xs text-slate-500">No activities logged yet.</p>
                ) : (
                  <div className="space-y-2">
                    {leadActivities.map((act) => (
                      <div key={act.id} className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1">
                        <div className="flex items-center justify-between text-[11px] text-slate-500">
                          <span className="font-semibold text-[#003366] uppercase">{act.type}</span>
                          <span className="font-mono tabular-nums">
                            {act.byName || 'Staff'} · {new Date(act.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <div className="text-slate-800">{act.text}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ADD NEW LEAD MODAL */}
      {addModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-lg rounded-xl border border-slate-200 shadow-2xl overflow-hidden">
            <div className="px-6 py-4 bg-[#003366] text-white flex items-center justify-between">
              <h2 className="font-display font-bold text-base">Add Student Lead</h2>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateLead} className="p-6 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Student Name *</label>
                  <input
                    type="text"
                    required
                    value={newLeadName}
                    onChange={(e) => setNewLeadName(e.target.value)}
                    placeholder="e.g. Rafiqul Islam"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Phone / WhatsApp</label>
                  <input
                    type="tel"
                    value={newLeadPhone}
                    onChange={(e) => setNewLeadPhone(e.target.value)}
                    placeholder="017... or +88017..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={newLeadEmail}
                    onChange={(e) => setNewLeadEmail(e.target.value)}
                    placeholder="student@gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Destination Country</label>
                  <select
                    value={newLeadCountry}
                    onChange={(e) => setNewLeadCountry(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    {DESTINATION_COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">University</label>
                  <input
                    type="text"
                    value={newLeadUniversity}
                    onChange={(e) => setNewLeadUniversity(e.target.value)}
                    placeholder="UNITAR, UIU, MSU..."
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Programme</label>
                  <input
                    type="text"
                    value={newLeadProgramme}
                    onChange={(e) => setNewLeadProgramme(e.target.value)}
                    placeholder="BSc Computer Science"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Degree Level</label>
                  <select
                    value={newLeadDegree}
                    onChange={(e) => setNewLeadDegree(e.target.value as DegreeLevel)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Foundation">Foundation</option>
                    <option value="Diploma">Diploma</option>
                    <option value="Bachelor">Bachelor</option>
                    <option value="Master">Master</option>
                    <option value="PhD">PhD</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Intake</label>
                  <input
                    type="text"
                    value={newLeadIntake}
                    onChange={(e) => setNewLeadIntake(e.target.value)}
                    placeholder="September 2026"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-700 mb-1">Counseling Mode</label>
                  <select
                    value={newLeadMode}
                    onChange={(e) => setNewLeadMode(e.target.value as CounselingMode)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Khulna Office Visit">Khulna Office Visit</option>
                    <option value="Online WhatsApp Consultation">Online WhatsApp Consultation</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingLead}
                  className="px-5 py-2 rounded-lg bg-[#FF6600] hover:bg-[#e55a00] text-white font-semibold disabled:opacity-60"
                >
                  {creatingLead ? 'Saving...' : 'Save Lead'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
