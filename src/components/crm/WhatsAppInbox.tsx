import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Send,
  RefreshCw,
  Lock,
  StickyNote,
  ExternalLink,
  UserPlus,
  Search,
  Clock,
} from 'lucide-react';
import {
  KHULNA_COUNSELORS,
  LEAD_STAGES,
  LEAD_STATUSES,
  type LeadRecord,
  type LeadStage,
  type LeadStatus,
  type WhatsAppMessage,
  type WhatsAppViewingLock,
} from '../../types/admissions';
import {
  acquireWhatsAppLockViaApi,
  markThreadReadViaApi,
  releaseWhatsAppLockViaApi,
  type CounselorSummary,
} from '../../lib/crmStore';

interface WhatsAppInboxProps {
  firebaseUser: User | null;
  isOwner: boolean;
  displayName: string;
  leads: LeadRecord[];
  counselors: CounselorSummary[];
  messages: WhatsAppMessage[];
  locks: WhatsAppViewingLock[];
  activeLeadId: string;
  onSelectLeadId: (leadId: string) => void;
  onRefresh: () => void;
  refreshing: boolean;
  onSendMessage: (payload: {
    leadId: string;
    phone: string;
    body: string;
    isWhisper: boolean;
  }) => Promise<void>;
  onClaimLead: (lead: LeadRecord) => Promise<void>;
  onUpdateLead: (lead: LeadRecord, patch: Partial<LeadRecord>, msg?: string) => Promise<void>;
  onOpenFullDrawer: (leadId: string) => void;
}

interface QuickTemplate {
  id: string;
  label: string;
  lang: 'EN' | 'BN';
  body: string;
}

const QUICK_TEMPLATES: QuickTemplate[] = [
  {
    id: 'khulna-visit-en',
    label: 'Khulna Office Visit',
    lang: 'EN',
    body: 'Assalamu Alaikum! Thank you for contacting 4U Education BD. Would you like to book a free counseling visit at our Khulna office this week? Please share your preferred day & time.',
  },
  {
    id: 'khulna-visit-bn',
    label: 'খুলনা অফিস ভিজিট',
    lang: 'BN',
    body: 'আসসালামু আলাইকুম! 4U Education BD-তে যোগাযোগ করার জন্য ধন্যবাদ। এই সপ্তাহে আমাদের খুলনা অফিসে ফ্রি কাউন্সেলিংয়ের জন্য আসতে চাইলে আপনার সুবিধাজনক দিন ও সময় জানান।',
  },
  {
    id: 'checklist-en',
    label: 'Malaysia Checklist',
    lang: 'EN',
    body: 'To start your Malaysia university application, please send clear scans of: 1) Passport (all pages), 2) SSC/HSC/Bachelor certificates & transcripts, 3) White-background photo, and 4) IELTS/MOI (if available).',
  },
  {
    id: 'offer-followup-en',
    label: 'UNITAR / UIU / MSU Offer',
    lang: 'EN',
    body: 'Hello! Just following up on your Malaysia Offer Letter (LOE) for UNITAR / UIU / MSU. Have you reviewed the offer details so we can proceed to your EMGS submission?',
  },
  {
    id: 'emgs-arrival-bn',
    label: 'EMGS 70% ও ফ্লাইট আপডেট',
    lang: 'BN',
    body: 'আপনার EMGS প্রগ্রেস এখন গুরুত্বপূর্ণ ধাপে রয়েছে! অনুগ্রহ করে আপনার পাসপোর্ট, ফ্লাইট টিকেটের তথ্য এবং মালয়েশিয়ায় পৌঁছানোর তারিখ কনফার্ম করুন যাতে আমাদের টিম এয়ারপোর্ট পিকআপ ও অ্যারাইভাল সহায়তা দিতে পারে।',
  },
];

function phoneDigits(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.startsWith('01') && digits.length === 11) return `88${digits}`;
  if (digits.startsWith('1') && digits.length === 10) return `880${digits}`;
  return digits;
}

function formatWaitTime(iso: string | undefined): string {
  if (!iso) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'now';
  if (diffMin < 60) return `${diffMin}m`;
  const h = Math.floor(diffMin / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return `${d}d`;
}

export const WhatsAppInbox: React.FC<WhatsAppInboxProps> = ({
  firebaseUser,
  isOwner,
  leads,
  counselors,
  messages,
  locks,
  activeLeadId,
  onSelectLeadId,
  onRefresh,
  refreshing,
  onSendMessage,
  onClaimLead,
  onUpdateLead,
  onOpenFullDrawer,
}) => {
  const [queueFilter, setQueueFilter] = useState<string>(isOwner ? 'ALL' : 'MINE');
  const [queueSearch, setQueueSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [isWhisper, setIsWhisper] = useState(false);
  const [sending, setSending] = useState(false);
  const [lockState, setLockState] = useState<{ lockedByOther: boolean; holder?: string }>({
    lockedByOther: false,
  });

  // Inline Right-Pane CRM fields
  const [inlineFollowUp, setInlineFollowUp] = useState('');
  const [inlineRemarks, setInlineRemarks] = useState('');
  const [savingInline, setSavingInline] = useState(false);

  const threadEndRef = useRef<HTMLDivElement | null>(null);

  const agentTabs = useMemo(() => {
    if (!isOwner) {
      return [
        { key: 'MINE', label: 'My Chats' },
        { key: 'UNASSIGNED', label: 'Unassigned' },
      ];
    }
    const seen = new Set<string>();
    const tabs: Array<{ key: string; label: string }> = [
      { key: 'ALL', label: 'All Agents' },
      { key: 'UNASSIGNED', label: 'Unassigned' },
    ];
    KHULNA_COUNSELORS.forEach((name) => {
      seen.add(name.toLowerCase());
      tabs.push({ key: `name:${name}`, label: name });
    });
    counselors.forEach((c) => {
      if (c.displayName && !seen.has(c.displayName.toLowerCase())) {
        seen.add(c.displayName.toLowerCase());
        tabs.push({ key: `uid:${c.uid}`, label: c.displayName });
      }
    });
    return tabs;
  }, [isOwner, counselors]);

  // Pre-compute unread counts & latest message per lead
  const threadMetaByLead = useMemo(() => {
    const map = new Map<
      string,
      { lastMessage?: WhatsAppMessage; unreadCount: number; lastStudentAt?: string }
    >();
    const myUid = firebaseUser?.uid || '';

    leads.forEach((lead) => {
      const leadDigits = phoneDigits(lead.whatsapp);
      const threadMsgs = messages.filter(
        (m) =>
          m.leadId === lead.id ||
          (leadDigits.length >= 8 && phoneDigits(m.phone) === leadDigits)
      );
      if (threadMsgs.length === 0) {
        map.set(lead.id, { unreadCount: 0 });
        return;
      }
      const sorted = [...threadMsgs].sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
      const lastMessage = sorted[sorted.length - 1];
      const unreadCount = sorted.filter(
        (m) =>
          m.sender === 'student' &&
          !m.isWhisper &&
          (!Array.isArray(m.readBy) || !m.readBy.includes(myUid))
      ).length;
      const lastStudentMsg = [...sorted].reverse().find((m) => m.sender === 'student');
      map.set(lead.id, {
        lastMessage,
        unreadCount,
        lastStudentAt: lastStudentMsg?.timestamp,
      });
    });

    return map;
  }, [leads, messages, firebaseUser?.uid]);

  const queueLeads = useMemo(() => {
    const q = queueSearch.trim().toLowerCase();
    return leads
      .filter((lead) => {
        const isUnassigned = !lead.assignedTo || lead.assignedTo === 'unassigned';
        if (queueFilter === 'UNASSIGNED') {
          if (!isUnassigned) return false;
        } else if (queueFilter === 'MINE') {
          if (lead.assignedTo !== firebaseUser?.uid) return false;
        } else if (queueFilter.startsWith('name:')) {
          const targetName = queueFilter.slice(5).toLowerCase();
          const leadCounselor = (lead.counselor || lead.assignedToName || '').toLowerCase();
          if (leadCounselor !== targetName) return false;
        } else if (queueFilter.startsWith('uid:')) {
          const targetUid = queueFilter.slice(4);
          if (lead.assignedTo !== targetUid) return false;
        }
        if (q) {
          const match =
            lead.full_name.toLowerCase().includes(q) ||
            lead.whatsapp.toLowerCase().includes(q) ||
            (lead.university || '').toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aTime = threadMetaByLead.get(a.id)?.lastMessage?.timestamp || a.updated_at || '';
        const bTime = threadMetaByLead.get(b.id)?.lastMessage?.timestamp || b.updated_at || '';
        return bTime.localeCompare(aTime);
      });
  }, [leads, queueFilter, queueSearch, firebaseUser?.uid, threadMetaByLead]);

  const activeLead = useMemo(
    () => leads.find((l) => l.id === activeLeadId) || null,
    [leads, activeLeadId]
  );

  // Sync inline CRM fields when switching threads
  useEffect(() => {
    if (!activeLead) return;
    setInlineFollowUp(activeLead.follow_up_date || activeLead.nextFollowUpAt || '');
    setInlineRemarks(activeLead.remarks || activeLead.notes || '');
  }, [activeLead]);

  // 45s TTL viewing lock heartbeat + mark-as-read on active thread
  useEffect(() => {
    if (!firebaseUser || !activeLeadId) {
      setLockState({ lockedByOther: false });
      return;
    }
    let cancelled = false;
    const pingLock = async () => {
      try {
        const res = await acquireWhatsAppLockViaApi(activeLeadId, firebaseUser);
        if (!cancelled) {
          setLockState({
            lockedByOther: Boolean(res.lockedByOther),
            holder: res.lock?.displayName,
          });
        }
      } catch {
        // Ignore transient lock error
      }
    };

    void pingLock();
    void markThreadReadViaApi(activeLeadId, firebaseUser).catch(() => undefined);
    const heartbeat = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pingLock();
      }
    }, 15_000);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      void releaseWhatsAppLockViaApi(activeLeadId, firebaseUser).catch(() => undefined);
    };
  }, [firebaseUser, activeLeadId]);

  const activeThreadMessages = useMemo(() => {
    if (!activeLead) return [];
    const targetDigits = phoneDigits(activeLead.whatsapp);
    return messages
      .filter(
        (m) =>
          m.leadId === activeLead.id ||
          (targetDigits.length >= 8 && phoneDigits(m.phone) === targetDigits)
      )
      .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''));
  }, [messages, activeLead]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeThreadMessages.length, activeLeadId]);

  // Also check server-polled locks map for visual badge in queue list
  const lockByLead = useMemo(() => {
    const map = new Map<string, WhatsAppViewingLock>();
    locks.forEach((lk) => {
      if (lk.uid !== firebaseUser?.uid) {
        map.set(lk.leadId, lk);
      }
    });
    return map;
  }, [locks, firebaseUser?.uid]);

  const activeOtherLock = activeLead ? lockByLead.get(activeLead.id) : undefined;
  const displayLockHolder = lockState.lockedByOther
    ? lockState.holder || activeOtherLock?.displayName
    : activeOtherLock?.displayName;

  const isUnassignedActive = Boolean(
    activeLead && (!activeLead.assignedTo || activeLead.assignedTo === 'unassigned')
  );
  const canSendPublicReply = Boolean(
    activeLead && (isOwner || activeLead.assignedTo === firebaseUser?.uid)
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeLead || !draft.trim()) return;
    if (!isWhisper && !canSendPublicReply) return;
    setSending(true);
    try {
      await onSendMessage({
        leadId: activeLead.id,
        phone: activeLead.whatsapp,
        body: draft.trim(),
        isWhisper,
      });
      setDraft('');
    } finally {
      setSending(false);
    }
  };

  const handleSaveInlineCrm = async () => {
    if (!activeLead) return;
    setSavingInline(true);
    try {
      await onUpdateLead(
        activeLead,
        {
          follow_up_date: inlineFollowUp,
          nextFollowUpAt: inlineFollowUp,
          remarks: inlineRemarks,
          notes: inlineRemarks,
        },
        `Updated follow-up details for ${activeLead.full_name}`
      );
    } finally {
      setSavingInline(false);
    }
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[640px] max-h-[78vh]">
      {/* LEFT PANE: Agent Tabs & Conversation Queue */}
      <aside className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col min-h-[260px]">
        <div className="p-3 border-b border-slate-200 space-y-2.5 bg-slate-50">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-bold text-xs text-[#003366]">Shared Queue</h2>
            <button
              type="button"
              onClick={onRefresh}
              disabled={refreshing}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-[#003366] whitespace-nowrap"
            >
              <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>

          <div className="flex gap-1 overflow-x-auto pb-1">
            {agentTabs.map((tab) => {
              const active = queueFilter === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setQueueFilter(tab.key)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-[#003366] text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:border-[#003366]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
            <input
              type="text"
              value={queueSearch}
              onChange={(e) => setQueueSearch(e.target.value)}
              placeholder="Search student or phone..."
              className="w-full pl-8 pr-2.5 py-1.5 rounded-md border border-slate-200 bg-white text-[11px] text-slate-900 focus:outline-none focus:border-[#003366]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {queueLeads.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              No conversations in this queue.
            </div>
          ) : (
            queueLeads.map((lead) => {
              const meta = threadMetaByLead.get(lead.id);
              const selected = lead.id === activeLeadId;
              const otherViewing = lockByLead.get(lead.id);
              const waitLabel = formatWaitTime(meta?.lastStudentAt || meta?.lastMessage?.timestamp);
              return (
                <button
                  key={lead.id}
                  type="button"
                  onClick={() => onSelectLeadId(lead.id)}
                  className={`w-full text-left px-3.5 py-3 transition-colors space-y-1 ${
                    selected ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-xs text-slate-900 truncate">
                      {lead.full_name}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {waitLabel && (
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 inline-flex items-center gap-0.5">
                          <Clock className="w-2.5 h-2.5" />
                          {waitLabel}
                        </span>
                      )}
                      {(meta?.unreadCount || 0) > 0 && (
                        <span className="px-1.5 py-0.5 rounded bg-[#FF6600] text-white text-[10px] font-bold tabular-nums">
                          {meta!.unreadCount}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 truncate">
                    {lead.whatsapp || 'No phone'}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
                    <span className="truncate">
                      {lead.counselor || lead.assignedToName || 'Unassigned'}
                    </span>
                    {otherViewing && (
                      <span className="text-amber-700 font-semibold whitespace-nowrap">
                        {otherViewing.displayName} viewing
                      </span>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>

      {/* CENTER PANE: Message Stream, Whisper Notes & EN/BN Quick Templates */}
      <section className="lg:col-span-6 border-b lg:border-b-0 lg:border-r border-slate-200 flex flex-col bg-slate-50/40 min-h-[380px]">
        <header className="px-4 py-3 border-b border-slate-200 bg-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="font-semibold text-sm text-[#003366] truncate">
              {activeLead ? activeLead.full_name : 'Select a conversation'}
            </div>
            <div className="text-[11px] text-slate-500 truncate font-mono">
              {activeLead
                ? `${activeLead.whatsapp || 'No phone'} · ${activeLead.lead_stage}`
                : 'Auto-refreshing every 12s'}
            </div>
          </div>
          {displayLockHolder && (
            <div className="px-2.5 py-1 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 whitespace-nowrap">
              <Lock className="w-3 h-3" />
              <span>{displayLockHolder} viewing</span>
            </div>
          )}
        </header>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {!activeLead ? (
            <div className="py-16 text-center text-xs text-slate-500">
              Select a student on the left or click the WhatsApp icon on any Kanban card.
            </div>
          ) : activeThreadMessages.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              No messages logged for this student yet. Use a quick-reply template or post an internal Whisper Note below.
            </div>
          ) : (
            activeThreadMessages.map((msg) => {
              const whisper = Boolean(msg.isWhisper || msg.deliveryStatus === 'internal');
              const isOutbound = msg.sender === 'counselor' && !whisper;
              return (
                <div
                  key={msg.id}
                  className={`flex ${whisper ? 'justify-center' : isOutbound ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-xs space-y-1 border ${
                      whisper
                        ? 'bg-amber-50 border-amber-300 text-amber-950 w-full'
                        : isOutbound
                        ? 'bg-[#003366] border-[#003366] text-white'
                        : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    {whisper && (
                      <div className="text-[10px] font-bold uppercase tracking-wide text-amber-800 inline-flex items-center gap-1">
                        <StickyNote className="w-3 h-3" />
                        <span>Internal Whisper Note (Staff Only · Never sent to WhatsApp)</span>
                      </div>
                    )}
                    <div className="whitespace-pre-wrap leading-relaxed">{msg.body}</div>
                    <div
                      className={`text-[10px] font-mono tabular-nums ${
                        whisper
                          ? 'text-amber-700'
                          : isOutbound
                          ? 'text-blue-200'
                          : 'text-slate-400'
                      }`}
                    >
                      {msg.counselorName || (msg.sender === 'student' ? 'Student' : 'Staff')} ·{' '}
                      {msg.timestamp ? new Date(msg.timestamp).toLocaleString() : ''} ·{' '}
                      {msg.deliveryStatus}
                    </div>
                  </div>
                </div>
              );
            })
          )}
          <div ref={threadEndRef} />
        </div>

        {/* Quick-Reply Templates (EN / BN) */}
        {activeLead && (
          <div className="px-3.5 py-2 border-t border-slate-200 bg-white flex gap-1.5 overflow-x-auto">
            {QUICK_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setIsWhisper(false);
                  setDraft(tpl.body);
                }}
                className="px-2.5 py-1 rounded-md border border-slate-200 hover:border-[#003366] bg-slate-50 text-[11px] font-medium text-slate-700 whitespace-nowrap shrink-0"
              >
                <span className="font-mono text-[10px] text-[#FF6600] mr-1">{tpl.lang}</span>
                {tpl.label}
              </button>
            ))}
          </div>
        )}

        {/* Composer */}
        <form
          onSubmit={handleSubmit}
          className={`p-3 border-t border-slate-200 space-y-2 shrink-0 ${
            isWhisper ? 'bg-amber-50/80' : 'bg-white'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex rounded-md border border-slate-200 p-0.5 bg-slate-100">
              <button
                type="button"
                onClick={() => setIsWhisper(false)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  !isWhisper ? 'bg-white text-[#003366] border border-slate-200' : 'text-slate-600'
                }`}
              >
                WhatsApp Reply
              </button>
              <button
                type="button"
                onClick={() => setIsWhisper(true)}
                className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                  isWhisper ? 'bg-amber-300 text-amber-950' : 'text-slate-600'
                }`}
              >
                <StickyNote className="w-3 h-3" />
                <span>Whisper Note</span>
              </button>
            </div>

            {!isWhisper && activeLead && !canSendPublicReply && (
              <span className="text-[11px] font-medium text-amber-700 truncate">
                Claim this chat to reply publicly
              </span>
            )}
          </div>

          <div className="flex gap-2">
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              disabled={!activeLead}
              placeholder={
                isWhisper
                  ? 'Write a yellow internal note visible only to 4U staff...'
                  : 'Type WhatsApp message to student...'
              }
              className={`flex-1 px-3 py-2 rounded-lg border text-xs resize-none focus:outline-none ${
                isWhisper
                  ? 'bg-white border-amber-300 focus:border-amber-500'
                  : 'bg-white border-slate-300 focus:border-[#003366]'
              }`}
            />
            <button
              type="submit"
              disabled={sending || !activeLead || !draft.trim() || (!isWhisper && !canSendPublicReply)}
              className={`px-4 rounded-lg text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50 ${
                isWhisper
                  ? 'bg-amber-600 hover:bg-amber-700'
                  : 'bg-[#FF6600] hover:bg-[#e55a00]'
              }`}
            >
              <Send className="w-3.5 h-3.5" />
              <span>{sending ? '...' : isWhisper ? 'Save Note' : 'Send'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* RIGHT PANE: Auto-Matched Student CRM Card & Inline Controls */}
      <aside className="lg:col-span-3 bg-white flex flex-col overflow-y-auto p-4 space-y-4">
        {!activeLead ? (
          <div className="py-12 text-center text-xs text-slate-500">
            Student CRM dossier will appear here automatically.
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200">
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-slate-400">{activeLead.id}</div>
                <h3 className="font-display font-bold text-sm text-[#003366] truncate">
                  {activeLead.full_name}
                </h3>
                <div className="text-[11px] text-slate-600 truncate">
                  {activeLead.university || activeLead.target_country || 'Malaysia'}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {activeLead.programme || activeLead.preferred_field || activeLead.degree_level}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenFullDrawer(activeLead.id)}
                title="Open full student dossier"
                className="p-1.5 rounded-md border border-slate-200 hover:border-[#003366] text-[#003366] shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>

            {isUnassignedActive && (
              <button
                type="button"
                onClick={() => void onClaimLead(activeLead)}
                className="w-full py-2 px-3 rounded-lg bg-[#003366] hover:bg-[#00264d] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>Claim This Chat &amp; Lead</span>
              </button>
            )}

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Pipeline Stage
                </label>
                <select
                  value={activeLead.lead_stage}
                  onChange={(e) =>
                    void onUpdateLead(
                      activeLead,
                      { lead_stage: e.target.value as LeadStage },
                      `Moved ${activeLead.full_name} to ${e.target.value}`
                    )
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-900"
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
                  Lead Status
                </label>
                <select
                  value={activeLead.lead_status}
                  onChange={(e) =>
                    void onUpdateLead(
                      activeLead,
                      { lead_status: e.target.value as LeadStatus },
                      `Updated status to ${e.target.value}`
                    )
                  }
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-medium text-slate-900"
                >
                  {LEAD_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>

              {isOwner && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                    Assigned Counselor
                  </label>
                  <select
                    value={activeLead.assignedTo || 'unassigned'}
                    onChange={(e) => {
                      const val = e.target.value;
                      const match = counselors.find((c) => c.uid === val);
                      const nextName =
                        val === 'unassigned' ? 'Unassigned' : match?.displayName || val;
                      void onUpdateLead(
                        activeLead,
                        { assignedTo: val, assignedToName: nextName, counselor: nextName },
                        `Reassigned to ${nextName}`
                      );
                    }}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs text-slate-900"
                  >
                    <option value="unassigned">Unassigned</option>
                    {counselors.map((c) => (
                      <option key={c.uid} value={c.uid}>
                        {c.displayName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Follow-Up Date
                </label>
                <input
                  type="date"
                  value={inlineFollowUp ? inlineFollowUp.slice(0, 10) : ''}
                  onChange={(e) => setInlineFollowUp(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                  Remarks
                </label>
                <textarea
                  rows={3}
                  value={inlineRemarks}
                  onChange={(e) => setInlineRemarks(e.target.value)}
                  placeholder="Quick counseling remarks..."
                  className="w-full px-2.5 py-2 rounded-lg border border-slate-300 bg-white text-xs"
                />
              </div>

              <button
                type="button"
                disabled={savingInline}
                onClick={() => void handleSaveInlineCrm()}
                className="w-full py-2 px-3 rounded-lg bg-[#003366] hover:bg-[#00264d] disabled:opacity-60 text-white text-xs font-semibold"
              >
                {savingInline ? 'Saving...' : 'Save CRM Card'}
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
};
