import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Briefcase,
  CheckCircle2,
  Eye,
  FileText,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { getFreshIdToken } from '../lib/firebase';

export type AdminAgentStatus = 'pending' | 'approved' | 'rejected' | 'suspended';

export interface AdminAgentRow {
  uid: string;
  memberCode: string;
  fullName: string;
  agencyName: string;
  email: string;
  phone: string;
  agentType: 'company' | 'individual';
  status: AdminAgentStatus;
  nidMasked: string;
  tradeLicenseMasked: string;
  hasNidFile: boolean;
  hasTradeLicenseFile: boolean;
  nidContentType: string | null;
  tradeLicenseContentType: string | null;
  consentAcceptedAt: string | null;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface OwnerAgentsTabProps {
  firebaseUser: User | null;
  onNotify: (msg: string) => void;
}

interface ViewerState {
  agentLabel: string;
  docType: 'nid' | 'tradeLicense';
  url: string;
  contentType: string;
}

export const OwnerAgentsTab: React.FC<OwnerAgentsTabProps> = ({ firebaseUser, onNotify }) => {
  const [statusFilter, setStatusFilter] = useState<'all' | AdminAgentStatus>('all');
  const [agents, setAgents] = useState<AdminAgentRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [decisionUid, setDecisionUid] = useState<string | null>(null);
  const [noteByUid, setNoteByUid] = useState<Record<string, string>>({});
  const [revealedByUid, setRevealedByUid] = useState<
    Record<string, { nidNumber: string; tradeLicenseNumber: string }>
  >({});
  const [revealingUid, setRevealingUid] = useState<string | null>(null);
  const [viewer, setViewer] = useState<ViewerState | null>(null);
  const [loadingDocKey, setLoadingDocKey] = useState<string | null>(null);

  const loadAgents = useCallback(async () => {
    if (!firebaseUser) return;
    setLoading(true);
    setError('');
    try {
      const idToken = await getFreshIdToken(firebaseUser, true);
      if (!idToken) {
        throw new Error('Unable to read Firebase ID token. Please sign in again.');
      }
      const query = statusFilter === 'all' ? '' : `?status=${encodeURIComponent(statusFilter)}`;
      const resp = await fetch(`/api/admin/agents${query}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        agents?: AdminAgentRow[];
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || `Failed to load agents (${resp.status})`);
      }
      setAgents(Array.isArray(json.agents) ? json.agents : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load partner agents.');
      setAgents([]);
    } finally {
      setLoading(false);
    }
  }, [firebaseUser, statusFilter]);

  useEffect(() => {
    void loadAgents();
  }, [loadAgents]);

  // Revoke any Blob Object URL on unmount or modal close to prevent memory/KYC leaks
  useEffect(() => {
    return () => {
      if (viewer?.url) {
        URL.revokeObjectURL(viewer.url);
      }
    };
  }, [viewer]);

  const closeViewer = () => {
    if (viewer?.url) {
      URL.revokeObjectURL(viewer.url);
    }
    setViewer(null);
  };

  const handleViewDoc = async (agent: AdminAgentRow, docType: 'nid' | 'tradeLicense') => {
    if (!firebaseUser) return;
    const key = `${agent.uid}:${docType}`;
    setLoadingDocKey(key);
    try {
      const idToken = await getFreshIdToken(firebaseUser);
      if (!idToken) throw new Error('Please sign in again.');
      const resp = await fetch(
        `/api/admin/agents/${encodeURIComponent(agent.uid)}/kyc/${docType}/file`,
        {
          headers: { Authorization: `Bearer ${idToken}` },
        }
      );
      if (!resp.ok) {
        const errJson = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errJson.error || `Document unavailable (${resp.status})`);
      }
      const contentType = resp.headers.get('content-type') || 'image/png';
      const blob = await resp.blob();
      if (viewer?.url) URL.revokeObjectURL(viewer.url);
      const url = URL.createObjectURL(blob);
      setViewer({
        agentLabel: `${agent.memberCode || agent.fullName} — ${agent.agencyName}`,
        docType,
        url,
        contentType,
      });
      onNotify(`Opened ${docType === 'nid' ? 'NID' : 'Trade License'} (recorded in audit log).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to view KYC document.');
    } finally {
      setLoadingDocKey(null);
    }
  };

  const handleToggleReveal = async (agent: AdminAgentRow) => {
    if (revealedByUid[agent.uid]) {
      setRevealedByUid((prev) => {
        const next = { ...prev };
        delete next[agent.uid];
        return next;
      });
      return;
    }
    if (!firebaseUser) return;
    setRevealingUid(agent.uid);
    try {
      const idToken = await getFreshIdToken(firebaseUser);
      if (!idToken) throw new Error('Please sign in again.');
      const resp = await fetch(
        `/api/admin/agents/${encodeURIComponent(agent.uid)}/kyc/reveal`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${idToken}` },
        }
      );
      const json = (await resp.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        nidNumber?: string;
        tradeLicenseNumber?: string;
      };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || `Reveal failed (${resp.status})`);
      }
      setRevealedByUid((prev) => ({
        ...prev,
        [agent.uid]: {
          nidNumber: json.nidNumber || '—',
          tradeLicenseNumber: json.tradeLicenseNumber || '—',
        },
      }));
      onNotify(`Revealed NID/trade license for ${agent.memberCode || agent.fullName} (audit logged).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to reveal KYC numbers.');
    } finally {
      setRevealingUid(null);
    }
  };

  const handleDecision = async (
    agent: AdminAgentRow,
    decision: 'approved' | 'rejected' | 'suspended'
  ) => {
    if (!firebaseUser) return;
    const note = (noteByUid[agent.uid] || '').trim();
    if (decision === 'rejected' && note.length < 5) {
      onNotify('Please enter a rejection reason (at least 5 characters) before rejecting an agent.');
      return;
    }
    setDecisionUid(agent.uid);
    try {
      const idToken = await getFreshIdToken(firebaseUser);
      if (!idToken) throw new Error('Please sign in again.');
      const resp = await fetch(
        `/api/admin/agents/${encodeURIComponent(agent.uid)}/decision`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ decision, note: note || undefined }),
        }
      );
      const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!resp.ok || !json.ok) {
        throw new Error(json.error || `Failed to update status (${resp.status})`);
      }
      onNotify(
        `Agent ${agent.memberCode || agent.fullName} marked ${decision}${
          decision !== 'approved' ? ' (refresh tokens revoked).' : '.'
        }`
      );
      await loadAgents();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Decision update failed.');
    } finally {
      setDecisionUid(null);
    }
  };

  const statusColorClass = (status: AdminAgentStatus) => {
    if (status === 'approved') return 'text-emerald-700 font-bold';
    if (status === 'rejected') return 'text-red-700 font-bold';
    if (status === 'suspended') return 'text-slate-700 font-bold';
    return 'text-amber-700 font-bold';
  };

  const isPdf = (contentType: string) => contentType.toLowerCase().includes('pdf');

  return (
    <div className="space-y-5">
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="p-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-display font-bold text-base text-[#08388C] flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-[#F97316]" />
              <span>Partner Agent KYC Verification</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              NID and trade license numbers are masked in list views. Every private document view and status decision is logged to the audit trail.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <select
              aria-label="Filter agents by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | AdminAgentStatus)}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-800"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="suspended">Suspended</option>
            </select>
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadAgents()}
              className="px-3 py-2 rounded-lg border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-slate-700 inline-flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {error && (
          <div className="mx-5 mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="py-3 px-4 font-semibold">Agent / Agency</th>
                <th className="py-3 px-4 font-semibold">Type</th>
                <th className="py-3 px-4 font-semibold">Masked NID</th>
                <th className="py-3 px-4 font-semibold">Trade License</th>
                <th className="py-3 px-4 font-semibold">KYC Files</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                <th className="py-3 px-4 font-semibold">Decision &amp; Note</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading && agents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    Loading partner agent applications...
                  </td>
                </tr>
              ) : agents.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No agent applications match the selected filter.
                  </td>
                </tr>
              ) : (
                agents.map((agent) => {
                  const busy = decisionUid === agent.uid;
                  return (
                    <tr key={agent.uid} className="align-top">
                      <td className="py-3.5 px-4 space-y-0.5 min-w-[200px]">
                        <div className="font-mono text-[11px] font-bold text-[#08388C]">
                          {agent.memberCode || 'Pending ID'}
                        </div>
                        <div className="font-semibold text-slate-900">{agent.agencyName}</div>
                        <div className="text-[11px] text-slate-600">{agent.fullName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{agent.email}</div>
                      </td>
                      <td className="py-3.5 px-4 capitalize text-slate-700 font-medium whitespace-nowrap">
                        {agent.agentType}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-800 whitespace-nowrap space-y-1">
                        <div>
                          {revealedByUid[agent.uid]?.nidNumber || agent.nidMasked || '—'}
                        </div>
                        <button
                          type="button"
                          disabled={revealingUid === agent.uid}
                          onClick={() => void handleToggleReveal(agent)}
                          className="text-[10px] font-sans font-semibold text-[#1D4ED8] hover:underline"
                        >
                          {revealingUid === agent.uid
                            ? 'Logging...'
                            : revealedByUid[agent.uid]
                            ? 'Hide (logged)'
                            : 'Reveal (logged)'}
                        </button>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-slate-800 whitespace-nowrap">
                        {revealedByUid[agent.uid]?.tradeLicenseNumber || agent.tradeLicenseMasked || '—'}
                      </td>
                      <td className="py-3.5 px-4 space-y-1.5 whitespace-nowrap">
                        {agent.hasNidFile ? (
                          <button
                            type="button"
                            disabled={loadingDocKey === `${agent.uid}:nid`}
                            onClick={() => void handleViewDoc(agent, 'nid')}
                            className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:border-[#1D4ED8] text-[11px] font-semibold text-[#08388C] inline-flex items-center gap-1"
                          >
                            <Eye className="w-3 h-3" />
                            <span>{loadingDocKey === `${agent.uid}:nid` ? 'Loading...' : 'View NID'}</span>
                          </button>
                        ) : (
                          <div className="text-[11px] text-slate-400">No NID file</div>
                        )}
                        {agent.hasTradeLicenseFile && (
                          <div>
                            <button
                              type="button"
                              disabled={loadingDocKey === `${agent.uid}:tradeLicense`}
                              onClick={() => void handleViewDoc(agent, 'tradeLicense')}
                              className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:border-[#1D4ED8] text-[11px] font-semibold text-[#08388C] inline-flex items-center gap-1"
                            >
                              <FileText className="w-3 h-3" />
                              <span>
                                {loadingDocKey === `${agent.uid}:tradeLicense`
                                  ? 'Loading...'
                                  : 'View License'}
                              </span>
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className={`capitalize ${statusColorClass(agent.status)}`}>
                          {agent.status}
                        </div>
                        {agent.reviewNote && (
                          <div className="text-[11px] text-slate-500 max-w-[160px] whitespace-normal mt-0.5">
                            {agent.reviewNote}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 min-w-[230px] space-y-2">
                        <input
                          type="text"
                          value={noteByUid[agent.uid] || ''}
                          onChange={(e) =>
                            setNoteByUid((prev) => ({ ...prev, [agent.uid]: e.target.value }))
                          }
                          placeholder="Review note (required to reject, min 5 chars)..."
                          className="w-full px-2.5 py-1.5 rounded-md border border-slate-200 text-[11px] text-slate-800"
                        />
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || agent.status === 'approved'}
                            onClick={() => void handleDecision(agent, 'approved')}
                            className="px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Approve</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy || agent.status === 'rejected'}
                            onClick={() => void handleDecision(agent, 'rejected')}
                            className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center gap-1"
                          >
                            <XCircle className="w-3 h-3" />
                            <span>Reject</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy || agent.status === 'suspended'}
                            onClick={() => void handleDecision(agent, 'suspended')}
                            className="px-2.5 py-1 rounded-md border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-45 text-slate-800 text-[11px] font-semibold"
                          >
                            Suspend
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Authenticated Private KYC Document Viewer Modal */}
      {viewer && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="KYC Document Viewer"
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="bg-white w-full max-w-3xl rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="bg-[#08388C] text-white px-5 py-3.5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-[11px] text-blue-200 uppercase font-semibold">
                  Private KYC Document · Audit Logged
                </div>
                <h3 className="font-display font-bold text-sm sm:text-base truncate">
                  {viewer.docType === 'nid' ? 'National ID (NID)' : 'Trade License'} — {viewer.agentLabel}
                </h3>
              </div>
              <button
                type="button"
                onClick={closeViewer}
                aria-label="Close document viewer"
                className="p-2 rounded-lg hover:bg-white/10 text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 bg-slate-100 flex-1 overflow-auto flex items-center justify-center min-h-[320px]">
              {isPdf(viewer.contentType) ? (
                <iframe
                  src={viewer.url}
                  title="Private KYC PDF"
                  className="w-full h-[65vh] rounded-lg border border-slate-300 bg-white"
                />
              ) : (
                <img
                  src={viewer.url}
                  alt={viewer.docType === 'nid' ? 'Agent NID document' : 'Agent trade license document'}
                  className="max-w-full max-h-[68vh] object-contain rounded-lg border border-slate-300 bg-white shadow-sm"
                />
              )}
            </div>

            <div className="px-5 py-3 bg-white border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-600">
              <span>Served directly via authenticated Owner proxy (no-store).</span>
              <button
                type="button"
                onClick={closeViewer}
                className="px-3.5 py-1.5 rounded-lg bg-[#08388C] text-white font-semibold"
              >
                Close Viewer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
