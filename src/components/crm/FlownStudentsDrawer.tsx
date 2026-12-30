import React, { useMemo, useState } from 'react';
import { X, Download, Plane, Building2 } from 'lucide-react';
import type { LeadRecord } from '../../types/admissions';

interface FlownStudentsDrawerProps {
  open: boolean;
  onClose: () => void;
  leads: LeadRecord[];
  isOwner: boolean;
  exporting: boolean;
  onExportFlownCsv: () => void;
  onSelectLead: (leadId: string) => void;
}

export const FlownStudentsDrawer: React.FC<FlownStudentsDrawerProps> = ({
  open,
  onClose,
  leads,
  isOwner,
  exporting,
  onExportFlownCsv,
  onSelectLead,
}) => {
  const [selectedUniversity, setSelectedUniversity] = useState<string>('ALL');

  const flownLeads = useMemo(
    () =>
      leads
        .filter((l) => l.lead_status === 'Fly' || l.lead_stage === 'Fly to MY')
        .sort((a, b) => (b.arrival_datetime || b.updated_at || '').localeCompare(a.arrival_datetime || a.updated_at || '')),
    [leads]
  );

  const universityBreakdown = useMemo(() => {
    const counts = new Map<string, number>();
    flownLeads.forEach((l) => {
      const uni = (l.university || 'Unspecified').trim();
      counts.set(uni, (counts.get(uni) || 0) + 1);
    });
    return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
  }, [flownLeads]);

  const visibleLeads = useMemo(() => {
    if (selectedUniversity === 'ALL') return flownLeads;
    return flownLeads.filter((l) => (l.university || 'Unspecified').trim() === selectedUniversity);
  }, [flownLeads, selectedUniversity]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 flex justify-end">
      <div className="bg-white w-full max-w-2xl h-full shadow-2xl border-l border-slate-200 flex flex-col">
        <div className="px-6 py-4 bg-[#003366] text-white flex items-start justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2 text-xs text-blue-200 font-medium">
              <Plane className="w-3.5 h-3.5 text-[#FF6600]" />
              <span>Flown Students Archive</span>
            </div>
            <h2 className="font-display font-bold text-lg mt-0.5 tabular-nums">
              {flownLeads.length} Students Flown to Malaysia
            </h2>
            <p className="text-xs text-blue-100 mt-0.5">
              Protected against automatic Master Sheet overwrites
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {isOwner && (
              <button
                type="button"
                disabled={exporting || flownLeads.length === 0}
                onClick={onExportFlownCsv}
                className="px-3 py-1.5 rounded-lg bg-[#FF6600] hover:bg-[#e55a00] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{exporting ? 'Exporting...' : 'Export Flown CSV'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Flown Students archive"
              className="p-2 rounded-lg hover:bg-white/10 text-white"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="p-5 border-b border-slate-200 bg-slate-50 space-y-3 shrink-0">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Building2 className="w-3.5 h-3.5 text-[#003366]" />
            <span>Breakdown by University</span>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedUniversity('ALL')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap tabular-nums ${
                selectedUniversity === 'ALL'
                  ? 'bg-[#003366] text-white border-[#003366]'
                  : 'bg-white text-slate-700 border-slate-200 hover:border-[#003366]'
              }`}
            >
              All ({flownLeads.length})
            </button>
            {universityBreakdown.map(([uni, count]) => (
              <button
                key={uni}
                type="button"
                onClick={() => setSelectedUniversity(uni)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap tabular-nums ${
                  selectedUniversity === uni
                    ? 'bg-[#003366] text-white border-[#003366]'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-[#003366]'
                }`}
              >
                {uni} ({count})
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {visibleLeads.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No flown students found for this filter yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden">
              {visibleLeads.map((student) => (
                <button
                  key={student.id}
                  type="button"
                  onClick={() => {
                    onClose();
                    onSelectLead(student.id);
                  }}
                  className="w-full text-left p-4 bg-white hover:bg-slate-50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold text-sm text-slate-900 truncate">
                      {student.full_name}
                    </div>
                    <div className="text-xs text-slate-600 truncate">
                      {student.university || 'Malaysia University'} ·{' '}
                      {student.programme || student.preferred_field || student.degree_level}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {student.whatsapp || '—'} · Intake: {student.intake || student.target_intake || '—'} · Counselor:{' '}
                      {student.counselor || student.assignedToName || 'Unassigned'}
                    </div>
                  </div>
                  <div className="text-left sm:text-right shrink-0 space-y-0.5">
                    <div className="text-xs font-semibold text-emerald-700">
                      {student.arrival_status || 'Flown'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                      {student.arrival_datetime
                        ? new Date(student.arrival_datetime).toLocaleString()
                        : 'Arrival time pending'}
                    </div>
                    {typeof student.fees_paid_rm === 'number' && student.fees_paid_rm > 0 && (
                      <div className="text-[11px] font-mono text-[#003366] tabular-nums">
                        RM {student.fees_paid_rm.toLocaleString('en-MY')}
                      </div>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
