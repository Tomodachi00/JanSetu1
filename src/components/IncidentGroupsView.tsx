import { ArrowUpRight } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { IncidentGroup, Ticket } from '../core/types';
import {
  formatTimestamp,
  slaRiskLabel,
  slaRiskTextColor,
} from '../utils/format';

interface IncidentGroupsViewProps {
  incidentGroups: IncidentGroup[];
  tickets: Ticket[];
  onOpenTicket: (refNumber: string) => void;
}

export function IncidentGroupsView({
  incidentGroups,
  tickets,
  onOpenTicket,
}: IncidentGroupsViewProps) {
  const chartData = tickets
    .filter((t) => t.status !== 'resolved' && t.status !== 'auto_resolved')
    .slice(0, 8)
    .map((t) => ({
      name: t.ref_number.replace('GRV-2026-', '#'),
      Elapsed: t.sla_prediction.elapsed_hours,
      HistAvg: t.sla_prediction.historical_avg_hours,
      SLA: t.sla_prediction.sla_hours,
    }));

  const riskyTickets = tickets
    .filter((t) => t.sla_prediction.risk_level !== 'nominal')
    .sort((a, b) => b.sla_prediction.predicted_total_hours - a.sla_prediction.predicted_total_hours);

  return (
    <div className="space-y-8">
      <div className="space-y-1">
        <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
          Duplicate Incident Groups & SLA Radar
        </h1>
        <p className="text-sm text-slate-600">
          Related grievances are grouped semantically within a 48-hour taluka window into shared root incidents. Every citizen keeps a unique reference number and receives updates.
        </p>
      </div>

      {/* Duplicate Root Incident Clusters */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Active Root Incident Clusters ({incidentGroups.length})
          </h2>
          <span className="text-xs text-slate-500">Zero silent drops guaranteed</span>
        </div>

        {incidentGroups.length === 0 ? (
          <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            No duplicate incident clusters detected yet. Try Scenario 3 in the Citizen Portal to trigger semantic clustering.
          </div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {incidentGroups.map((group) => (
              <div
                key={group.incident_id}
                className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {group.incident_id}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="capitalize font-semibold text-amber-700">
                        {group.severity} severity
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{group.taluka}</span>
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-slate-900">{group.title}</h3>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-display text-2xl font-bold text-slate-900 tabular-nums">
                      {group.ticket_refs.length}
                    </div>
                    <div className="text-[11px] text-slate-500">linked tickets</div>
                  </div>
                </div>

                <p className="text-xs text-slate-600 leading-relaxed">{group.root_cause_note}</p>

                <div className="border-t border-slate-100 pt-3 space-y-2">
                  <div className="text-xs font-medium text-slate-500">
                    Individual Citizen References (each tracked separately)
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {group.ticket_refs.map((ref) => (
                      <button
                        key={ref}
                        type="button"
                        onClick={() => onOpenTicket(ref)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-medium text-blue-900 hover:border-blue-700 hover:bg-blue-50 transition-colors tabular-nums whitespace-nowrap"
                      >
                        <span>{ref}</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="text-[11px] text-slate-400 tabular-nums">
                  Window: {group.window_hours}h · Updated {formatTimestamp(group.updated_at)}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Predictive SLA Bar Chart */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Open Aging vs Historical Average vs Department SLA (Hours)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Derived from the 800-row historical grievance archive and department master SLAs.
            </p>
          </div>
        </div>

        <div className="h-72 w-full">
          {chartData.length === 0 ? (
            <div className="flex h-full items-center justify-center text-xs text-slate-500">
              No active open tickets to plot.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 20, left: 0, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#475569' }} />
                <YAxis tick={{ fontSize: 11, fill: '#475569' }} />
                <Tooltip
                  contentStyle={{
                    borderRadius: '8px',
                    border: '1px solid #E2E8F0',
                    fontSize: '12px',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '12px' }} />
                <Bar dataKey="Elapsed" fill="#DC2626" radius={[4, 4, 0, 0]} />
                <Bar dataKey="HistAvg" fill="#1E3A8A" radius={[4, 4, 0, 0]} />
                <Bar dataKey="SLA" fill="#94A3B8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Pre-emptive Alert Table */}
      <section className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-slate-900">
            Pre-emptive SLA Escalation Alerts ({riskyTickets.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">Reference</th>
                <th className="px-5 py-3 font-semibold">Category & Taluka</th>
                <th className="px-5 py-3 font-semibold">Risk</th>
                <th className="px-5 py-3 text-right font-semibold">Elapsed</th>
                <th className="px-5 py-3 text-right font-semibold">Predicted</th>
                <th className="px-5 py-3 text-right font-semibold">SLA Target</th>
                <th className="px-5 py-3 font-semibold">Alert Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {riskyTickets.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-8 text-center text-slate-500">
                    All tickets are currently tracking on schedule.
                  </td>
                </tr>
              ) : (
                riskyTickets.map((t) => (
                  <tr
                    key={t.ref_number}
                    onClick={() => onOpenTicket(t.ref_number)}
                    className="cursor-pointer hover:bg-slate-50"
                  >
                    <td className="px-5 py-3 font-mono font-semibold text-blue-900 tabular-nums whitespace-nowrap">
                      {t.ref_number}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      {t.subcategory} · {t.taluka}
                    </td>
                    <td className={`px-5 py-3 font-semibold whitespace-nowrap ${slaRiskTextColor(t.sla_prediction.risk_level)}`}>
                      {slaRiskLabel(t.sla_prediction.risk_level)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {t.sla_prediction.elapsed_hours}h
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {t.sla_prediction.predicted_total_hours}h
                    </td>
                    <td className="px-5 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                      {t.sla_prediction.sla_hours}h
                    </td>
                    <td className="px-5 py-3 text-slate-600 max-w-xs truncate">
                      {t.sla_prediction.alert_message}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
