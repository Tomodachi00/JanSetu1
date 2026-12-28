/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Menu, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CitizenPortal } from './components/CitizenPortal';
import { IncidentGroupsView } from './components/IncidentGroupsView';
import { MasterDataView } from './components/MasterDataView';
import { OfficerQueue } from './components/OfficerQueue';
import { SidebarNav, type WorkspaceTab } from './components/SidebarNav';
import { TracesAuditView } from './components/TracesAuditView';
import type { AppStatePayload, PipelineTrace, Ticket } from './core/types';
import { ApiError, fetchAppState, resetDemoState } from './utils/api';

const TAB_TITLES: Record<WorkspaceTab, string> = {
  citizen: 'Citizen Portal',
  officer: 'Officer Queue',
  incidents: 'Incidents & SLA Radar',
  traces: 'Traces & Audit Log',
  data: 'Master Data',
};

export default function App() {
  const [appState, setAppState] = useState<AppStatePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('citizen');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [selectedQueueRef, setSelectedQueueRef] = useState<string | undefined>(undefined);
  const [selectedTraceId, setSelectedTraceId] = useState<string | undefined>(undefined);

  const loadState = useCallback(async (opts?: { retryColdStart?: boolean }) => {
    const maxAttempts = opts?.retryColdStart ? 6 : 1;
    setLoadError('');

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 15_000);
      try {
        const data = await fetchAppState(controller.signal);
        window.clearTimeout(timeoutId);
        setAppState(data);
        setLoading(false);
        return;
      } catch (err) {
        window.clearTimeout(timeoutId);
        const isTransient =
          !(err instanceof ApiError) || [502, 503, 504].includes(err.status);
        if (attempt < maxAttempts && isTransient) {
          await new Promise((resolve) => window.setTimeout(resolve, 2500));
          continue;
        }
        setLoadError(
          err instanceof Error
            ? err.name === 'AbortError'
              ? 'Backend server took too long to respond.'
              : err.message
            : 'Unable to reach grievance backend.',
        );
        setLoading(false);
        return;
      }
    }
  }, []);

  useEffect(() => {
    void loadState({ retryColdStart: true });
  }, [loadState]);

  useEffect(() => {
    if (!loading) {
      setElapsedSec(0);
      return;
    }
    const started = Date.now();
    const id = window.setInterval(() => {
      setElapsedSec(Math.floor((Date.now() - started) / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [loading]);

  const handleStateUpdated = useCallback(
    (_ticket: Ticket, trace?: PipelineTrace) => {
      if (trace) setSelectedTraceId(trace.trace_id);
      void loadState();
    },
    [loadState],
  );

  const handleOpenTrace = (traceId: string) => {
    setSelectedTraceId(traceId);
    setActiveTab('traces');
  };

  const handleOpenTicketInQueue = (refNumber: string) => {
    setSelectedQueueRef(refNumber);
    setActiveTab('officer');
  };

  const handleResetDemo = async () => {
    setResetting(true);
    try {
      const next = await resetDemoState();
      setAppState(next);
      setSelectedQueueRef(undefined);
      setSelectedTraceId(undefined);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Failed to reset demo state.');
    } finally {
      setResetting(false);
    }
  };

  if (loading) {
    return (
      <div
        className="flex min-h-screen items-center justify-center bg-[#F6F7F9] p-6"
        role="status"
        aria-live="polite"
        aria-label="Loading JanSetu"
      >
        <div className="w-full max-w-[560px] rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="mb-[18px] flex items-center gap-3">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] bg-blue-900 text-white">
              <ShieldCheck className="h-[18px] w-[18px]" aria-hidden="true" />
            </span>
            <div>
              <h1 className="font-display text-lg font-bold leading-tight tracking-tight text-slate-900">
                JanSetu
              </h1>
              <p className="mt-0.5 text-xs text-slate-500">
                Autonomous Grievance Redressal Ecosystem
              </p>
            </div>
          </div>

          <div className="mb-[18px] aspect-video w-full overflow-hidden rounded-xl border border-slate-200 bg-slate-100">
            <img
              src="/src/assets/images/jansetu_preview_1798465044571.jpg"
              alt="JanSetu civic governance bridge connecting citizens and municipal offices"
              width={1280}
              height={720}
              className="h-full w-full object-cover"
              decoding="async"
            />
          </div>

          <div className="mb-3 h-1 w-full overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
            <div className="h-full w-[38%] rounded-full bg-gradient-to-r from-blue-900 to-blue-500 animate-boot-slide motion-reduce:w-3/5 motion-reduce:animate-none" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <strong className="font-semibold text-slate-900">
              {elapsedSec >= 4 ? 'Waking up backend server…' : 'Loading JanSetu workspace…'}
            </strong>
            <span className="text-slate-500 tabular-nums">
              {elapsedSec >= 4
                ? `${elapsedSec}s elapsed · Render free tier usually wakes within 30–60s.`
                : 'First load may take a moment while the server wakes up.'}
            </span>
          </div>
        </div>
      </div>
    );
  }

  if (loadError || !appState) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6F7F9] px-6">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-3 text-center">
          <h1 className="font-display text-lg font-bold text-slate-900">Unable to load JanSetu</h1>
          <p className="text-xs text-slate-600">{loadError || 'Backend API did not respond.'}</p>
          <button
            type="button"
            onClick={() => {
              setLoading(true);
              void loadState({ retryColdStart: true });
            }}
            className="rounded-lg bg-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
          >
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen bg-[#F6F7F9] text-slate-900">
      <SidebarNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        metrics={appState.metrics}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onResetDemo={handleResetDemo}
        resetting={resetting}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6 lg:px-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md p-2 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open navigation menu"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="hidden text-slate-400 sm:inline whitespace-nowrap">JanSetu</span>
              <span className="hidden text-slate-300 sm:inline" aria-hidden="true">/</span>
              <span className="font-semibold text-slate-900 truncate whitespace-nowrap">
                {TAB_TITLES[activeTab]}
              </span>
            </div>
          </div>

          <div className="shrink-0">
            {activeTab === 'citizen' ? (
              <button
                type="button"
                onClick={() => setActiveTab('officer')}
                className="rounded-lg bg-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                Open Officer Queue
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('citizen')}
                className="rounded-lg bg-blue-900 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 transition-colors whitespace-nowrap"
              >
                File Grievance
              </button>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1280px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {activeTab === 'citizen' && (
            <CitizenPortal
              categories={appState.categories}
              talukas={appState.talukas}
              tickets={appState.tickets}
              demoScenarios={appState.demo_scenarios}
              onStateUpdated={handleStateUpdated}
              onRefreshState={loadState}
              onOpenTrace={handleOpenTrace}
              onOpenTicketInQueue={handleOpenTicketInQueue}
            />
          )}

          {activeTab === 'officer' && (
            <OfficerQueue
              tickets={appState.tickets}
              incidentGroups={appState.incident_groups}
              auditLogs={appState.audit_logs}
              metrics={appState.metrics}
              initialSelectedRef={selectedQueueRef}
              onRefreshState={loadState}
              onOpenTrace={handleOpenTrace}
            />
          )}

          {activeTab === 'incidents' && (
            <IncidentGroupsView
              incidentGroups={appState.incident_groups}
              tickets={appState.tickets}
              onOpenTicket={handleOpenTicketInQueue}
            />
          )}

          {activeTab === 'traces' && (
            <TracesAuditView
              traces={appState.traces}
              auditLogs={appState.audit_logs}
              webhooks={appState.webhooks}
              notifications={appState.notifications}
              langfuseConfigured={appState.langfuse_configured}
              langfuseConfigIssue={appState.langfuse_config_issue}
              initialTraceId={selectedTraceId}
              onRefreshState={loadState}
            />
          )}

          {activeTab === 'data' && (
            <MasterDataView
              categories={appState.categories}
              departments={appState.departments}
              talukas={appState.talukas}
              totalHistory={appState.metrics.total_historical_cases}
            />
          )}
        </main>
      </div>
    </div>
  );
}
