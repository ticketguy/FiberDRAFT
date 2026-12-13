import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Search,
  ShieldCheck,
  Wrench,
} from 'lucide-react';
import { AssetLifecycleStatus, EngineeringPackage } from '../types/engineering';

interface QaAndDataPanelProps {
  pkg: EngineeringPackage;
  isAuditing: boolean;
  onRunAiAudit: () => void;
  onApplyAutoFix: (autoFixKey: string) => void;
  onFixAll: () => void;
  onPromoteNodeStatus?: (nodeId: string, nextStatus: AssetLifecycleStatus) => void;
  onJumpToSheet: (sheetNumber: number) => void;
}

export const QaAndDataPanel: React.FC<QaAndDataPanelProps> = ({
  pkg,
  isAuditing,
  onRunAiAudit,
  onApplyAutoFix,
  onFixAll,
  onPromoteNodeStatus,
  onJumpToSheet,
}) => {
  const [subTab, setSubTab] = useState<'qa' | 'nodes' | 'crossings'>('qa');
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'joints'>('all');

  const openCount = pkg.qaIssues.filter((q) => !q.resolved).length;
  const resolvedCount = pkg.qaIssues.filter((q) => q.resolved).length;
  const jointCount = pkg.nodes.filter((n) => n.isJointBox).length;

  const filteredNodes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return pkg.nodes.filter((n) => {
      if (filterMode === 'joints' && !n.isJointBox) return false;
      if (!q) return true;
      return (
        n.id.toLowerCase().includes(q) ||
        (n.printedLabel || '').toLowerCase().includes(q) ||
        n.roadName.toLowerCase().includes(q) ||
        (n.jointCode || '').toLowerCase().includes(q)
      );
    });
  }, [pkg.nodes, search, filterMode]);

  return (
    <div className="w-full h-full flex flex-col bg-slate-50 dark:bg-[#070b14] overflow-hidden">
      {/* Summary Header & Segmented View Switch */}
      <div className="bg-white dark:bg-[#0b1120] border-b border-slate-200 dark:border-slate-800/90 px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Engineering Schedule &amp; QA Acceptance Audit
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            {pkg.meta.fibreCode} · {pkg.nodes.length} Handholes · {jointCount} Joint Closures ·{' '}
            {pkg.crossings.length} Thrust-Borings · {openCount} Open QA{' '}
            {openCount === 1 ? 'Item' : 'Items'}
          </p>
        </div>

        <div className="flex items-center gap-3 max-w-full overflow-x-auto">
          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-950 rounded-md border border-slate-200 dark:border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('qa')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'qa'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              QA Audit ({openCount})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('nodes')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'nodes'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Handhole Schedule ({pkg.nodes.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('crossings')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'crossings'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              Thrust-Borings ({pkg.crossings.length})
            </button>
          </div>
        </div>
      </div>

      {/* Main Scrollable Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        {subTab === 'qa' && (
          <div className="max-w-5xl mx-auto space-y-5">
            {/* Action Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-lg px-5 py-3.5">
              <div className="text-sm text-slate-700 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {openCount === 0
                    ? 'All acceptance checks passed'
                    : `${openCount} engineering discrepancies detected`}
                </span>
                <span className="text-slate-400 dark:text-slate-600 mx-2">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {resolvedCount} resolved in current revision
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={onRunAiAudit}
                  disabled={isAuditing}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {isAuditing ? 'Auditing Package…' : 'Run Fresh AI Audit'}
                </button>
                {openCount > 0 && (
                  <button
                    type="button"
                    onClick={onFixAll}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-md hover:bg-blue-500 transition-colors whitespace-nowrap"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    Auto-Fix All Discrepancies
                  </button>
                )}
              </div>
            </div>

            {pkg.qaIssues.length === 0 ? (
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto mb-2" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  No QA issues flagged
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-md mx-auto">
                  Run a fresh AI acceptance audit at any time after modifying coordinates, cable specs, or handhole spacing.
                </p>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200 dark:divide-slate-800 overflow-hidden">
                {pkg.qaIssues.map((issue) => (
                  <div
                    key={issue.id}
                    className={`p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                      issue.resolved
                        ? 'bg-slate-50/70 dark:bg-slate-900/40'
                        : 'bg-white dark:bg-[#0d1322]'
                    }`}
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                        {issue.resolved ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 dark:text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Resolved
                          </span>
                        ) : (
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              issue.severity === 'critical'
                                ? 'text-rose-700 dark:text-rose-400'
                                : issue.severity === 'warning'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-blue-700 dark:text-sky-400'
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            {issue.severity === 'critical'
                              ? 'Critical'
                              : issue.severity === 'warning'
                                ? 'Warning'
                                : 'Advisory'}
                          </span>
                        )}
                        <span aria-hidden="true">·</span>
                        <span>{issue.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono">{issue.sheetRef}</span>
                      </div>

                      <h4
                        className={`text-sm font-semibold ${
                          issue.resolved
                            ? 'text-slate-500 dark:text-slate-500 line-through'
                            : 'text-slate-900 dark:text-white'
                        }`}
                      >
                        {issue.title}
                      </h4>
                      <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                        {issue.description}
                      </p>
                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          Recommended Fix:
                        </span>{' '}
                        {issue.suggestedFix}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!issue.resolved && issue.autoFixKey && (
                        <button
                          type="button"
                          onClick={() => onApplyAutoFix(issue.autoFixKey!)}
                          className="px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-sky-300 bg-blue-50 dark:bg-blue-950/60 border border-blue-200 dark:border-blue-800 rounded-md hover:bg-blue-100 dark:hover:bg-blue-900/60 transition-colors whitespace-nowrap"
                        >
                          Apply Fix
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          const match = issue.sheetRef.match(/\d+/);
                          onJumpToSheet(match ? Number(match[0]) : 1);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                      >
                        Inspect Sheet
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {subTab === 'nodes' && (
          <div className="max-w-6xl mx-auto space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px] max-w-sm">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter by HH ID, joint code, or road name…"
                  className="w-full pl-8 pr-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500"
                />
              </div>

              <div className="flex items-center p-0.5 bg-slate-200/70 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md">
                <button
                  type="button"
                  onClick={() => setFilterMode('all')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                    filterMode === 'all'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  All Handholes ({pkg.nodes.length})
                </button>
                <button
                  type="button"
                  onClick={() => setFilterMode('joints')}
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors ${
                    filterMode === 'joints'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  Joint Boxes Only ({jointCount})
                </button>
              </div>
            </div>

            <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3.5">HH ID</th>
                    <th className="py-2.5 px-3.5">Type / Joint</th>
                    <th className="py-2.5 px-3.5">Status</th>
                    <th className="py-2.5 px-3.5 text-right">Interval (m)</th>
                    <th className="py-2.5 px-3.5 text-right">Cumulative (m)</th>
                    <th className="py-2.5 px-3.5 text-right">Slack (m)</th>
                    <th className="py-2.5 px-3.5 text-right">Latitude (°N)</th>
                    <th className="py-2.5 px-3.5 text-right">Longitude (°E)</th>
                    <th className="py-2.5 px-3.5">Road Corridor</th>
                    <th className="py-2.5 px-3.5 text-right">CAD Sheet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                  {filteredNodes.map((n) => {
                    const currentStatus: AssetLifecycleStatus = n.verified
                      ? 'verified'
                      : n.assetStatus || (n.isAutoGenerated ? 'proposed' : 'supplied');
                    const statusTone = n.verified
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : currentStatus === 'proposed'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-blue-700 dark:text-sky-400';

                    return (
                      <tr
                        key={n.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-3.5 font-mono font-semibold text-slate-900 dark:text-white">
                          {n.id}
                          {n.printedLabel && n.printedLabel !== n.id && (
                            <span className="ml-1.5 text-rose-600 dark:text-rose-400 font-normal">
                              (printed: {n.printedLabel})
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3.5">
                          {n.isJointBox ? (
                            <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                              Joint Box · {n.jointCode || 'JO'}
                            </span>
                          ) : (
                            <span className="text-slate-600 dark:text-slate-400">
                              Standard Handhole
                            </span>
                          )}
                        </td>
                        <td className={`py-2.5 px-3.5 font-medium ${statusTone}`}>
                          {onPromoteNodeStatus ? (
                            <select
                              value={currentStatus}
                              onChange={(e) =>
                                onPromoteNodeStatus(
                                  n.id,
                                  e.target.value as AssetLifecycleStatus
                                )
                              }
                              className="px-1.5 py-0.5 text-[11px] font-semibold bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-current focus:outline-none focus:ring-1 focus:ring-blue-500"
                            >
                              <option value="proposed">Proposed</option>
                              <option value="supplied">Supplied</option>
                              <option value="existing">Existing</option>
                              <option value="surveyed">Surveyed</option>
                              <option value="installed">Installed</option>
                              <option value="verified">Verified</option>
                            </select>
                          ) : (
                            currentStatus
                          )}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {n.intervalMeters.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          {n.cumulativeMeters.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {n.slackMeters !== undefined ? `${n.slackMeters}m` : '—'}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {n.lat.toFixed(6)}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {n.lon.toFixed(6)}
                        </td>
                        <td className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300">
                          {n.roadName}
                        </td>
                        <td className="py-2.5 px-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => onJumpToSheet(4 + n.sheetGroup)}
                            className="font-mono text-blue-700 dark:text-sky-400 hover:underline font-semibold"
                          >
                            Sheet {4 + n.sheetGroup}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {subTab === 'crossings' && (
          <div className="max-w-5xl mx-auto">
            {pkg.crossings.length === 0 ? (
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-lg p-10 text-center text-xs text-slate-500 dark:text-slate-400">
                No thrust-boring road crossings defined yet. Ask the AI Design Director to add thrust-boring specifications along expressway or side-road crossings.
              </div>
            ) : (
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <th className="py-2.5 px-4">After Handhole</th>
                      <th className="py-2.5 px-4">Crossing Location</th>
                      <th className="py-2.5 px-4 text-right">Bore Length</th>
                      <th className="py-2.5 px-4">PVC Sleeve Spec</th>
                      <th className="py-2.5 px-4">HDPE Duct Spec</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-xs">
                    {pkg.crossings.map((c) => (
                      <tr
                        key={c.id}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                          {c.afterNodeId}
                        </td>
                        <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">
                          {c.roadCrossingLabel || 'Road Crossing'}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-purple-700 dark:text-violet-400">
                          {c.boreLengthMeters}m
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300">
                          {c.pvcSpec}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-600 dark:text-slate-400">
                          {c.hdpeSpec || 'Standard HDPE'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
