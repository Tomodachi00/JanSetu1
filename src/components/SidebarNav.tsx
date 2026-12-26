import {
  Activity,
  Database,
  GitMerge,
  Inbox,
  MessageSquarePlus,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { OverviewMetrics } from '../core/types';

export type WorkspaceTab = 'citizen' | 'officer' | 'incidents' | 'traces' | 'data';

interface SidebarNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  metrics: OverviewMetrics;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onResetDemo: () => void;
  resetting: boolean;
}

export function SidebarNav({
  activeTab,
  onSelectTab,
  metrics,
  mobileOpen,
  onCloseMobile,
  onResetDemo,
  resetting,
}: SidebarNavProps) {
  const items: Array<{
    id: WorkspaceTab;
    label: string;
    icon: typeof MessageSquarePlus;
    count?: number;
  }> = [
    { id: 'citizen', label: 'Citizen Portal', icon: MessageSquarePlus },
    {
      id: 'officer',
      label: 'Officer Queue',
      icon: Inbox,
      count: metrics.human_review_count + metrics.open_count + metrics.disputed_count,
    },
    {
      id: 'incidents',
      label: 'Incidents & SLA',
      icon: GitMerge,
      count: metrics.duplicate_group_count,
    },
    { id: 'traces', label: 'Traces & Audit', icon: Activity },
    { id: 'data', label: 'Master Data', icon: Database },
  ];

  const handleNav = (id: WorkspaceTab) => {
    onSelectTab(id);
    onCloseMobile();
  };

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-60 flex-col border-r border-slate-200 bg-white transition-transform duration-200 lg:sticky lg:top-0 lg:h-screen lg:shrink-0 lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
        aria-label="Workspace navigation"
      >
        <div className="flex h-16 items-center justify-between border-b border-slate-200 px-5">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-900 text-white">
              <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap">
              JanSetu
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-5">
          {items.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-50 text-blue-900'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
                aria-current={active ? 'page' : undefined}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? 'text-blue-800' : 'text-slate-400'}`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {typeof item.count === 'number' && (
                  <span
                    className={`text-xs font-mono tabular-nums ${
                      active ? 'text-blue-900 font-semibold' : 'text-slate-400'
                    }`}
                  >
                    {item.count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="border-t border-slate-200 p-4 space-y-3">
          <div className="space-y-1 text-xs text-slate-500">
            <div className="font-medium text-slate-700">District Coverage</div>
            <div className="tabular-nums">
              {metrics.total_talukas} Talukas · {metrics.total_departments} Depts
            </div>
            <div className="tabular-nums">
              {metrics.total_historical_cases} RAG archive cases
            </div>
          </div>

          <button
            type="button"
            onClick={onResetDemo}
            disabled={resetting}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 transition-colors whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{resetting ? 'Resetting…' : 'Reset Demo Data'}</span>
          </button>
        </div>
      </aside>
    </>
  );
}
