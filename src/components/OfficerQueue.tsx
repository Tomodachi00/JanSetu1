import { ArrowUpRight, Lock, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { AuditLogEntry, IncidentGroup, OverviewMetrics, Ticket } from '../core/types';
import { submitOfficerAction } from '../utils/api';
import {
  formatRelativeAge,
  formatStatusLabel,
  formatTimestamp,
  languageLabel,
  slaRiskLabel,
  slaRiskTextColor,
  statusTextColor,
} from '../utils/format';

interface OfficerQueueProps {
  tickets: Ticket[];
  incidentGroups: IncidentGroup[];
  auditLogs: AuditLogEntry[];
  metrics: OverviewMetrics;
  initialSelectedRef?: string;
  onRefreshState: () => Promise<void>;
  onOpenTrace: (traceId: string) => void;
}

type QueueFilter = 'all' | 'human_review' | 'sla_alerts' | 'duplicates' | 'resolved';

export function OfficerQueue({
  tickets,
  incidentGroups,
  auditLogs,
  metrics,
  initialSelectedRef,
  onRefreshState,
  onOpenTrace,
}: OfficerQueueProps) {
  const [filter, setFilter] = useState<QueueFilter>('all');
  const [search, setSearch] = useState('');
  const [selectedRef, setSelectedRef] = useState<string>(
    initialSelectedRef || tickets[0]?.ref_number || '',
  );
  const [actionNote, setActionNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (initialSelectedRef) {
      setSelectedRef(initialSelectedRef);
    }
  }, [initialSelectedRef]);

  const filteredTickets = tickets.filter((t) => {
    if (filter === 'human_review') {
      if (t.status !== 'human_review_hold' && t.status !== 'disputed' && t.status !== 'escalated') {
        return false;
      }
    } else if (filter === 'sla_alerts') {
      if (t.sla_prediction.risk_level === 'nominal') return false;
    } else if (filter === 'duplicates') {
      if (!t.root_incident_id) return false;
    } else if (filter === 'resolved') {
      if (t.status !== 'resolved' && t.status !== 'auto_resolved') return false;
    }

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      return (
        t.ref_number.toLowerCase().includes(q) ||
        t.taluka.toLowerCase().includes(q) ||
        t.department_name.toLowerCase().includes(q) ||
        t.subcategory.toLowerCase().includes(q) ||
        t.ai_summary.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const selectedTicket =
    tickets.find((t) => t.ref_number === selectedRef) ?? filteredTickets[0] ?? null;

  const ticketAudits = selectedTicket
    ? auditLogs.filter((a) => a.ticket_ref === selectedTicket.ref_number)
    : [];

  const linkedGroup = selectedTicket?.root_incident_id
    ? incidentGroups.find((g) => g.incident_id === selectedTicket.root_incident_id)
    : undefined;

  const handleAction = async (action: 'in_progress' | 'resolve' | 'escalate' | 'reopen') => {
    if (!selectedTicket || busy) return;
    if (action === 'resolve' && actionNote.trim().length < 3) {
      setFeedback('Enter a brief resolution note before closing this ticket.');
      return;
    }
    setBusy(true);
    setFeedback('');
    try {
      await submitOfficerAction({
        refNumber: selectedTicket.ref_number,
        action,
        note: actionNote.trim() || undefined,
      });
      await onRefreshState();
      setActionNote('');
      setFeedback(`Updated ${selectedTicket.ref_number} to ${action.replace(/_/g, ' ')}.`);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Officer & Admin Triage Queue
        </h1>
        <p className="text-sm text-slate-600">
          Review AI summaries, confidence scores, policy-gate holds, duplicate clusters, RAG precedents, and SLA warnings.
        </p>
      </div>

      {/* Flat KPI Row */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: 'Total Tickets', value: metrics.total_tickets, note: 'All active & closed' },
          {
            label: 'Human Review Hold',
            value: metrics.human_review_count + metrics.disputed_count,
            note: `${metrics.disputed_count} disputed`,
            accent: metrics.human_review_count + metrics.disputed_count > 0 ? 'text-red-700' : 'text-slate-900',
          },
          {
            label: 'SLA Breach Alerts',
            value: metrics.sla_alert_count,
            note: 'At risk or imminent',
            accent: metrics.sla_alert_count > 0 ? 'text-amber-700' : 'text-slate-900',
          },
          {
            label: 'Duplicate Groups',
            value: metrics.duplicate_group_count,
            note: 'Zero silent drops',
          },
          {
            label: 'Dispatched',
            value: metrics.auto_resolved_count,
            note: 'Work order sent; pending confirmation',
            accent: 'text-emerald-700',
          },
        ].map((kpi) => (
          <div
            key={kpi.label}
            className="rounded-xl border border-slate-200 bg-white px-4 py-3.5"
          >
            <div className="text-xs font-medium text-slate-500">{kpi.label}</div>
            <div className={`mt-1 font-display text-2xl font-bold tabular-nums ${kpi.accent ?? 'text-slate-900'}`}>
              {kpi.value}
            </div>
            <div className="mt-0.5 text-xs text-slate-400">{kpi.note}</div>
          </div>
        ))}
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1" role="tablist" aria-label="Filter queue">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'human_review', label: 'Human Review' },
              { id: 'sla_alerts', label: 'SLA Alerts' },
              { id: 'duplicates', label: 'Duplicates' },
              { id: 'resolved', label: 'Dispatched / Resolved' },
            ] as Array<{ id: QueueFilter; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              onClick={() => setFilter(tab.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" aria-hidden="true" />
          <label htmlFor="queue-search" className="sr-only">Search officer queue</label>
          <input
            id="queue-search"
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter ref, taluka, department…"
            className="w-full rounded-lg border border-slate-200 bg-white pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-700 focus:outline-none"
          />
        </div>
      </div>

      {/* Table + Inspector Split */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] items-start">
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                <tr>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Reference</th>
                  <th className="px-3.5 py-2.5 font-semibold">Grievance & Taluka</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">Status</th>
                  <th className="px-3.5 py-2.5 font-semibold whitespace-nowrap">SLA Risk</th>
                  <th className="px-3.5 py-2.5 text-right font-semibold whitespace-nowrap">Conf.</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTickets.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-slate-500">
                      No grievances match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredTickets.map((t) => {
                    const active = selectedTicket?.ref_number === t.ref_number;
                    return (
                      <tr
                        key={t.ref_number}
                        onClick={() => {
                          setSelectedRef(t.ref_number);
                          setFeedback('');
                        }}
                        className={`cursor-pointer transition-colors ${
                          active ? 'bg-blue-50/60' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {t.ref_number}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-400 tabular-nums">
                            {formatRelativeAge(t.created_at)}
                            {t.root_incident_id ? ` · ${t.root_incident_id.slice(-3)}` : ''}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top max-w-[190px]">
                          <div className="font-medium text-slate-900 truncate">
                            {t.subcategory}
                            {t.is_sensitive ? ' (Sensitive)' : ''}
                          </div>
                          <div className="mt-0.5 text-slate-500 truncate">
                            {t.taluka} · {t.department_name}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                          <span className={`font-semibold ${statusTextColor(t.status)}`}>
                            {formatStatusLabel(t.status)}
                          </span>
                          <div className="mt-0.5 text-[11px] text-slate-400 capitalize">
                            {t.sentiment}
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 align-top whitespace-nowrap">
                          <span className={`font-semibold ${slaRiskTextColor(t.sla_prediction.risk_level)}`}>
                            {slaRiskLabel(t.sla_prediction.risk_level)}
                          </span>
                          <div className="mt-0.5 text-[11px] font-mono text-slate-400 tabular-nums">
                            {t.sla_prediction.elapsed_hours}h / {t.sla_prediction.sla_hours}h
                          </div>
                        </td>
                        <td className="px-3.5 py-2.5 text-right align-top font-mono font-medium text-slate-700 tabular-nums whitespace-nowrap">
                          {Math.round(t.confidence * 100)}%
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Right: Ticket Inspector */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-5">
          {selectedTicket ? (
            <>
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-slate-900 tabular-nums">
                      {selectedTicket.ref_number}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className={`font-semibold ${statusTextColor(selectedTicket.status)}`}>
                      {formatStatusLabel(selectedTicket.status)}
                    </span>
                  </div>
                  <h2 className="mt-1 text-base font-semibold text-slate-900">
                    {selectedTicket.category_name}: {selectedTicket.subcategory}
                  </h2>
                  <div className="mt-1 text-xs text-slate-500">
                    {selectedTicket.taluka} · {selectedTicket.locality} ·{' '}
                    {languageLabel(selectedTicket.language).split(' ')[0]} · {selectedTicket.input_mode}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenTrace(selectedTicket.trace_id)}
                  className="shrink-0 inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-blue-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <span>Trace</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>

              {/* AI Summary & Citizen Privacy */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">AI Summary & Original Input</div>
                <p className="text-sm text-slate-800 leading-relaxed">{selectedTicket.ai_summary}</p>
                <p className="rounded-lg bg-slate-50 border border-slate-100 px-3 py-2 text-xs text-slate-600 leading-relaxed">
                  “{selectedTicket.raw_text}”
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <span>
                    Citizen:{' '}
                    <strong className="font-medium text-slate-800">
                      {selectedTicket.citizen_display_name}
                    </strong>
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Sentiment: {selectedTicket.sentiment}</span>
                  <span aria-hidden="true">·</span>
                  <span>Urgency: {selectedTicket.urgency}</span>
                </div>
              </div>

              {/* Policy Gate Reasoning */}
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Policy Gatekeeper</span>
                  <span className="text-xs font-mono text-slate-500">
                    {selectedTicket.policy_gate.action}
                  </span>
                </div>
                {selectedTicket.is_sensitive && (
                  <div className="flex items-center gap-2 text-xs font-medium text-red-800 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Sensitive case: auto-close/auto-reject strictly prohibited.</span>
                  </div>
                )}
                <ul className="space-y-1 text-xs text-slate-600 list-disc pl-4">
                  {selectedTicket.policy_gate.reasons.map((r, i) => (
                    <li key={i}>{r}</li>
                  ))}
                </ul>
              </div>

              {/* Predictive SLA & Duplicate Link */}
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">SLA Prediction</span>
                  <span className={`font-semibold ${slaRiskTextColor(selectedTicket.sla_prediction.risk_level)}`}>
                    {slaRiskLabel(selectedTicket.sla_prediction.risk_level)}
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {selectedTicket.sla_prediction.alert_message}
                </p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-500 tabular-nums">
                  <span>Elapsed: {selectedTicket.sla_prediction.elapsed_hours}h</span>
                  <span>Hist avg: {selectedTicket.sla_prediction.historical_avg_hours}h</span>
                  <span>P90: {selectedTicket.sla_prediction.historical_p90_hours}h</span>
                  <span>SLA: {selectedTicket.sla_prediction.sla_hours}h</span>
                </div>

                {linkedGroup && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    <span className="font-semibold">Root Incident {linkedGroup.incident_id}:</span>{' '}
                    {linkedGroup.ticket_refs.length} linked tickets ({linkedGroup.ticket_refs.join(', ')})
                  </div>
                )}
              </div>

              {/* Top-k RAG Evidence */}
              <div className="border-t border-slate-100 pt-4 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">
                    RAG Case Memory (Evidence Only)
                  </span>
                  <span className="text-[11px] text-slate-400">Top {selectedTicket.rag_evidence.length}</span>
                </div>
                <div className="space-y-2">
                  {selectedTicket.rag_evidence.map((ev) => (
                    <div
                      key={ev.case_id}
                      className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-xs space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 text-slate-600">
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {ev.case_id} · {ev.taluka}
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          sim {ev.similarity.toFixed(2)} · {ev.resolution_hours}h
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{ev.resolution_summary}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Officer Actions */}
              <div className="border-t border-slate-100 pt-4 space-y-3">
                <label htmlFor="officer-note" className="block text-xs font-semibold text-slate-700">
                  Officer Resolution / Escalation Note
                </label>
                <textarea
                  id="officer-note"
                  rows={2}
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="Enter verification outcome, field dispatch ID, or escalation remark…"
                  className="w-full resize-none rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-700 focus:outline-none"
                />
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => handleAction('in_progress')}
                    disabled={busy}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    Start Review
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAction('resolve')}
                    disabled={busy}
                    className="rounded-lg bg-emerald-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    Mark Resolved
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAction('escalate')}
                    disabled={busy}
                    className="rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    Escalate
                  </button>
                  <button
                    type="button"
                    onClick={() => handleAction('reopen')}
                    disabled={busy}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-60 whitespace-nowrap"
                  >
                    Reopen
                  </button>
                </div>
                {feedback && (
                  <p className="text-xs font-medium text-blue-900" role="status">
                    {feedback}
                  </p>
                )}
              </div>

              {/* Ticket Audit Trail */}
              {ticketAudits.length > 0 && (
                <div className="border-t border-slate-100 pt-4 space-y-2">
                  <div className="text-xs font-semibold text-slate-700">Audit Trail</div>
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                    {ticketAudits.map((a) => (
                      <div key={a.audit_id} className="text-[11px] text-slate-600 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-slate-800">
                            {a.actor} · {a.action}
                          </span>
                          <span className="tabular-nums text-slate-400">{formatTimestamp(a.timestamp)}</span>
                        </div>
                        <p className="leading-relaxed">{a.reasoning}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center text-xs text-slate-500">
              Select a ticket from the queue to inspect AI analysis and take action.
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
