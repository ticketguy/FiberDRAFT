import React from 'react';
import {
  Brain,
  CheckCircle2,
  Clock,
  Cpu,
  FileText,
  Layers,
  Sparkles,
  X,
} from 'lucide-react';
import { AiDesignReasoningEntry, EngineeringPackage } from '../types/engineering';

interface DesignReasoningPanelProps {
  isOpen: boolean;
  pkg: EngineeringPackage;
  onClose: () => void;
}

const ACTION_LABELS: Record<AiDesignReasoningEntry['action'], string> = {
  generate: 'Initial AI Design Generation',
  refine: 'AI Design Refinement',
  'sheet-change': 'Sheet Change Request',
  audit: 'Engineering QA Audit',
  'kmz-import': 'Deterministic KMZ Baseline',
};

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Just now';
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const DesignReasoningPanel: React.FC<DesignReasoningPanelProps> = ({
  isOpen,
  pkg,
  onClose,
}) => {
  if (!isOpen) return null;

  const history = pkg.aiReasoningHistory ?? [];
  const totalMeters =
    pkg.kmzOriginalLengthMeters ??
    pkg.routes.reduce((sum, r) => sum + (r.lengthMeters || 0), 0);
  const jointCount = pkg.nodes.filter((n) => n.isJointBox).length;
  const stripCount = new Set(pkg.nodes.map((n) => n.sheetGroup)).size;

  // Fallback derived explanation when a project was loaded directly without an AI pass yet
  const fallbackEntry: AiDesignReasoningEntry = {
    id: 'derived-baseline',
    timestamp: pkg.updatedAt,
    action: 'kmz-import',
    modelUsed: 'Deterministic OSP Engine',
    summary:
      pkg.aiSummary ||
      `Compiled ${pkg.meta.stage} corridor package "${pkg.meta.projectTitle}" spanning ${(totalMeters / 1000).toFixed(2)} km across ${pkg.sites.length} site(s) and ${pkg.nodes.length} chamber(s).`,
    modelUnderstanding: `Interpreted ${pkg.routes.length} route leg(s) in ${pkg.meta.region || 'the project corridor'} (${pkg.meta.draftingStyle || 'VECTOR_URBAN'} drafting style). Preserved exact uploaded coordinates, chamber sequence, and corridor geometry without inventing unverified roads or landmarks.`,
    designDecisions: [
      `Paginated ${pkg.nodes.length} chamber(s) across ${stripCount} Strip Map sheet(s) to prevent callout overlap.`,
      `Allocated ${jointCount} Joint Box closure(s) and ${pkg.crossings.length} crossing specification(s) along the ${(totalMeters / 1000).toFixed(2)} km corridor.`,
      `Applied "${pkg.meta.cableSpec || 'Project Cable Spec'}" with ${pkg.meta.trenchWidthMm}×${pkg.meta.trenchDepthMm}mm trench parameters in the title block.`,
      pkg.qaIssues.filter((q) => !q.resolved).length > 0
        ? `Flagged ${pkg.qaIssues.filter((q) => !q.resolved).length} open QA item(s) for engineer review.`
        : 'All structural chainage and geometry checks passed without open QA flags.',
    ],
    inputsConsidered: [
      `${(totalMeters / 1000).toFixed(2)} km route`,
      `${pkg.sites.length} sites`,
      `${pkg.nodes.length} chambers`,
      `${pkg.landmarks.length} landmarks`,
      `${pkg.crossings.length} crossings`,
    ],
  };

  const entries = history.length > 0 ? history : [fallbackEntry];
  const latest = entries[0];

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/70 backdrop-blur-xs"
      onClick={onClose}
    >
      <aside
        className="w-full max-w-xl h-full bg-white dark:bg-[#080808] border-l border-neutral-200 dark:border-neutral-800 shadow-2xl flex flex-col text-neutral-900 dark:text-neutral-100"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-50 dark:bg-blue-950/50 border border-blue-200 dark:border-blue-900 flex items-center justify-center text-blue-600 dark:text-sky-400 shrink-0">
              <Brain className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-neutral-950 dark:text-white truncate">
                Design Explanation &amp; Model Understanding
              </h2>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                How the model interpreted your route and arrived at this design
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-white transition-colors"
            aria-label="Close design explanation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Latest Highlight Card */}
          <div className="rounded-2xl border border-blue-200 dark:border-blue-900/70 bg-blue-50/40 dark:bg-[#0c121e] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-sky-400">
                <Sparkles className="w-3.5 h-3.5" />
                Latest · {ACTION_LABELS[latest.action]}
              </span>
              <span className="inline-flex items-center gap-1 text-[10.5px] font-mono text-neutral-500 dark:text-neutral-400">
                <Cpu className="w-3 h-3" />
                {latest.modelUsed}
              </span>
            </div>

            {latest.sheetRef && (
              <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white/80 dark:bg-black border border-blue-200 dark:border-blue-900 text-[10.5px] font-mono text-blue-800 dark:text-sky-300">
                <FileText className="w-3 h-3" />
                Target: {latest.sheetRef}
              </div>
            )}

            {latest.prompt && (
              <div className="rounded-xl bg-white/75 dark:bg-black/70 border border-neutral-200 dark:border-neutral-800 px-3 py-2 text-xs text-neutral-700 dark:text-neutral-300">
                <span className="text-[10px] font-bold uppercase tracking-wider text-neutral-400 block mb-0.5">
                  Engineer Instruction
                </span>
                “{latest.prompt}”
              </div>
            )}

            <div>
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                Design Summary
              </h3>
              <p className="text-xs sm:text-[13px] leading-relaxed text-neutral-900 dark:text-neutral-100">
                {latest.summary}
              </p>
            </div>

            <div className="pt-2 border-t border-blue-200/70 dark:border-blue-900/50">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-1">
                How the Model Understood Your Route &amp; Brief
              </h3>
              <p className="text-xs leading-relaxed text-neutral-700 dark:text-neutral-300">
                {latest.modelUnderstanding}
              </p>
            </div>

            {latest.designDecisions.length > 0 && (
              <div className="pt-2 border-t border-blue-200/70 dark:border-blue-900/50">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mb-2">
                  How It Arrived at This Design
                </h3>
                <ul className="space-y-1.5">
                  {latest.designDecisions.map((decision, idx) => (
                    <li
                      key={`${latest.id}-dec-${idx}`}
                      className="flex items-start gap-2 text-xs leading-relaxed text-neutral-800 dark:text-neutral-200"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      <span>{decision}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {latest.inputsConsidered && latest.inputsConsidered.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {latest.inputsConsidered.map((tag) => (
                  <span
                    key={tag}
                    className="px-2 py-0.5 rounded-md bg-white/80 dark:bg-black border border-neutral-200 dark:border-neutral-800 text-[10px] font-mono text-neutral-600 dark:text-neutral-300"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Full Revision & Reasoning Timeline */}
          {entries.length > 1 && (
            <div className="space-y-3">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5" />
                Design Reasoning History ({entries.length})
              </h3>
              <div className="space-y-2.5">
                {entries.slice(1).map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0e0e0e] p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-neutral-900 dark:text-white">
                        {ACTION_LABELS[entry.action]}
                        {entry.sheetRef ? ` · ${entry.sheetRef}` : ''}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px] font-mono text-neutral-500">
                        <Clock className="w-3 h-3" />
                        {formatTime(entry.timestamp)}
                      </span>
                    </div>
                    {entry.prompt && (
                      <p className="text-[11px] italic text-neutral-500 dark:text-neutral-400">
                        “{entry.prompt}”
                      </p>
                    )}
                    <p className="text-xs text-neutral-800 dark:text-neutral-200 leading-relaxed">
                      {entry.summary}
                    </p>
                    <p className="text-[11px] text-neutral-600 dark:text-neutral-400 leading-relaxed">
                      {entry.modelUnderstanding}
                    </p>
                    {entry.designDecisions.length > 0 && (
                      <ul className="space-y-1 pt-1">
                        {entry.designDecisions.map((d, i) => (
                          <li
                            key={`${entry.id}-d-${i}`}
                            className="text-[11px] text-neutral-700 dark:text-neutral-300 flex items-start gap-1.5"
                          >
                            <span className="text-blue-500">•</span>
                            <span>{d}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </aside>
    </div>
  );
};
