import React, { useMemo, useState } from 'react';
import {
  Search,
  MessageCircle,
  Plane,
  X,
  RotateCcw,
} from 'lucide-react';
import {
  DESTINATION_COUNTRIES,
  KHULNA_COUNSELORS,
  LEAD_STAGES,
  type ArrivalStatus,
  type LeadRecord,
  type LeadStage,
  type LeadStatus,
} from '../../types/admissions';
import type { CounselorSummary } from '../../lib/crmStore';

interface KanbanBoardProps {
  leads: LeadRecord[];
  counselors: CounselorSummary[];
  isOwner: boolean;
  pipelineView: 'board' | 'table';
  onChangePipelineView: (view: 'board' | 'table') => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  counselorFilter: string;
  onCounselorFilterChange: (v: string) => void;
  intakeFilter: string;
  onIntakeFilterChange: (v: string) => void;
  countryFilter: string;
  onCountryFilterChange: (v: string) => void;
  showLost: boolean;
  onToggleShowLost: () => void;
  onSelectLead: (leadId: string) => void;
  onJumpToWhatsApp: (leadId: string) => void;
  onOpenFlownDrawer: () => void;
  onMoveLeadStage: (
    lead: LeadRecord,
    nextStage: LeadStage,
    extra?: {
      lead_status?: LeadStatus;
      arrival_status?: ArrivalStatus;
      arrival_datetime?: string;
    }
  ) => Promise<void>;
}

const STAGE_LABELS: Record<LeadStage, string> = {
  'New Application': '1. New Application',
  'File Submitted': '2. File Submitted',
  'LOE Released / Offer Letter': '3. Offer Letter (LOE)',
  'Visa Submission': '4. Visa Submission',
  'SEV (Single Entry Visa) Submission': '5. SEV Submission',
  'Flight Booking': '6. Flight Booking',
  'Fly to MY': '7. Fly to MY',
};

function statusLabelClass(status: LeadStatus): string {
  if (status === 'Fly') return 'text-emerald-700';
  if (status === 'Need Followup') return 'text-amber-700';
  if (status === 'Lost') return 'text-red-700';
  return 'text-[#003366]';
}

function formatRm(amount: number | undefined): string {
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) return 'RM 0';
  return `RM ${amount.toLocaleString('en-MY', { maximumFractionDigits: 0 })}`;
}

export const KanbanBoard: React.FC<KanbanBoardProps> = ({
  leads,
  counselors,
  isOwner,
  pipelineView,
  onChangePipelineView,
  searchQuery,
  onSearchQueryChange,
  counselorFilter,
  onCounselorFilterChange,
  intakeFilter,
  onIntakeFilterChange,
  countryFilter,
  onCountryFilterChange,
  showLost,
  onToggleShowLost,
  onSelectLead,
  onJumpToWhatsApp,
  onOpenFlownDrawer,
  onMoveLeadStage,
}) => {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<LeadStage | null>(null);
  const [optimisticStages, setOptimisticStages] = useState<Record<string, LeadStage>>({});
  const [movingIds, setMovingIds] = useState<Record<string, boolean>>({});

  // Fly to MY arrival confirmation modal state
  const [pendingFlyLead, setPendingFlyLead] = useState<LeadRecord | null>(null);
  const [arrivalStatus, setArrivalStatus] = useState<ArrivalStatus>('In Malaysia');
  const [arrivalDatetime, setArrivalDatetime] = useState('');
  const [savingFly, setSavingFly] = useState(false);

  const counselorOptions = useMemo(() => {
    const names = new Set<string>(KHULNA_COUNSELORS as readonly string[]);
    counselors.forEach((c) => {
      if (c.displayName) names.add(c.displayName);
    });
    leads.forEach((l) => {
      const label = (l.counselor || l.assignedToName || '').trim();
      if (label && label.toLowerCase() !== 'unassigned') names.add(label);
    });
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [counselors, leads]);

  const intakeOptions = useMemo(() => {
    const set = new Set<string>();
    leads.forEach((l) => {
      const val = (l.intake || l.target_intake || '').trim();
      if (val) set.add(val);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [leads]);

  const countryOptions = useMemo(() => {
    const set = new Set<string>(DESTINATION_COUNTRIES as readonly string[]);
    leads.forEach((l) => {
      const val = (l.target_country || l.preferred_country || '').trim();
      if (val) set.add(val);
    });
    return Array.from(set);
  }, [leads]);

  const flownCount = useMemo(
    () => leads.filter((l) => l.lead_status === 'Fly' || l.lead_stage === 'Fly to MY').length,
    [leads]
  );

  const filteredLeads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return leads.filter((lead) => {
      if (!showLost && lead.lead_status === 'Lost') return false;
      if (counselorFilter === 'unassigned') {
        const hasAssignee =
          (lead.assignedTo && lead.assignedTo !== 'unassigned') ||
          (lead.counselor && lead.counselor.toLowerCase() !== 'unassigned');
        if (hasAssignee) return false;
      } else if (counselorFilter !== 'ALL') {
        const cf = counselorFilter.toLowerCase();
        const matchUid = lead.assignedTo === counselorFilter;
        const matchName = (lead.counselor || '').toLowerCase() === cf;
        const matchAssignedName = (lead.assignedToName || '').toLowerCase() === cf;
        if (!matchUid && !matchName && !matchAssignedName) return false;
      }
      if (intakeFilter !== 'ALL') {
        const leadIntake = (lead.intake || lead.target_intake || '').trim();
        if (leadIntake !== intakeFilter) return false;
      }
      if (countryFilter !== 'ALL') {
        const leadCountry = (lead.target_country || lead.preferred_country || 'Malaysia').trim();
        if (leadCountry.toLowerCase() !== countryFilter.toLowerCase()) return false;
      }
      if (q) {
        const haystack = [
          lead.full_name,
          lead.whatsapp,
          lead.passport_masked || '',
          lead.university || '',
          lead.programme || '',
          lead.preferred_field || '',
          lead.email || '',
          lead.id,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [leads, searchQuery, counselorFilter, intakeFilter, countryFilter, showLost]);

  const effectiveStage = (lead: LeadRecord): LeadStage =>
    optimisticStages[lead.id] || lead.lead_stage;

  const groupedByStage = useMemo(() => {
    const map: Record<LeadStage, LeadRecord[]> = {
      'New Application': [],
      'File Submitted': [],
      'LOE Released / Offer Letter': [],
      'Visa Submission': [],
      'SEV (Single Entry Visa) Submission': [],
      'Flight Booking': [],
      'Fly to MY': [],
    };
    filteredLeads.forEach((lead) => {
      const stage = effectiveStage(lead);
      if (map[stage]) map[stage].push(lead);
      else map['New Application'].push(lead);
    });
    return map;
  }, [filteredLeads, optimisticStages]);

  const hasActiveFilters =
    searchQuery.trim() !== '' ||
    counselorFilter !== 'ALL' ||
    intakeFilter !== 'ALL' ||
    countryFilter !== 'ALL' ||
    showLost;

  const handleResetFilters = () => {
    onSearchQueryChange('');
    onCounselorFilterChange('ALL');
    onIntakeFilterChange('ALL');
    onCountryFilterChange('ALL');
    if (showLost) onToggleShowLost();
  };

  const executeStageMove = async (
    lead: LeadRecord,
    nextStage: LeadStage,
    extra?: {
      lead_status?: LeadStatus;
      arrival_status?: ArrivalStatus;
      arrival_datetime?: string;
    }
  ) => {
    setOptimisticStages((prev) => ({ ...prev, [lead.id]: nextStage }));
    setMovingIds((prev) => ({ ...prev, [lead.id]: true }));
    try {
      await onMoveLeadStage(lead, nextStage, extra);
    } catch {
      // Roll back optimistic move on error (toast handled by parent)
    } finally {
      setOptimisticStages((prev) => {
        const next = { ...prev };
        delete next[lead.id];
        return next;
      });
      setMovingIds((prev) => {
        const next = { ...prev };
        delete next[lead.id];
        return next;
      });
    }
  };

  const handleDropOnStage = (stage: LeadStage, e: React.DragEvent) => {
    e.preventDefault();
    setDragOverStage(null);
    const id = e.dataTransfer.getData('text/plain') || draggingId;
    setDraggingId(null);
    if (!id) return;
    const lead = leads.find((l) => l.id === id);
    if (!lead || effectiveStage(lead) === stage) return;

    if (stage === 'Fly to MY') {
      setPendingFlyLead(lead);
      setArrivalStatus((lead.arrival_status === 'Arrived' ? 'Arrived' : 'In Malaysia') as ArrivalStatus);
      setArrivalDatetime(
        lead.arrival_datetime
          ? lead.arrival_datetime.slice(0, 16)
          : new Date().toISOString().slice(0, 16)
      );
      return;
    }
    void executeStageMove(lead, stage);
  };

  const handleConfirmFly = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingFlyLead) return;
    setSavingFly(true);
    try {
      await executeStageMove(pendingFlyLead, 'Fly to MY', {
        lead_status: 'Fly',
        arrival_status: arrivalStatus,
        arrival_datetime: arrivalDatetime ? new Date(arrivalDatetime).toISOString() : undefined,
      });
      setPendingFlyLead(null);
    } finally {
      setSavingFly(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter Toolbar */}
      <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1">
          <div className="relative flex-1 min-w-[200px] max-w-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Search name, phone, passport, university..."
              className="w-full pl-8 pr-3 py-2 rounded-lg border border-slate-200 text-xs text-slate-900 bg-white focus:outline-none focus:border-[#003366]"
            />
          </div>

          <select
            aria-label="Filter by counselor"
            value={counselorFilter}
            onChange={(e) => onCounselorFilterChange(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 whitespace-nowrap"
          >
            <option value="ALL">All Counselors</option>
            <option value="unassigned">Unassigned</option>
            {counselorOptions.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by intake"
            value={intakeFilter}
            onChange={(e) => onIntakeFilterChange(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 whitespace-nowrap"
          >
            <option value="ALL">All Intakes</option>
            {intakeOptions.map((intake) => (
              <option key={intake} value={intake}>
                {intake}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by destination country"
            value={countryFilter}
            onChange={(e) => onCountryFilterChange(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 whitespace-nowrap"
          >
            <option value="ALL">All Countries</option>
            {countryOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>

          <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap select-none">
            <input
              type="checkbox"
              checked={showLost}
              onChange={onToggleShowLost}
              className="accent-[#003366]"
            />
            <span>Show Lost</span>
          </label>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:text-[#003366] whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenFlownDrawer}
            className="px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plane className="w-3.5 h-3.5" />
            <span>Flown Students ({flownCount})</span>
          </button>

          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200">
            <button
              type="button"
              onClick={() => onChangePipelineView('board')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                pipelineView === 'board'
                  ? 'bg-white text-[#003366] border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Kanban
            </button>
            <button
              type="button"
              onClick={() => onChangePipelineView('table')}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                pipelineView === 'table'
                  ? 'bg-white text-[#003366] border border-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Table
            </button>
          </div>
        </div>
      </div>

      {/* Results count */}
      <div className="flex items-center justify-between text-xs text-slate-500 px-0.5">
        <span className="tabular-nums">
          Showing <strong className="text-slate-900">{filteredLeads.length}</strong> of {leads.length} students
          {!showLost ? ' · Lost hidden' : ''}
        </span>
        <span className="hidden sm:inline">
          Drag cards across stages · Dropping into Fly to MY records arrival details
        </span>
      </div>

      {pipelineView === 'board' ? (
        <div className="flex gap-3 overflow-x-auto pb-4 items-start">
          {LEAD_STAGES.map((stage) => {
            const colLeads = groupedByStage[stage];
            const isOver = dragOverStage === stage;
            return (
              <section
                key={stage}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverStage !== stage) setDragOverStage(stage);
                }}
                onDragLeave={() => {
                  if (dragOverStage === stage) setDragOverStage(null);
                }}
                onDrop={(e) => handleDropOnStage(stage, e)}
                className={`w-[272px] shrink-0 rounded-xl border transition-colors flex flex-col max-h-[72vh] ${
                  isOver
                    ? 'bg-blue-50/70 border-[#003366]'
                    : 'bg-slate-50 border-slate-200'
                }`}
              >
                <header className="px-3.5 py-3 border-b border-slate-200 bg-white rounded-t-xl flex items-center justify-between gap-2 sticky top-0">
                  <h3 className="font-display font-bold text-xs text-[#003366] truncate">
                    {STAGE_LABELS[stage]}
                  </h3>
                  <span className="font-mono tabular-nums text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700 shrink-0">
                    {colLeads.length}
                  </span>
                </header>

                <div className="p-2.5 space-y-2.5 overflow-y-auto flex-1">
                  {colLeads.length === 0 ? (
                    <div className="py-8 px-3 text-center text-[11px] text-slate-400 border border-dashed border-slate-200 rounded-lg">
                      Drop student card here
                    </div>
                  ) : (
                    colLeads.map((lead) => {
                      const isMoving = Boolean(movingIds[lead.id]);
                      const counselorName = lead.counselor || lead.assignedToName || 'Unassigned';
                      const intakeText = lead.intake || lead.target_intake || '—';
                      const emgsPct =
                        typeof lead.emgs_percent === 'number' && Number.isFinite(lead.emgs_percent)
                          ? lead.emgs_percent
                          : null;
                      return (
                        <article
                          key={lead.id}
                          draggable={!isMoving}
                          onDragStart={(e) => {
                            setDraggingId(lead.id);
                            e.dataTransfer.setData('text/plain', lead.id);
                            e.dataTransfer.effectAllowed = 'move';
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDragOverStage(null);
                          }}
                          className={`bg-white border border-slate-200 hover:border-[#003366] rounded-lg p-3 space-y-2 transition-colors cursor-grab active:cursor-grabbing ${
                            draggingId === lead.id ? 'opacity-50' : ''
                          } ${isMoving ? 'opacity-60 pointer-events-none' : ''}`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => onSelectLead(lead.id)}
                              className="text-left font-semibold text-xs text-slate-900 hover:text-[#003366] leading-snug line-clamp-1"
                            >
                              {lead.full_name}
                            </button>
                            <span
                              className={`text-[10px] font-semibold whitespace-nowrap shrink-0 ${statusLabelClass(
                                lead.lead_status
                              )}`}
                            >
                              {lead.lead_status}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono tabular-nums text-slate-600 truncate">
                              {lead.whatsapp || (lead.needs_contact_info ? 'No phone on file' : '—')}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onJumpToWhatsApp(lead.id);
                              }}
                              title="Open WhatsApp Inbox thread"
                              aria-label={`Open WhatsApp chat for ${lead.full_name}`}
                              className="p-1 rounded text-[#003366] hover:bg-blue-50 shrink-0"
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="text-[11px] text-slate-700 leading-snug space-y-0.5 pt-1 border-t border-slate-100">
                            <div className="font-medium truncate">
                              {lead.university || lead.target_country || 'Malaysia'}
                            </div>
                            <div className="text-slate-500 truncate">
                              {lead.programme || lead.preferred_field || lead.degree_level}
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums pt-1 border-t border-slate-100">
                            <span className="truncate">{intakeText}</span>
                            <span className="font-mono font-semibold text-[#003366] shrink-0">
                              {emgsPct !== null ? `EMGS ${emgsPct}%` : 'EMGS —'}
                            </span>
                          </div>

                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span className="font-mono tabular-nums font-medium text-slate-700">
                              {formatRm(lead.fees_paid_rm)}
                            </span>
                            <span className="truncate">{counselorName}</span>
                          </div>

                          {lead.needs_contact_info && (
                            <div className="text-[10px] font-medium text-amber-700 pt-0.5">
                              Needs contact info
                            </div>
                          )}
                        </article>
                      );
                    })
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <th className="py-3 px-4 font-semibold">Student</th>
                  <th className="py-3 px-4 font-semibold">Phone</th>
                  <th className="py-3 px-4 font-semibold">Country</th>
                  <th className="py-3 px-4 font-semibold">University &amp; Programme</th>
                  <th className="py-3 px-4 font-semibold">Intake</th>
                  <th className="py-3 px-4 font-semibold">Stage</th>
                  <th className="py-3 px-4 font-semibold">Status</th>
                  <th className="py-3 px-4 font-semibold text-right">EMGS %</th>
                  <th className="py-3 px-4 font-semibold text-right">Fees Paid</th>
                  <th className="py-3 px-4 font-semibold">Counselor</th>
                  <th className="py-3 px-4 font-semibold text-right">Inbox</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLeads.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="py-10 text-center text-slate-500">
                      No leads match the current filters.
                    </td>
                  </tr>
                ) : (
                  filteredLeads.map((lead) => (
                    <tr
                      key={lead.id}
                      onClick={() => onSelectLead(lead.id)}
                      className="hover:bg-slate-50 cursor-pointer"
                    >
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">{lead.full_name}</div>
                        <div className="text-[11px] font-mono text-slate-400">
                          {lead.passport_masked || lead.id}
                        </div>
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        {lead.whatsapp || '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {lead.target_country || 'Malaysia'}
                      </td>
                      <td className="py-3 px-4 max-w-[240px]">
                        <div className="font-medium text-slate-800 truncate">
                          {lead.university || '—'}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {lead.programme || lead.preferred_field || lead.degree_level}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {lead.intake || lead.target_intake || '—'}
                      </td>
                      <td className="py-3 px-4 text-slate-800 whitespace-nowrap">
                        {lead.lead_stage}
                      </td>
                      <td className={`py-3 px-4 font-semibold whitespace-nowrap ${statusLabelClass(lead.lead_status)}`}>
                        {lead.lead_status}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#003366] whitespace-nowrap">
                        {typeof lead.emgs_percent === 'number' ? `${lead.emgs_percent}%` : '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                        {formatRm(lead.fees_paid_rm)}
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">
                        {lead.counselor || lead.assignedToName || 'Unassigned'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onJumpToWhatsApp(lead.id);
                          }}
                          aria-label={`Message ${lead.full_name}`}
                          className="p-1.5 rounded-md text-[#003366] hover:bg-blue-50"
                        >
                          <MessageCircle className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Fly to MY Arrival Details Modal */}
      {pendingFlyLead && (
        <div className="fixed inset-0 z-50 bg-slate-950/55 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="px-5 py-4 bg-[#003366] text-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Plane className="w-4 h-4 text-[#FF6600]" />
                <h3 className="font-display font-bold text-sm">
                  Mark Student as Flown (Fly to MY)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingFlyLead(null)}
                aria-label="Cancel move to Fly to MY"
                className="p-1 rounded hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmFly} className="p-5 space-y-4 text-xs">
              <p className="text-slate-600 leading-relaxed">
                Moving <strong className="text-slate-900">{pendingFlyLead.full_name}</strong> to{' '}
                <strong>Fly to MY</strong> sets status to <strong>Fly</strong> and locks arrival details against automatic Master Sheet overwrites.
              </p>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Arrival Status</label>
                <select
                  value={arrivalStatus}
                  onChange={(e) => setArrivalStatus(e.target.value as ArrivalStatus)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                >
                  <option value="In Malaysia">In Malaysia</option>
                  <option value="Arrived">Arrived</option>
                </select>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Arrival Date &amp; Time
                </label>
                <input
                  type="datetime-local"
                  value={arrivalDatetime}
                  onChange={(e) => setArrivalDatetime(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono text-slate-900"
                />
              </div>

              {!isOwner && (
                <p className="text-[11px] text-amber-700">
                  Once saved as Fly, only the Owner can change arrival details later.
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setPendingFlyLead(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingFly}
                  className="px-4 py-2 rounded-lg bg-[#FF6600] hover:bg-[#e55a00] text-white font-semibold disabled:opacity-60"
                >
                  {savingFly ? 'Saving...' : 'Confirm Fly to MY'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
