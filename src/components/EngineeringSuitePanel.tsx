import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Cable,
  CheckCircle2,
  ClipboardList,
  Download,
  FileCode2,
  GitCompareArrows,
  Network,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  AssetLifecycleStatus,
  CableCalculatorConfig,
  EngineeringPackage,
  SpacingPresetId,
  SurveyDiffReport,
} from '../types/engineering';
import {
  buildNetworkTopologyAndLossBudget,
  calculateCableAndDrumPlan,
  createConfigFromPreset,
  DEFAULT_CABLE_CALCULATOR_CONFIG,
  exportBoqToCsv,
  FIELD_SPACING_PRESETS,
  generateBoqReport,
  TIA_598_COLORS,
} from '../lib/ospEngineering';
import { parseKmzOrKmlFile } from '../lib/kmzParser';
import { compareDesignToSurveyKmz } from '../lib/asBuiltDiff';
import { OSP_DESIGN_KNOWLEDGE_BASE } from '../lib/designKnowledgeBase';

interface EngineeringSuitePanelProps {
  pkg: EngineeringPackage;
  onApplyCableDrumPlan: (config: CableCalculatorConfig) => void;
  onApplySurveyDiff: (report: SurveyDiffReport) => void;
  onPromoteNodeStatus: (nodeId: string, nextStatus: AssetLifecycleStatus, note?: string) => void;
  onExportDxf: () => void;
  onJumpToSheet: (sheetNumber: number) => void;
}

type EngSubTab = 'cable' | 'topology' | 'boq' | 'survey';

const LIFECYCLE_OPTIONS: Array<{ value: AssetLifecycleStatus; label: string }> = [
  { value: 'proposed', label: 'Proposed' },
  { value: 'supplied', label: 'Supplied' },
  { value: 'existing', label: 'Existing' },
  { value: 'surveyed', label: 'Surveyed' },
  { value: 'installed', label: 'Installed' },
  { value: 'verified', label: 'Verified' },
];

export const EngineeringSuitePanel: React.FC<EngineeringSuitePanelProps> = ({
  pkg,
  onApplyCableDrumPlan,
  onApplySurveyDiff,
  onPromoteNodeStatus,
  onExportDxf,
  onJumpToSheet,
}) => {
  const [subTab, setSubTab] = useState<EngSubTab>('cable');
  const [showKnowledgeBase, setShowKnowledgeBase] = useState(false);

  // Live editable Cable & Drum Calculator configuration
  const [config, setConfig] = useState<CableCalculatorConfig>(() => ({
    ...DEFAULT_CABLE_CALCULATOR_CONFIG,
    ...(pkg.cableConfig || {}),
  }));

  // Field Survey Diff state
  const surveyInputRef = useRef<HTMLInputElement | null>(null);
  const [shiftTolerance, setShiftTolerance] = useState<number>(5);
  const [surveyReport, setSurveyReport] = useState<SurveyDiffReport | null>(null);
  const [surveyError, setSurveyError] = useState<string | null>(null);

  const drumPlan = useMemo(() => calculateCableAndDrumPlan(pkg, config), [pkg, config]);
  const topology = useMemo(
    () => buildNetworkTopologyAndLossBudget(pkg, drumPlan),
    [pkg, drumPlan]
  );
  const boq = useMemo(() => generateBoqReport(pkg, drumPlan), [pkg, drumPlan]);

  const handleSelectPreset = (presetId: SpacingPresetId) => {
    if (presetId === 'CUSTOM') {
      setConfig((prev) => ({ ...prev, presetId: 'CUSTOM' }));
      return;
    }
    setConfig((prev) =>
      createConfigFromPreset(presetId, {
        drumLengthMeters: prev.drumLengthMeters,
        jointSpliceSlackMeters: prev.jointSpliceSlackMeters,
        odfSiteSlackMeters: prev.odfSiteSlackMeters,
        trenchSagPercent: prev.trenchSagPercent,
        drumSafetyReserveMeters: prev.drumSafetyReserveMeters,
      })
    );
  };

  const handleDownloadBoqCsv = () => {
    const csv = exportBoqToCsv(boq);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(pkg.meta.fibreCode || pkg.meta.projectTitle).replace(/\s+/g, '_')}_BoQ.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSurveyFileUpload = async (file: File) => {
    setSurveyError(null);
    try {
      const parsed = await parseKmzOrKmlFile(file);
      const report = compareDesignToSurveyKmz(pkg, parsed, {
        shiftToleranceMeters: shiftTolerance,
      });
      setSurveyReport(report);
    } catch (err) {
      setSurveyError(err instanceof Error ? err.message : 'Unable to parse survey KMZ/KML.');
      setSurveyReport(null);
    }
  };

  const verifiedCount = pkg.nodes.filter((n) => n.verified).length;
  const surveyedCount = pkg.nodes.filter(
    (n) => n.assetStatus === 'surveyed' || n.assetStatus === 'installed' || n.verified
  ).length;

  return (
    <div className="w-full h-full flex flex-col bg-slate-50 overflow-hidden">
      {/* Header & Sub-Navigation */}
      <div className="bg-white border-b border-slate-200 px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div>
          <h2 className="text-base font-bold text-slate-900">
            OSP Engineering Calculator, BoQ &amp; Field Verification
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
            Trench {drumPlan.totalTrenchMeters.toLocaleString()}m · Cable{' '}
            {drumPlan.totalCableMeters.toLocaleString()}m (+{drumPlan.slackOverheadPercent}%) ·{' '}
            {drumPlan.drumsRequired} Drum{drumPlan.drumsRequired === 1 ? '' : 's'} ·{' '}
            {drumPlan.predictedJointCount} Joint{drumPlan.predictedJointCount === 1 ? '' : 's'} ·{' '}
            {verifiedCount}/{pkg.nodes.length} Verified
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center p-1 bg-slate-100 rounded-md border border-slate-200">
            <button
              type="button"
              onClick={() => setSubTab('cable')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'cable'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Cable className="w-3.5 h-3.5" />
              Cable &amp; Drum Calc
            </button>
            <button
              type="button"
              onClick={() => setSubTab('topology')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'topology'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Topology &amp; Loss
            </button>
            <button
              type="button"
              onClick={() => setSubTab('boq')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'boq'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              BoQ / MTO
            </button>
            <button
              type="button"
              onClick={() => setSubTab('survey')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'survey'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              Survey Diff &amp; Verify
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowKnowledgeBase((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
              showKnowledgeBase
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            OSP Rules
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-6">
        <div className="max-w-6xl mx-auto space-y-5">
          {showKnowledgeBase && (
            <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Learned OSP Engineering Knowledge Base
                  </h3>
                  <p className="text-xs text-slate-500">
                    Reusable engineering rules distilled from the 9 reference blueprints — decoupled from fixed client branding.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowKnowledgeBase(false)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {OSP_DESIGN_KNOWLEDGE_BASE.map((r) => (
                  <div
                    key={r.id}
                    className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-mono font-bold text-blue-700">{r.id}</span>
                      <span className="font-mono text-slate-500">{r.domain}</span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900">{r.title}</div>
                    <p className="text-[11.5px] text-slate-600 leading-relaxed">{r.rule}</p>
                    <div className="text-[11px] font-mono text-slate-700 pt-1">
                      {r.parameterRange}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* SUB-TAB 1: CABLE LENGTH, SLACK & DRUM JOINT CALCULATOR */}
          {subTab === 'cable' && (
            <div className="space-y-5">
              {/* Configuration Grid */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Cable Length, Chamber Slack &amp; Joint Placement Calculator
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Uses realistic trench-to-cable spacing (e.g., 480 m or 450 m trench for 500 m cable, 950 m for 1,000 m) to predict exact drum cutoffs, Joint Box locations, and manhole slacks.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onApplyCableDrumPlan(config)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Apply Joints &amp; Cable Lengths to Drawing
                  </button>
                </div>

                {/* Spacing Preset Cards */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                  {FIELD_SPACING_PRESETS.map((preset) => {
                    const active = config.presetId === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`text-left p-3 rounded-md border transition-colors ${
                          active
                            ? 'bg-blue-50 border-blue-600 ring-1 ring-blue-600/20'
                            : 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        <div className="text-xs font-bold font-mono text-slate-900">
                          {preset.shortLabel}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {preset.description}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {/* Numeric Parameters */}
                <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 pt-1">
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Trench Spacing (m)
                    </label>
                    <input
                      type="number"
                      min={50}
                      max={3000}
                      value={config.effectiveTrenchSpacingMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          effectiveTrenchSpacingMeters: Math.max(50, Number(e.target.value) || 480),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Nominal Span (m)
                    </label>
                    <input
                      type="number"
                      min={100}
                      max={4000}
                      value={config.nominalSpanMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          nominalSpanMeters: Math.max(100, Number(e.target.value) || 500),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Drum Length (m)
                    </label>
                    <select
                      value={
                        [2000, 3000, 4000].includes(config.drumLengthMeters)
                          ? config.drumLengthMeters
                          : 'custom'
                      }
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        if (Number.isFinite(v) && v >= 500) {
                          setConfig((prev) => ({ ...prev, drumLengthMeters: v }));
                        }
                      }}
                      className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    >
                      <option value={2000}>2,000 m</option>
                      <option value={3000}>3,000 m</option>
                      <option value={4000}>4,000 m</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      HH/MH Slack (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={150}
                      value={config.chamberSlackMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          chamberSlackMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Slack Every N
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={config.slackEveryNChambers}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          slackEveryNChambers: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Joint Slack (m)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={100}
                      value={config.jointSpliceSlackMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          jointSpliceSlackMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Site ODF Slack (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={150}
                      value={config.odfSiteSlackMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          odfSiteSlackMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 mb-1">
                      Sag (%)
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      max={10}
                      value={config.trenchSagPercent}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          trenchSagPercent: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md"
                    />
                  </div>
                </div>

                {/* Summary Metric Strip */}
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                    <div className="text-[10.5px] font-medium text-slate-500">Total Trench</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {drumPlan.totalTrenchMeters.toLocaleString()} m
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-blue-50/70 border border-blue-200">
                    <div className="text-[10.5px] font-medium text-blue-700">Total Cable Needed</div>
                    <div className="text-base font-bold font-mono tabular-nums text-blue-950 mt-0.5">
                      {drumPlan.totalCableMeters.toLocaleString()} m
                    </div>
                    <div className="text-[10.5px] font-mono text-blue-700">
                      +{drumPlan.slackOverheadPercent}% over trench
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                    <div className="text-[10.5px] font-medium text-slate-500">Drums Required</div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {drumPlan.drumsRequired} × {config.drumLengthMeters.toLocaleString()} m
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-amber-50/70 border border-amber-200">
                    <div className="text-[10.5px] font-medium text-amber-800">
                      Predicted Joint Boxes
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-amber-950 mt-0.5">
                      {drumPlan.predictedJointCount} Joints
                    </div>
                    <div className="text-[10.5px] font-mono text-amber-800">
                      {drumPlan.totalJointSlackMeters}m splice slack
                    </div>
                  </div>
                  <div className="p-3 rounded-md bg-slate-50 border border-slate-200">
                    <div className="text-[10.5px] font-medium text-slate-500">
                      Chamber + ODF Slack
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                      {(drumPlan.totalChamberSlackMeters + drumPlan.totalOdfSlackMeters).toLocaleString()} m
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-500">
                      {drumPlan.totalChamberSlackMeters}m HH + {drumPlan.totalOdfSlackMeters}m ODF
                    </div>
                  </div>
                </div>

                {drumPlan.warnings.length > 0 && (
                  <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                    {drumPlan.warnings.map((w, i) => (
                      <div key={i}>Warning: {w}</div>
                    ))}
                  </div>
                )}
              </div>

              {/* Drum Cut & Joint Schedule */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    Drum Allocation &amp; Predicted Joint Box Schedule
                  </span>
                  <span className="text-[11px] font-mono text-slate-500">
                    Safety reserve: {config.drumSafetyReserveMeters}m/drum
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3.5">Drum #</th>
                        <th className="py-2 px-3.5">Start Point</th>
                        <th className="py-2 px-3.5">End / Joint Location</th>
                        <th className="py-2 px-3.5 text-right">Trench (m)</th>
                        <th className="py-2 px-3.5 text-right">Slack (m)</th>
                        <th className="py-2 px-3.5 text-right">Cable Used (m)</th>
                        <th className="py-2 px-3.5 text-right">Spare Tail (m)</th>
                        <th className="py-2 px-3.5 text-right">Utilization</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drumPlan.drums.map((d) => (
                        <tr key={d.drumNumber} className="hover:bg-slate-50">
                          <td className="py-2 px-3.5 font-mono font-bold text-slate-900">
                            DRUM-{String(d.drumNumber).padStart(2, '0')}
                          </td>
                          <td className="py-2 px-3.5 font-mono text-slate-700">{d.startLabel}</td>
                          <td className="py-2 px-3.5 font-mono font-semibold text-slate-900">
                            {d.endLabel}
                            {d.jointCodeAtEnd && (
                              <span className="ml-2 text-amber-700">({d.jointCodeAtEnd} Joint)</span>
                            )}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700">
                            {d.trenchLengthMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700">
                            {d.slackMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums font-semibold text-blue-800">
                            {d.cableUsedMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-600">
                            {d.spareTailMeters.toLocaleString()}
                          </td>
                          <td
                            className={`py-2 px-3.5 text-right font-mono tabular-nums font-semibold ${
                              d.exceedsDrumCapacity ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {d.utilizationPercent}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Per-Chamber Slack & Joint Placement Table */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    Chamber-by-Chamber Cable Length &amp; Slack Allocation ({drumPlan.nodeAllocations.length} Chambers)
                  </span>
                </div>
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 z-10">
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3">Chamber</th>
                        <th className="py-2 px-3">Role / Joint</th>
                        <th className="py-2 px-3 text-right">Trench (m)</th>
                        <th className="py-2 px-3 text-right">Slack Coil (m)</th>
                        <th className="py-2 px-3">Slack Reason</th>
                        <th className="py-2 px-3 text-right">Cable Span (m)</th>
                        <th className="py-2 px-3 text-right">Cum. Cable (m)</th>
                        <th className="py-2 px-3 text-right">Drum #</th>
                        <th className="py-2 px-3 text-right">Drum Rem. (m)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {drumPlan.nodeAllocations.map((a) => (
                        <tr
                          key={a.nodeId}
                          className={
                            a.isJointBox ? 'bg-amber-50/70 hover:bg-amber-50' : 'hover:bg-slate-50'
                          }
                        >
                          <td className="py-2 px-3 font-mono font-bold text-slate-900">
                            {a.nodeId}
                          </td>
                          <td className="py-2 px-3">
                            {a.isJointBox ? (
                              <span className="font-mono font-bold text-amber-800">
                                JOINT BOX · {a.jointCode}
                              </span>
                            ) : a.isNearOdfSite ? (
                              <span className="font-medium text-blue-700">ODF Site Entry</span>
                            ) : (
                              <span className="text-slate-600">Standard Chamber</span>
                            )}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700">
                            {a.trenchIntervalMeters}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {a.slackMeters}
                          </td>
                          <td className="py-2 px-3 text-[11px] text-slate-600">
                            {a.slackReason === 'JOINT_SPLICE'
                              ? 'Drum Splice Loop'
                              : a.slackReason === 'ODF_SITE'
                                ? 'Site ODF Riser'
                                : a.slackReason === 'MAINTENANCE_COIL'
                                  ? 'Chamber Service Coil'
                                  : 'Pass-through'}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                            {a.cableIntervalMeters}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-blue-800">
                            {a.cableCumulativeMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3 text-right font-mono text-slate-700">
                            D{a.drumNumber}
                          </td>
                          <td
                            className={`py-2 px-3 text-right font-mono tabular-nums ${
                              a.drumRemainingMeters < 100 ? 'text-amber-800 font-semibold' : 'text-slate-600'
                            }`}
                          >
                            {a.drumRemainingMeters.toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SUB-TAB 2: TOPOLOGY, SPLICE SCHEDULE & OPTICAL LOSS BUDGET */}
          {subTab === 'topology' && (
            <div className="space-y-5">
              {/* Optical Link Loss Budget Table */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-blue-700" />
                    <span className="text-xs font-bold text-slate-900">
                      ITU-T G.652D Optical Link Attenuation Budget (1310 nm &amp; 1550 nm)
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    Topology: {topology.topologyType} · {topology.fiberCount}F ({topology.tubeCount} Tubes)
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3.5">Route Link</th>
                        <th className="py-2 px-3.5 text-right">Cable (m)</th>
                        <th className="py-2 px-3.5 text-right">Joints</th>
                        <th className="py-2 px-3.5 text-right">1310 nm (0.35 dB/km)</th>
                        <th className="py-2 px-3.5 text-right">1550 nm (0.22 dB/km)</th>
                        <th className="py-2 px-3.5 text-right">Splice + Conn + Margin</th>
                        <th className="py-2 px-3.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {topology.linkBudgets.map((b) => (
                        <tr key={b.routeId} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3.5 font-mono font-semibold text-slate-900">
                            {b.routeId}
                            <div className="text-[10.5px] font-sans font-normal text-slate-500">
                              {b.routeName}
                            </div>
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-800">
                            {b.cableMeters.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700">
                            {b.jointCount}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-slate-900">
                            {b.loss1310Db.toFixed(2)} dB
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-blue-800">
                            {b.loss1550Db.toFixed(2)} dB
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-600">
                            {b.spliceLossDb.toFixed(2)} + {b.connectorLossDb.toFixed(2)} +{' '}
                            {b.safetyMarginDb.toFixed(1)} dB
                          </td>
                          <td className="py-2.5 px-3.5 text-right">
                            <span
                              className={`font-mono font-bold ${
                                b.status === 'PASS' ? 'text-emerald-700' : 'text-amber-700'
                              }`}
                            >
                              {b.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Route Junction Topology */}
              {topology.junctions.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 bg-slate-50">
                    <span className="text-xs font-bold text-slate-800">
                      Detected Route Junctions &amp; Disconnected Leg Boundaries
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                          <th className="py-2 px-3.5">Junction Type</th>
                          <th className="py-2 px-3.5">From Route</th>
                          <th className="py-2 px-3.5">To Route</th>
                          <th className="py-2 px-3.5 text-right">Gap (m)</th>
                          <th className="py-2 px-3.5">Nearest Chamber</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {topology.junctions.map((j) => (
                          <tr key={j.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3.5 font-mono font-semibold text-slate-900">
                              {j.kind}
                            </td>
                            <td className="py-2 px-3.5 text-slate-700">{j.fromRouteName}</td>
                            <td className="py-2 px-3.5 text-slate-700">{j.toRouteName}</td>
                            <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700">
                              {j.gapMeters.toLocaleString()}
                            </td>
                            <td className="py-2 px-3.5 font-mono text-slate-700">
                              {j.nearestNodeId || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* TIA-598 Fiber Core Allocation & Splice Matrix */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-800">
                    TIA-598 Fiber Core Allocation &amp; Splice Schedule
                  </span>
                  <div className="flex items-center gap-1">
                    {TIA_598_COLORS.slice(0, 8).map((c) => (
                      <span
                        key={c.name}
                        title={c.name}
                        className="w-2.5 h-2.5 rounded-full border border-slate-300"
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/50 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3.5">Location</th>
                        <th className="py-2 px-3.5">Type</th>
                        <th className="py-2 px-3.5">Buffer Tube</th>
                        <th className="py-2 px-3.5">Allocated Cores</th>
                        <th className="py-2 px-3.5">Action</th>
                        <th className="py-2 px-3.5 text-right">Splices</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {topology.spliceSchedule.map((s, idx) => (
                        <tr key={`${s.locationId}-${idx}`} className="hover:bg-slate-50">
                          <td className="py-2 px-3.5 font-medium text-slate-900">{s.label}</td>
                          <td className="py-2 px-3.5 font-mono text-[11px] text-slate-600">
                            {s.locationType === 'ODF_SITE' ? 'ODF Site' : 'Joint Box'}
                          </td>
                          <td className="py-2 px-3.5 font-mono text-slate-700">{s.tubeColor}</td>
                          <td className="py-2 px-3.5 font-mono text-slate-800">
                            F{s.fiberStart}–F{s.fiberEnd} ({s.fiberColorRange})
                          </td>
                          <td className="py-2 px-3.5 font-mono text-[11px] text-blue-700">
                            {s.action}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                            {s.spliceCount}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* SUB-TAB 3: AUTOMATED BILL OF QUANTITIES (BoQ / MTO) */}
          {subTab === 'boq' && (
            <div className="space-y-4">
              <div className="bg-white border border-slate-200 rounded-lg px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Automated Bill of Quantities (Material Take-Off)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Computed deterministically from independent route lengths, calculated cable drums, chambers, crossings, and ODF sites.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onExportDxf}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors"
                  >
                    <FileCode2 className="w-3.5 h-3.5" />
                    Export AutoCAD .DXF
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadBoqCsv}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download BoQ (.csv)
                  </button>
                </div>
              </div>

              <div className="bg-white border border-slate-200 rounded-lg overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                      <th className="py-2.5 px-3.5">Code</th>
                      <th className="py-2.5 px-3.5">Category</th>
                      <th className="py-2.5 px-3.5">Item Description</th>
                      <th className="py-2.5 px-3.5">Specification</th>
                      <th className="py-2.5 px-3.5 text-right">Qty</th>
                      <th className="py-2.5 px-3.5">Unit</th>
                      <th className="py-2.5 px-3.5">Engineering Basis</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {boq.items.map((item) => (
                      <tr key={item.itemCode} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3.5 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {item.itemCode}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-600">
                          {item.category}
                        </td>
                        <td className="py-2.5 px-3.5 font-medium text-slate-900">
                          {item.description}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-700">
                          {item.specification}
                        </td>
                        <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-blue-800">
                          {item.quantity.toLocaleString()}
                        </td>
                        <td className="py-2.5 px-3.5 font-mono text-slate-600">{item.unit}</td>
                        <td className="py-2.5 px-3.5 text-slate-600">{item.notes}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* SUB-TAB 4: FIELD SURVEY -> AS-BUILT DIFF & AUDITED VERIFICATION */}
          {subTab === 'survey' && (
            <div className="space-y-5">
              {/* Upload Survey KMZ Box */}
              <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      Field Survey → As-Built GPS Comparison
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Upload a post-installation or field-survey .kmz/.kml to compute GPS chamber shifts against the current design. Applying survey data preserves original coordinates and marks nodes as Surveyed (never auto-verified).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Shift Tolerance (m):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={shiftTolerance}
                      onChange={(e) => setShiftTolerance(Math.max(1, Number(e.target.value) || 5))}
                      className="w-16 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded"
                    />
                    <button
                      type="button"
                      onClick={() => surveyInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-md hover:bg-blue-800 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload Survey KMZ/KML
                    </button>
                    <input
                      ref={surveyInputRef}
                      type="file"
                      accept=".kmz,.kml"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) handleSurveyFileUpload(f);
                      }}
                    />
                  </div>
                </div>

                {surveyError && (
                  <div className="p-3 rounded-md bg-red-50 border border-red-200 text-xs text-red-800">
                    {surveyError}
                  </div>
                )}

                {surveyReport && (
                  <div className="space-y-3 pt-2 border-t border-slate-100">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-slate-700 font-mono">
                        Survey: <strong>{surveyReport.surveyFileName}</strong> · Matched{' '}
                        {surveyReport.matchedCount} · Shifted {surveyReport.shiftedCount} · Added{' '}
                        {surveyReport.addedCount} · Missing {surveyReport.missingCount} · Max Shift{' '}
                        {surveyReport.maxShiftMeters}m · Route Δ{' '}
                        {surveyReport.lengthDeltaMeters >= 0 ? '+' : ''}
                        {surveyReport.lengthDeltaMeters}m
                      </div>
                      <button
                        type="button"
                        onClick={() => onApplySurveyDiff(surveyReport)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 rounded-md hover:bg-emerald-800 transition-colors"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Apply Matched Survey GPS (Mark Surveyed)
                      </button>
                    </div>

                    <div className="overflow-x-auto max-h-[260px] border border-slate-200 rounded-md">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-50">
                          <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3">Design Node</th>
                            <th className="py-2 px-3">Survey Pin</th>
                            <th className="py-2 px-3 text-right">Shift (m)</th>
                            <th className="py-2 px-3">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {surveyReport.items.map((item) => (
                            <tr key={item.id} className="hover:bg-slate-50">
                              <td className="py-2 px-3 font-mono font-bold">
                                <span
                                  className={
                                    item.status === 'MATCHED'
                                      ? 'text-emerald-700'
                                      : item.status === 'SHIFTED'
                                        ? 'text-amber-700'
                                        : item.status === 'ADDED_IN_SURVEY'
                                          ? 'text-blue-700'
                                          : 'text-red-700'
                                  }
                                >
                                  {item.status}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-900">
                                {item.designNodeId || '—'}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-700">
                                {item.surveyName || '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800">
                                {item.shiftMeters !== undefined ? `${item.shiftMeters}m` : '—'}
                              </td>
                              <td className="py-2 px-3 text-slate-600">{item.note}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              {/* Audited Individual Chamber Verification Ledger */}
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-900">
                      Audited Chamber Verification Ledger (Proposed → Surveyed → Installed → Verified)
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Every chamber must be explicitly verified individually; auto-sampled LLD chambers are never bulk-verified.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold text-slate-700">
                    {surveyedCount}/{pkg.nodes.length} Field-Checked · {verifiedCount}/{pkg.nodes.length} Verified
                  </span>
                </div>
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 z-10">
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                        <th className="py-2 px-3.5">Chamber</th>
                        <th className="py-2 px-3.5">GPS Coordinates</th>
                        <th className="py-2 px-3.5">Lifecycle Status</th>
                        <th className="py-2 px-3.5">Latest Audit Trail</th>
                        <th className="py-2 px-3.5 text-right">Sheet</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {pkg.nodes.map((node) => {
                        const currentStatus: AssetLifecycleStatus = node.verified
                          ? 'verified'
                          : node.assetStatus || (node.isAutoGenerated ? 'proposed' : 'supplied');
                        const lastAudit =
                          node.verificationHistory && node.verificationHistory.length > 0
                            ? node.verificationHistory[node.verificationHistory.length - 1]
                            : null;
                        return (
                          <tr key={node.id} className="hover:bg-slate-50">
                            <td className="py-2 px-3.5 font-mono font-bold text-slate-900">
                              {node.id}
                              {node.isJointBox && (
                                <span className="ml-1.5 text-amber-700 font-semibold">
                                  ({node.jointCode || 'JO'})
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3.5 font-mono text-[11px] text-slate-700 tabular-nums">
                              {node.lat.toFixed(6)}, {node.lon.toFixed(6)}
                            </td>
                            <td className="py-2 px-3.5">
                              <select
                                value={currentStatus}
                                onChange={(e) =>
                                  onPromoteNodeStatus(
                                    node.id,
                                    e.target.value as AssetLifecycleStatus
                                  )
                                }
                                className={`px-2 py-1 text-xs font-semibold rounded border ${
                                  currentStatus === 'verified'
                                    ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                                    : currentStatus === 'installed' || currentStatus === 'surveyed'
                                      ? 'bg-blue-50 border-blue-300 text-blue-800'
                                      : 'bg-amber-50 border-amber-300 text-amber-800'
                                }`}
                              >
                                {LIFECYCLE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-3.5 text-[11px] text-slate-600">
                              {lastAudit
                                ? `${lastAudit.fromStatus} → ${lastAudit.toStatus}: ${lastAudit.note || ''}`
                                : node.isAutoGenerated
                                  ? 'Auto-proposed from route spacing (unverified)'
                                  : 'Supplied in source file'}
                            </td>
                            <td className="py-2 px-3.5 text-right">
                              <button
                                type="button"
                                onClick={() => onJumpToSheet(4 + node.sheetGroup)}
                                className="font-mono text-blue-700 hover:underline font-semibold"
                              >
                                Sheet {4 + node.sheetGroup}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
