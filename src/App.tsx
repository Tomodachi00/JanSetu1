/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Menu } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { CitizenPortal } from './components/CitizenPortal';
import { IncidentGroupsView } from './components/IncidentGroupsView';
import { MasterDataView } from './components/MasterDataView';
import { OfficerQueue } from './components/OfficerQueue';
import { SidebarNav, type WorkspaceTab } from './components/SidebarNav';
import { TracesAuditView } from './components/TracesAuditView';
import type { AppStatePayload, PipelineTrace, Ticket } from './core/types';
import { fetchAppState, resetDemoState } from './utils/api';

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
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('citizen');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [selectedQueueRef, setSelectedQueueRef] = useState<string | undefined>(undefined);
  const [selectedTraceId, setSelectedTraceId] = useState<string | undefined>(undefined);

  const loadState = useCallback(async () => {
    try {
      setLoadError('');
      const data = await fetchAppState();
      setAppState(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach grievance backend.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadState();
  }, [loadState]);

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
      <div className="flex min-h-screen items-center justify-center bg-[#F6F7F9] px-6">
        <div className="text-sm font-medium text-slate-600">Loading JanSetu workspace…</div>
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
              void loadState();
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
