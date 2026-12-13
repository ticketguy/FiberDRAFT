import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AssetLifecycleStatus,
  BoqCategory,
  BoqLineItem,
  CableCalculatorConfig,
  EngineeringPackage,
  SurveyDiffReport,
} from '../types/engineering';
import {
  BOQ_CATEGORY_LABELS,
  buildNetworkTopologyAndLossBudget,
  calculateCableAndDrumPlan,
  exportBoqToCsv,
  generateBoqReport,
  TIA_598_COLORS,
} from '../lib/ospEngineering';
import { requireApprovedEngineeringRuleProfile } from '../lib/engineeringRuleProfiles';
import { EngineeringRuleProfileEditor } from './EngineeringRuleProfileEditor';
import { parseKmzOrKmlFile } from '../lib/kmzParser';
import { compareDesignToSurveyKmz } from '../lib/asBuiltDiff';
import { OSP_DESIGN_KNOWLEDGE_BASE } from '../lib/designKnowledgeBase';

interface EngineeringSuitePanelProps {
  pkg: EngineeringPackage;
  onUpdatePackage: (nextPkg: EngineeringPackage, statusMsg?: string) => void;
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

const BOQ_CATEGORY_ORDER: BoqCategory[] = [
  'PRELIMINARIES',
  'CIVIL',
  'DUCTS',
  'CHAMBERS',
  'CROSSINGS',
  'CABLE',
  'SPLICING',
  'TERMINATION',
  'TESTING',
  'CUSTOM',
];

const CURRENCY_OPTIONS = ['NGN', 'USD', 'EUR', 'GBP'] as const;

function formatCurrency(amount: number, currency: string): string {
  if (!Number.isFinite(amount) || amount <= 0) return '—';
  const symbol =
    currency === 'NGN' ? '₦' : currency === 'USD' ? '$' : currency === 'EUR' ? '€' : '£';
  return `${symbol}${amount.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}

export const EngineeringSuitePanel: React.FC<EngineeringSuitePanelProps> = ({
  pkg,
  onUpdatePackage,
  onApplyCableDrumPlan,
  onApplySurveyDiff,
  onPromoteNodeStatus,
  onExportDxf,
  onJumpToSheet,
}) => {
  const [subTab, setSubTab] = useState<EngSubTab>('cable');
  const [showKnowledgeBase, setShowKnowledgeBase] = useState(false);

  // Numeric values come only from a complete, approved project rule profile.
  const buildApprovedCableConfig = (target: EngineeringPackage): CableCalculatorConfig | null => {
    try {
      const rules = requireApprovedEngineeringRuleProfile(target.engineeringRuleProfile);
      const mode = target.engineeringRuleProfile?.parameters.cable.jointPlacementMode.value;
      if (mode !== 'auto' && mode !== 'manual') return null;
      return {
        presetId: 'CUSTOM',
        nominalSpanMeters: rules.cable.nominalSpanMeters,
        effectiveTrenchSpacingMeters: rules.cable.effectiveTrenchSpacingMeters,
        drumLengthMeters: rules.cable.drumLengthMeters,
        chamberSlackMeters: rules.cable.chamberSlackMeters,
        slackEveryNChambers: rules.cable.slackEveryNChambers,
        jointSpliceSlackMeters: rules.cable.jointSpliceSlackMeters,
        odfSiteSlackMeters: rules.cable.odfSiteSlackMeters,
        trenchSagPercent: rules.cable.trenchSagPercent,
        drumSafetyReserveMeters: rules.cable.drumSafetyReserveMeters,
        jointPlacementMode: mode,
        manualJointNodeIds: target.cableConfig?.manualJointNodeIds ?? [],
        customNodeSlacks: target.cableConfig?.customNodeSlacks ?? {},
      };
    } catch {
      return null;
    }
  };
  const [configState, setConfigState] = useState<CableCalculatorConfig | null>(() => buildApprovedCableConfig(pkg));
  const config = (configState ?? {}) as CableCalculatorConfig;

  useEffect(() => {
    setConfigState(buildApprovedCableConfig(pkg));
  }, [pkg.id, pkg.engineeringRuleProfile?.version]);

  // Rich BoQ View filters & custom item form
  const [boqCategoryFilter, setBoqCategoryFilter] = useState<BoqCategory | 'ALL'>('ALL');
  const [boqSearch, setBoqSearch] = useState('');
  const [showAddBoqForm, setShowAddBoqForm] = useState(false);
  const [newBoqCategory, setNewBoqCategory] = useState<BoqCategory>('CUSTOM');
  const [newBoqCode, setNewBoqCode] = useState('');
  const [newBoqDesc, setNewBoqDesc] = useState('');
  const [newBoqSpec, setNewBoqSpec] = useState('');
  const [newBoqUnit, setNewBoqUnit] = useState('nos');
  const [newBoqQty, setNewBoqQty] = useState<number>(1);
  const [newBoqRate, setNewBoqRate] = useState<string>('');
  const [newBoqNotes, setNewBoqNotes] = useState('');

  // Field Survey Diff state
  const surveyInputRef = useRef<HTMLInputElement | null>(null);
  const [shiftTolerance, setShiftTolerance] = useState<number>(5);
  const [surveyReport, setSurveyReport] = useState<SurveyDiffReport | null>(null);
  const [surveyError, setSurveyError] = useState<string | null>(null);

  const calculation = useMemo(() => {
    if (!configState) {
      return { plan: null, topology: null, boq: null, error: "No complete approved project engineering rule profile is available." };
    }
    try {
      const plan = calculateCableAndDrumPlan(pkg, configState);
      const topology = buildNetworkTopologyAndLossBudget(pkg, plan);
      const boq = generateBoqReport(pkg, plan);
      return { plan, topology, boq, error: null };
    } catch (error) {
      return {
        plan: null,
        topology: null,
        boq: null,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }, [pkg, configState]);
  const drumPlan = calculation.plan as NonNullable<typeof calculation.plan>;
  const topology = calculation.topology as NonNullable<typeof calculation.topology>;
  const boq = calculation.boq as NonNullable<typeof calculation.boq>;

  // Toggle any chamber as a custom Joint Box directly in the calculator table
  const handleToggleChamberJoint = (nodeId: string, currentlyJoint: boolean) => {
    setConfig((prev) => {
      // Seed manual joints from the current live plan if switching from auto mode
      const currentJointIds =
        prev.jointPlacementMode === 'manual'
          ? new Set(prev.manualJointNodeIds ?? [])
          : new Set(drumPlan.nodeAllocations.filter((a) => a.isJointBox).map((a) => a.nodeId));
      if (currentlyJoint) {
        currentJointIds.delete(nodeId);
      } else {
        currentJointIds.add(nodeId);
      }
      return {
        ...prev,
        presetId: 'CUSTOM',
        jointPlacementMode: 'manual',
        manualJointNodeIds: Array.from(currentJointIds),
      };
    });
  };

  // Override slack coil on an individual chamber
  const handleUpdateChamberSlack = (nodeId: string, valueStr: string) => {
    setConfig((prev) => {
      const nextSlacks = { ...(prev.customNodeSlacks ?? {}) };
      if (valueStr.trim() === '') {
        delete nextSlacks[nodeId];
      } else {
        const parsed = Number(valueStr);
        if (Number.isFinite(parsed) && parsed >= 0) {
          nextSlacks[nodeId] = parsed;
        }
      }
      return {
        ...prev,
        presetId: 'CUSTOM',
        customNodeSlacks: nextSlacks,
      };
    });
  };

  // --- Rich Interactive BoQ Persistence Handlers ---
  const handleUpdateBoqItem = (
    item: BoqLineItem,
    patch: Partial<{ quantity: number; unitRate: number; specification: string; notes: string }>
  ) => {
    const now = new Date().toISOString();
    if (item.isCustom) {
      const nextCustom = (pkg.customBoqItems ?? []).map((c) => {
        if (c.itemCode !== item.itemCode) return c;
        const nextQty = patch.quantity !== undefined ? patch.quantity : c.quantity;
        const nextRate = patch.unitRate !== undefined ? patch.unitRate : c.unitRate;
        return {
          ...c,
          ...patch,
          totalCost:
            nextRate !== undefined && nextRate > 0 ? Math.round(nextQty * nextRate * 100) / 100 : undefined,
        };
      });
      onUpdatePackage({ ...pkg, customBoqItems: nextCustom, updatedAt: now });
      return;
    }

    const prevOverrides = pkg.boqOverrides ?? {};
    const existing = prevOverrides[item.itemCode] ?? {};
    onUpdatePackage({
      ...pkg,
      boqOverrides: {
        ...prevOverrides,
        [item.itemCode]: {
          ...existing,
          ...patch,
        },
      },
      updatedAt: now,
    });
  };

  const handleResetSingleBoqOverride = (itemCode: string) => {
    const nextOverrides = { ...(pkg.boqOverrides ?? {}) };
    delete nextOverrides[itemCode];
    onUpdatePackage(
      { ...pkg, boqOverrides: nextOverrides, updatedAt: new Date().toISOString() },
      `Reset BoQ item ${itemCode} to calculated quantity.`
    );
  };

  const handleResetAllBoqOverrides = () => {
    onUpdatePackage(
      { ...pkg, boqOverrides: {}, updatedAt: new Date().toISOString() },
      'Reset all BoQ quantity & specification overrides to calculated values.'
    );
  };

  const handleAddCustomBoqItem = (e: React.FormEvent) => {
    e.preventDefault();
    const desc = newBoqDesc.trim();
    if (!desc) return;
    const code =
      newBoqCode.trim().toUpperCase() ||
      `OSP-CUS-${String((pkg.customBoqItems?.length ?? 0) + 1).padStart(2, '0')}`;
    const qty = Math.max(0, Number(newBoqQty) || 0);
    const rate = newBoqRate.trim() !== '' ? Math.max(0, Number(newBoqRate) || 0) : undefined;
    const created: BoqLineItem = {
      itemCode: code,
      category: newBoqCategory,
      description: desc,
      specification: newBoqSpec.trim() || 'Project custom specification',
      unit: newBoqUnit.trim() || 'nos',
      quantity: qty,
      unitRate: rate && rate > 0 ? rate : undefined,
      totalCost: rate && rate > 0 ? Math.round(qty * rate * 100) / 100 : undefined,
      notes: newBoqNotes.trim() || 'Engineer custom BoQ item',
      isCustom: true,
    };
    onUpdatePackage(
      {
        ...pkg,
        customBoqItems: [...(pkg.customBoqItems ?? []), created],
        updatedAt: new Date().toISOString(),
      },
      `Added custom BoQ item ${created.itemCode}.`
    );
    setNewBoqCode('');
    setNewBoqDesc('');
    setNewBoqSpec('');
    setNewBoqUnit('nos');
    setNewBoqQty(1);
    setNewBoqRate('');
    setNewBoqNotes('');
    setShowAddBoqForm(false);
  };

  const handleDeleteCustomBoqItem = (itemCode: string) => {
    onUpdatePackage(
      {
        ...pkg,
        customBoqItems: (pkg.customBoqItems ?? []).filter((c) => c.itemCode !== itemCode),
        updatedAt: new Date().toISOString(),
      },
      `Removed custom BoQ item ${itemCode}.`
    );
  };

  const handleChangeCurrency = (currency: string) => {
    onUpdatePackage({ ...pkg, boqCurrency: currency, updatedAt: new Date().toISOString() });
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

  const filteredBoqItems = useMemo(() => {
    const q = boqSearch.trim().toLowerCase();
    return boq.items.filter((item) => {
      if (boqCategoryFilter !== 'ALL' && item.category !== boqCategoryFilter) return false;
      if (!q) return true;
      return (
        item.itemCode.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.specification.toLowerCase().includes(q) ||
        item.notes.toLowerCase().includes(q)
      );
    });
  }, [boq.items, boqCategoryFilter, boqSearch]);

  const groupedBoqSections = useMemo(() => {
    const byCat = new Map<BoqCategory, BoqLineItem[]>();
    for (const item of filteredBoqItems) {
      const list = byCat.get(item.category) ?? [];
      list.push(item);
      byCat.set(item.category, list);
    }
    return BOQ_CATEGORY_ORDER.filter((cat) => byCat.has(cat)).map((cat) => {
      const items = byCat.get(cat)!;
      const subtotal = items.reduce((s, it) => s + (it.totalCost ?? 0), 0);
      return {
        category: cat,
        label: BOQ_CATEGORY_LABELS[cat],
        items,
        subtotal: Math.round(subtotal * 100) / 100,
      };
    });
  }, [filteredBoqItems]);

  const boqOverrideCount = Object.keys(pkg.boqOverrides ?? {}).length;
  const customSlackCount = Object.keys(config.customNodeSlacks ?? {}).length;
  const verifiedCount = pkg.nodes.filter((n) => n.verified).length;
  const surveyedCount = pkg.nodes.filter(
    (n) => n.assetStatus === 'surveyed' || n.assetStatus === 'installed' || n.verified
  ).length;

  return (
    <div className="w-full h-full flex flex-col bg-slate-50 dark:bg-[#070b14] overflow-hidden">
      {/* Header & Sub-Navigation */}
      <div className="bg-white dark:bg-[#0b1120] border-b border-slate-200 dark:border-slate-800/90 px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4 shrink-0">
        <div className="min-w-0">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            OSP Engineering Calculator, BoQ &amp; Field Verification
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-mono tabular-nums">
            Trench {drumPlan.totalTrenchMeters.toLocaleString()}m · Cable{' '}
            {drumPlan.totalCableMeters.toLocaleString()}m (+{drumPlan.slackOverheadPercent}%) ·{' '}
            {drumPlan.drumsRequired} Drum{drumPlan.drumsRequired === 1 ? '' : 's'} ·{' '}
            {drumPlan.predictedJointCount} Joint{drumPlan.predictedJointCount === 1 ? '' : 's'} ·{' '}
            {boq.items.length} BoQ Items
          </p>
        </div>

        <div className="flex items-center gap-2 max-w-full overflow-x-auto">
          <div className="flex items-center p-1 bg-slate-100 dark:bg-slate-950 rounded-md border border-slate-200 dark:border-slate-800 shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('cable')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'cable'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Cable className="w-3.5 h-3.5" />
              Cable &amp; Drum Calc
            </button>
            <button
              type="button"
              onClick={() => setSubTab('boq')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'boq'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              BoQ / MTO ({boq.items.length})
            </button>
            <button
              type="button"
              onClick={() => setSubTab('topology')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'topology'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Network className="w-3.5 h-3.5" />
              Topology &amp; Loss
            </button>
            <button
              type="button"
              onClick={() => setSubTab('survey')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                subTab === 'survey'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              Survey Diff &amp; Verify
            </button>
          </div>

          <button
            type="button"
            onClick={() => setShowKnowledgeBase((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap shrink-0 ${
              showKnowledgeBase
                ? 'bg-slate-900 dark:bg-blue-600 text-white border-slate-900 dark:border-blue-600'
                : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <BookOpen className="w-3.5 h-3.5" />
            OSP Rules
          </button>
        </div>
      </div>

      {/* Main Scrollable Content */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-5">
          {showKnowledgeBase && (
            <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Learned OSP Engineering Knowledge Base
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Reusable engineering rules distilled from the 9 original reference blueprints — decoupled from fixed client branding.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowKnowledgeBase(false)}
                  className="text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {OSP_DESIGN_KNOWLEDGE_BASE.map((r) => (
                  <div
                    key={r.id}
                    className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 bg-slate-50/70 dark:bg-slate-900/60 space-y-1"
                  >
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-mono font-bold text-blue-700 dark:text-sky-400">
                        {r.id}
                      </span>
                      <span className="font-mono text-slate-500 dark:text-slate-400">
                        {r.domain}
                      </span>
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {r.title}
                    </div>
                    <p className="text-[11.5px] text-slate-600 dark:text-slate-400 leading-relaxed">
                      {r.rule}
                    </p>
                    <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 pt-1">
                      {r.parameterRange}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* =================================================================
              SUB-TAB 1: FLEXIBLE CABLE LENGTH, SLACK & JOINT CALCULATOR
             ================================================================= */}
          {subTab === 'cable' && (
            <div className="space-y-5">
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Flexible Cable Length, Chamber Slack &amp; Joint Placement Calculator
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      No fixed rules — enter any manhole distance, custom cable drum length, reserve, or individual chamber slack, and choose automatic drum-cutoff joints or pin your own Joint Boxes below.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onApplyCableDrumPlan(config)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Apply Plan to Drawings &amp; Training Data
                  </button>
                </div>

                {/* Joint Placement Mode + Optional Quick-Fill Spacing Bar */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 pb-2 border-b border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      Joint Placement:
                    </span>
                    <div className="inline-flex p-0.5 rounded-md bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <button
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            jointPlacementMode: 'auto',
                            manualJointNodeIds: [],
                          }))
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                          (config.jointPlacementMode ?? 'auto') === 'auto'
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Auto at Drum Limit
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            jointPlacementMode: 'manual',
                            manualJointNodeIds:
                              prev.manualJointNodeIds && prev.manualJointNodeIds.length > 0
                                ? prev.manualJointNodeIds
                                : drumPlan.nodeAllocations
                                    .filter((a) => a.isJointBox)
                                    .map((a) => a.nodeId),
                          }))
                        }
                        className={`px-2.5 py-1 rounded text-[11px] font-semibold transition-colors ${
                          config.jointPlacementMode === 'manual'
                            ? 'bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        Manual Custom Joints
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400">
                      Quick-fill spacing:
                    </span>
                    {FIELD_SPACING_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => handleQuickFillPreset(preset.id)}
                        className={`px-2 py-1 rounded border text-[11px] font-mono transition-colors ${
                          config.presetId === preset.id
                            ? 'border-blue-500 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-sky-300 font-semibold'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                        title={preset.description}
                      >
                        {preset.shortLabel}
                      </button>
                    ))}
                  </div>
                </div>

                {/* All-Free Numeric Parameter Inputs (Zero Fixed Dropdowns!) */}
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-9 gap-3">
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Chamber Dist (m)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={config.effectiveTrenchSpacingMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          effectiveTrenchSpacingMeters: Math.max(1, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Nominal Span (m)
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={config.nominalSpanMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          nominalSpanMeters: Math.max(1, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Drum Length (m)
                    </label>
                    <input
                      type="number"
                      min={100}
                      step={50}
                      value={config.drumLengthMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          drumLengthMeters: Math.max(100, Number(e.target.value) || 100),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Drum Reserve (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={config.drumSafetyReserveMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          drumSafetyReserveMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Default Slack (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={config.chamberSlackMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          chamberSlackMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Slack Every N
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={config.slackEveryNChambers}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          slackEveryNChambers: Math.max(1, Number(e.target.value) || 1),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Joint Slack (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={config.jointSpliceSlackMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          jointSpliceSlackMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Site ODF (m)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={config.odfSiteSlackMeters}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          odfSiteSlackMeters: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[10.5px] font-semibold text-slate-600 dark:text-slate-400 mb-1">
                      Sag (%)
                    </label>
                    <input
                      type="number"
                      step={0.5}
                      min={0}
                      value={config.trenchSagPercent}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          presetId: 'CUSTOM',
                          trenchSagPercent: Math.max(0, Number(e.target.value) || 0),
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                  </div>
                </div>

                {/* Summary Metric Strip */}
                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Total Trench
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {drumPlan.totalTrenchMeters.toLocaleString()} m
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800">
                    <div className="text-[10.5px] font-medium text-blue-700 dark:text-sky-400">
                      Total Cable Needed
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-blue-950 dark:text-sky-200 mt-0.5">
                      {drumPlan.totalCableMeters.toLocaleString()} m
                    </div>
                    <div className="text-[10.5px] font-mono text-blue-700 dark:text-sky-400">
                      +{drumPlan.slackOverheadPercent}% over trench
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Drums Required
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {drumPlan.drumsRequired} × {config.drumLengthMeters.toLocaleString()} m
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-amber-50/70 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-800">
                    <div className="text-[10.5px] font-medium text-amber-800 dark:text-amber-300">
                      Joint Boxes ({config.jointPlacementMode === 'manual' ? 'Manual' : 'Auto'})
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-amber-950 dark:text-amber-200 mt-0.5">
                      {drumPlan.predictedJointCount} Joints
                    </div>
                    <div className="text-[10.5px] font-mono text-amber-800 dark:text-amber-400">
                      {drumPlan.totalJointSlackMeters}m splice slack
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Chamber + ODF Slack
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {(drumPlan.totalChamberSlackMeters + drumPlan.totalOdfSlackMeters).toLocaleString()} m
                    </div>
                    <div className="text-[10.5px] font-mono text-slate-500 dark:text-slate-400">
                      {drumPlan.totalChamberSlackMeters}m HH + {drumPlan.totalOdfSlackMeters}m ODF
                    </div>
                  </div>
                </div>

                {drumPlan.warnings.length > 0 && (
                  <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                    {drumPlan.warnings.map((w, i) => (
                      <div key={i}>Warning: {w}</div>
                    ))}
                  </div>
                )}
              </div>

              {/* Drum Cut & Joint Schedule */}
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Drum Allocation &amp; Joint Box Schedule
                  </span>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Drum: {config.drumLengthMeters.toLocaleString()}m · Reserve: {config.drumSafetyReserveMeters}m
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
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
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {drumPlan.drums.map((d) => (
                        <tr
                          key={d.drumNumber}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2 px-3.5 font-mono font-bold text-slate-900 dark:text-white">
                            DRUM-{String(d.drumNumber).padStart(2, '0')}
                          </td>
                          <td className="py-2 px-3.5 font-mono text-slate-700 dark:text-slate-300">
                            {d.startLabel}
                          </td>
                          <td className="py-2 px-3.5 font-mono font-semibold text-slate-900 dark:text-white">
                            {d.endLabel}
                            {d.jointCodeAtEnd && (
                              <span className="ml-2 text-amber-700 dark:text-amber-400">
                                ({d.jointCodeAtEnd} Joint)
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {d.trenchLengthMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {d.slackMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums font-semibold text-blue-800 dark:text-sky-400">
                            {d.cableUsedMeters.toLocaleString()}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {d.spareTailMeters.toLocaleString()}
                          </td>
                          <td
                            className={`py-2 px-3.5 text-right font-mono tabular-nums font-semibold ${
                              d.exceedsDrumCapacity
                                ? 'text-rose-700 dark:text-rose-400'
                                : 'text-emerald-700 dark:text-emerald-400'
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

              {/* Interactive Chamber-by-Chamber Cable, Custom Slack & Joint Pinning Table */}
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Chamber-by-Chamber Cable, Slack &amp; Joint Control ({drumPlan.nodeAllocations.length} Chambers)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Click any chamber&apos;s Joint toggle to pin/unpin a Joint Box, or type any custom slack (m) directly.
                    </p>
                  </div>
                  {customSlackCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setConfig((prev) => ({ ...prev, customNodeSlacks: {} }))
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Clear {customSlackCount} custom slack{customSlackCount === 1 ? '' : 's'}
                    </button>
                  )}
                </div>
                <div className="overflow-x-auto max-h-[420px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 z-10">
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-3">Chamber</th>
                        <th className="py-2 px-3">Joint Box</th>
                        <th className="py-2 px-3 text-right">Trench (m)</th>
                        <th className="py-2 px-3 text-right">Slack Coil (m)</th>
                        <th className="py-2 px-3">Slack Basis</th>
                        <th className="py-2 px-3 text-right">Cable Span (m)</th>
                        <th className="py-2 px-3 text-right">Cum. Cable (m)</th>
                        <th className="py-2 px-3 text-right">Drum #</th>
                        <th className="py-2 px-3 text-right">Drum Rem. (m)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {drumPlan.nodeAllocations.map((a) => {
                        const hasCustomSlack =
                          config.customNodeSlacks?.[a.nodeId] !== undefined;
                        return (
                          <tr
                            key={a.nodeId}
                            className={
                              a.isJointBox
                                ? 'bg-amber-50/70 dark:bg-amber-950/30 hover:bg-amber-50 dark:hover:bg-amber-950/45'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }
                          >
                            <td className="py-2 px-3 font-mono font-bold text-slate-900 dark:text-white">
                              {a.nodeId}
                            </td>
                            <td className="py-2 px-3">
                              <button
                                type="button"
                                onClick={() => handleToggleChamberJoint(a.nodeId, a.isJointBox)}
                                className={`px-2 py-0.5 rounded border text-[11px] font-mono font-semibold transition-colors ${
                                  a.isJointBox
                                    ? 'border-amber-500/60 bg-amber-100 dark:bg-amber-900/50 text-amber-900 dark:text-amber-200'
                                    : 'border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:border-slate-400 dark:hover:border-slate-500 hover:text-slate-900 dark:hover:text-white'
                                }`}
                                title="Click to toggle Joint Box placement here"
                              >
                                {a.isJointBox
                                  ? `JOINT · ${a.jointCode || 'JO'}`
                                  : a.isNearOdfSite
                                    ? 'ODF Entry'
                                    : 'Set Joint'}
                              </button>
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {a.trenchIntervalMeters}
                            </td>
                            <td className="py-2 px-3 text-right">
                              <input
                                type="number"
                                min={0}
                                value={a.slackMeters}
                                onChange={(e) =>
                                  handleUpdateChamberSlack(a.nodeId, e.target.value)
                                }
                                aria-label={`Slack meters at ${a.nodeId}`}
                                className={`w-16 px-1.5 py-0.5 text-right font-mono tabular-nums text-xs rounded border focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                                  hasCustomSlack
                                    ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/60 text-blue-900 dark:text-sky-200 font-bold'
                                    : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white'
                                }`}
                              />
                            </td>
                            <td className="py-2 px-3 text-[11px] text-slate-600 dark:text-slate-400">
                              {hasCustomSlack
                                ? 'Custom Override'
                                : a.slackReason === 'JOINT_SPLICE'
                                  ? 'Drum Splice Loop'
                                  : a.slackReason === 'ODF_SITE'
                                    ? 'Site ODF Riser'
                                    : a.slackReason === 'MAINTENANCE_COIL'
                                      ? 'Chamber Coil'
                                      : 'Pass-through'}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                              {a.cableIntervalMeters}
                            </td>
                            <td className="py-2 px-3 text-right font-mono tabular-nums font-semibold text-blue-800 dark:text-sky-400">
                              {a.cableCumulativeMeters.toLocaleString()}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-slate-700 dark:text-slate-300">
                              D{a.drumNumber}
                            </td>
                            <td
                              className={`py-2 px-3 text-right font-mono tabular-nums ${
                                a.drumRemainingMeters < 100
                                  ? 'text-amber-800 dark:text-amber-400 font-semibold'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {a.drumRemainingMeters.toLocaleString()}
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

          {/* =================================================================
              SUB-TAB 2: MODERN, RICH INTERACTIVE BILL OF QUANTITIES (BoQ / MTO)
             ================================================================= */}
          {subTab === 'boq' && (
            <div className="space-y-4">
              {/* Top BoQ Studio Header & KPI Summary */}
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Full Telecom OSP Bill of Quantities (BoQ / MTO)
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Complete civil, ducting, chambers, crossings, optical cable, splicing, ODF termination, and OTDR testing schedule. Edit any quantity, specification, or optional unit rate inline — changes sync to your project and training exports.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={boq.currency}
                      onChange={(e) => handleChangeCurrency(e.target.value)}
                      aria-label="BoQ Currency"
                      className="px-2.5 py-1.5 text-xs font-mono font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-800 dark:text-slate-200"
                    >
                      {CURRENCY_OPTIONS.map((cur) => (
                        <option key={cur} value={cur}>
                          {cur}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => setShowAddBoqForm((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add Item
                    </button>
                    <button
                      type="button"
                      onClick={onExportDxf}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      DXF
                    </button>
                    <button
                      type="button"
                      onClick={handleDownloadBoqCsv}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 rounded-lg transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Export CSV
                    </button>
                  </div>
                </div>

                {/* BoQ KPI Row */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3">
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Schedule Coverage
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {boq.items.length} Items · {boq.categorySummary.length} Sections
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 p-3">
                    <div className="text-[10.5px] font-medium text-slate-500 dark:text-slate-400">
                      Civil Trench &amp; Sub-Duct
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                      {boq.totalTrenchMeters.toLocaleString()} m
                    </div>
                  </div>
                  <div className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/35 p-3">
                    <div className="text-[10.5px] font-medium text-blue-700 dark:text-sky-400">
                      Optical Cable &amp; Drums
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-blue-950 dark:text-sky-200 mt-0.5">
                      {boq.totalCableMeters.toLocaleString()} m ({drumPlan.drumsRequired} Drums)
                    </div>
                  </div>
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50/60 dark:bg-emerald-950/30 p-3">
                    <div className="text-[10.5px] font-medium text-emerald-800 dark:text-emerald-400">
                      Estimated Total ({boq.currency})
                    </div>
                    <div className="text-base font-bold font-mono tabular-nums text-emerald-950 dark:text-emerald-200 mt-0.5">
                      {boq.estimatedTotalCost > 0
                        ? formatCurrency(boq.estimatedTotalCost, boq.currency)
                        : 'Enter unit rates'}
                    </div>
                  </div>
                </div>

                {/* Expandable Add Custom BoQ Item Form */}
                {showAddBoqForm && (
                  <form
                    onSubmit={handleAddCustomBoqItem}
                    className="rounded-lg border border-blue-200 dark:border-blue-800 bg-blue-50/40 dark:bg-slate-900/80 p-4 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">
                        Add Custom Material / Service Line Item
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAddBoqForm(false)}
                        className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <select
                        value={newBoqCategory}
                        onChange={(e) => setNewBoqCategory(e.target.value as BoqCategory)}
                        className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                      >
                        {BOQ_CATEGORY_ORDER.map((cat) => (
                          <option key={cat} value={cat}>
                            {BOQ_CATEGORY_LABELS[cat]}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={newBoqCode}
                        onChange={(e) => setNewBoqCode(e.target.value)}
                        placeholder="Item code (auto if blank)"
                        className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        required
                        value={newBoqDesc}
                        onChange={(e) => setNewBoqDesc(e.target.value)}
                        placeholder="Description (e.g. Rock Trenching / Traffic Control)…"
                        className="sm:col-span-2 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                      />
                      <input
                        type="text"
                        value={newBoqSpec}
                        onChange={(e) => setNewBoqSpec(e.target.value)}
                        placeholder="Specification…"
                        className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                      />
                      <div className="flex gap-2">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={newBoqQty}
                          onChange={(e) => setNewBoqQty(Number(e.target.value) || 0)}
                          placeholder="Qty"
                          className="w-24 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                        />
                        <input
                          type="text"
                          value={newBoqUnit}
                          onChange={(e) => setNewBoqUnit(e.target.value)}
                          placeholder="Unit (m/nos/lot)"
                          className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                        />
                      </div>
                      <input
                        type="number"
                        min={0}
                        step="any"
                        value={newBoqRate}
                        onChange={(e) => setNewBoqRate(e.target.value)}
                        placeholder={`Optional unit rate (${boq.currency})`}
                        className="px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                      />
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={newBoqNotes}
                          onChange={(e) => setNewBoqNotes(e.target.value)}
                          placeholder="Basis / notes…"
                          className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                        />
                        <button
                          type="submit"
                          className="px-3.5 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold whitespace-nowrap"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {/* Category Filter Tabs + Search + Reset */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-1 overflow-x-auto max-w-full pb-1">
                    <button
                      type="button"
                      onClick={() => setBoqCategoryFilter('ALL')}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors ${
                        boqCategoryFilter === 'ALL'
                          ? 'bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950'
                          : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      All ({boq.items.length})
                    </button>
                    {boq.categorySummary.map((summary) => (
                      <button
                        key={summary.category}
                        type="button"
                        onClick={() => setBoqCategoryFilter(summary.category)}
                        className={`px-2.5 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                          boqCategoryFilter === summary.category
                            ? 'bg-slate-900 dark:bg-sky-500 text-white dark:text-slate-950 font-semibold'
                            : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        {summary.label} ({summary.itemCount})
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={boqSearch}
                        onChange={(e) => setBoqSearch(e.target.value)}
                        placeholder="Search code, item, spec…"
                        className="w-48 sm:w-56 pl-8 pr-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                      />
                    </div>
                    {boqOverrideCount > 0 && (
                      <button
                        type="button"
                        onClick={handleResetAllBoqOverrides}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-slate-800 rounded-lg"
                        title="Reset all edited quantities/rates"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset ({boqOverrideCount})
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Grouped Interactive BoQ Sections */}
              {groupedBoqSections.length === 0 ? (
                <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  No BoQ line items match your search filter.
                </div>
              ) : (
                <div className="space-y-4">
                  {groupedBoqSections.map((section) => (
                    <div
                      key={section.category}
                      className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
                    >
                      <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/70 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">
                            {section.label}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            · {section.items.length} item{section.items.length === 1 ? '' : 's'}
                          </span>
                        </div>
                        {section.subtotal > 0 && (
                          <span className="font-mono text-xs font-bold tabular-nums text-emerald-700 dark:text-emerald-400">
                            Subtotal: {formatCurrency(section.subtotal, boq.currency)}
                          </span>
                        )}
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                          <thead>
                            <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                              <th className="py-2 px-3.5 w-28">Code</th>
                              <th className="py-2 px-3">Item Description &amp; Engineering Basis</th>
                              <th className="py-2 px-3 w-52">Specification</th>
                              <th className="py-2 px-2.5 text-right w-24">Qty</th>
                              <th className="py-2 px-2 w-14">Unit</th>
                              <th className="py-2 px-2.5 text-right w-28">Rate ({boq.currency})</th>
                              <th className="py-2 px-3.5 text-right w-28">Total</th>
                              <th className="py-2 px-2 w-10" />
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {section.items.map((item) => (
                              <tr
                                key={item.itemCode}
                                className="hover:bg-slate-50/80 dark:hover:bg-slate-800/35"
                              >
                                <td className="py-2.5 px-3.5 font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap align-top">
                                  {item.itemCode}
                                  {item.isModified && (
                                    <div className="text-[9.5px] font-normal text-blue-600 dark:text-sky-400">
                                      Edited
                                    </div>
                                  )}
                                  {item.isCustom && (
                                    <div className="text-[9.5px] font-normal text-emerald-600 dark:text-emerald-400">
                                      Custom
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 align-top">
                                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                                    {item.description}
                                  </div>
                                  <input
                                    type="text"
                                    value={item.notes}
                                    onChange={(e) =>
                                      handleUpdateBoqItem(item, { notes: e.target.value })
                                    }
                                    aria-label={`Notes for ${item.itemCode}`}
                                    className="mt-1 w-full bg-transparent text-[11px] text-slate-500 dark:text-slate-400 focus:text-slate-900 dark:focus:text-slate-200 focus:bg-white dark:focus:bg-slate-950 focus:px-1.5 rounded focus:outline-none focus:ring-1 focus:ring-blue-500/60"
                                  />
                                </td>
                                <td className="py-2.5 px-3 align-top">
                                  <input
                                    type="text"
                                    value={item.specification}
                                    onChange={(e) =>
                                      handleUpdateBoqItem(item, { specification: e.target.value })
                                    }
                                    aria-label={`Specification for ${item.itemCode}`}
                                    className="w-full px-2 py-1 text-[11px] font-mono bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded text-slate-800 dark:text-slate-200 focus:border-blue-500 focus:outline-none"
                                  />
                                </td>
                                <td className="py-2.5 px-2.5 text-right align-top">
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={item.quantity}
                                    onChange={(e) =>
                                      handleUpdateBoqItem(item, {
                                        quantity: Math.max(0, Number(e.target.value) || 0),
                                      })
                                    }
                                    aria-label={`Quantity for ${item.itemCode}`}
                                    className="w-20 px-2 py-1 text-right font-mono tabular-nums font-bold text-blue-800 dark:text-sky-400 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded focus:border-blue-500 focus:outline-none"
                                  />
                                </td>
                                <td className="py-2.5 px-2 font-mono text-[11px] text-slate-600 dark:text-slate-400 align-top pt-3.5">
                                  {item.unit}
                                </td>
                                <td className="py-2.5 px-2.5 text-right align-top">
                                  <input
                                    type="number"
                                    min={0}
                                    step="any"
                                    value={item.unitRate ?? ''}
                                    placeholder="0"
                                    onChange={(e) =>
                                      handleUpdateBoqItem(item, {
                                        unitRate:
                                          e.target.value.trim() === ''
                                            ? 0
                                            : Math.max(0, Number(e.target.value) || 0),
                                      })
                                    }
                                    aria-label={`Unit rate for ${item.itemCode}`}
                                    className="w-24 px-2 py-1 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded placeholder:text-slate-400 focus:border-blue-500 focus:outline-none"
                                  />
                                </td>
                                <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 align-top pt-3.5 whitespace-nowrap">
                                  {formatCurrency(item.totalCost ?? 0, boq.currency)}
                                </td>
                                <td className="py-2.5 px-2 align-top pt-3 text-right">
                                  {item.isCustom ? (
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteCustomBoqItem(item.itemCode)}
                                      className="p-1 text-slate-400 hover:text-rose-500"
                                      title="Delete custom item"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  ) : item.isModified ? (
                                    <button
                                      type="button"
                                      onClick={() => handleResetSingleBoqOverride(item.itemCode)}
                                      className="p-1 text-slate-400 hover:text-blue-500"
                                      title="Restore calculated default"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  ) : null}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* =================================================================
              SUB-TAB 3: TOPOLOGY, SPLICE SCHEDULE & OPTICAL LOSS BUDGET
             ================================================================= */}
          {subTab === 'topology' && (
            <div className="space-y-5">
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-blue-700 dark:text-sky-400" />
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      ITU-T G.652D Optical Link Attenuation Budget (1310 nm &amp; 1550 nm)
                    </span>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Topology: {topology.topologyType} · {topology.fiberCount}F ({topology.tubeCount} Tubes)
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-3.5">Route Link</th>
                        <th className="py-2 px-3.5 text-right">Cable (m)</th>
                        <th className="py-2 px-3.5 text-right">Joints</th>
                        <th className="py-2 px-3.5 text-right">1310 nm (0.35 dB/km)</th>
                        <th className="py-2 px-3.5 text-right">1550 nm (0.22 dB/km)</th>
                        <th className="py-2 px-3.5 text-right">Splice + Conn + Margin</th>
                        <th className="py-2 px-3.5 text-right">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {topology.linkBudgets.map((b) => (
                        <tr
                          key={b.routeId}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2.5 px-3.5 font-mono font-semibold text-slate-900 dark:text-white">
                            {b.routeId}
                            <div className="text-[10.5px] font-sans font-normal text-slate-500 dark:text-slate-400">
                              {b.routeName}
                            </div>
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                            {b.cableMeters.toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                            {b.jointCount}
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                            {b.loss1310Db.toFixed(2)} dB
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums font-bold text-blue-800 dark:text-sky-400">
                            {b.loss1550Db.toFixed(2)} dB
                          </td>
                          <td className="py-2.5 px-3.5 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                            {b.spliceLossDb.toFixed(2)} + {b.connectorLossDb.toFixed(2)} +{' '}
                            {b.safetyMarginDb.toFixed(1)} dB
                          </td>
                          <td className="py-2.5 px-3.5 text-right">
                            <span
                              className={`font-mono font-bold ${
                                b.status === 'PASS'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-700 dark:text-amber-400'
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

              {topology.junctions.length > 0 && (
                <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Detected Route Junctions &amp; Disconnected Leg Boundaries
                    </span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                          <th className="py-2 px-3.5">Junction Type</th>
                          <th className="py-2 px-3.5">From Route</th>
                          <th className="py-2 px-3.5">To Route</th>
                          <th className="py-2 px-3.5 text-right">Gap (m)</th>
                          <th className="py-2 px-3.5">Nearest Chamber</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                        {topology.junctions.map((j) => (
                          <tr
                            key={j.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-2 px-3.5 font-mono font-semibold text-slate-900 dark:text-white">
                              {j.kind}
                            </td>
                            <td className="py-2 px-3.5 text-slate-700 dark:text-slate-300">
                              {j.fromRouteName}
                            </td>
                            <td className="py-2 px-3.5 text-slate-700 dark:text-slate-300">
                              {j.toRouteName}
                            </td>
                            <td className="py-2 px-3.5 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                              {j.gapMeters.toLocaleString()}
                            </td>
                            <td className="py-2 px-3.5 font-mono text-slate-700 dark:text-slate-300">
                              {j.nearestNodeId || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    TIA-598 Fiber Core Allocation &amp; Splice Schedule
                  </span>
                  <div className="flex items-center gap-1">
                    {TIA_598_COLORS.slice(0, 8).map((c) => (
                      <span
                        key={c.name}
                        title={c.name}
                        className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-slate-700"
                        style={{ backgroundColor: c.hex }}
                      />
                    ))}
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/70 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-3.5">Location</th>
                        <th className="py-2 px-3.5">Type</th>
                        <th className="py-2 px-3.5">Buffer Tube</th>
                        <th className="py-2 px-3.5">Allocated Cores</th>
                        <th className="py-2 px-3.5">Action</th>
                        <th className="py-2 px-3.5 text-right">Splices</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {topology.spliceSchedule.map((s, idx) => (
                        <tr
                          key={`${s.locationId}-${idx}`}
                          className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                        >
                          <td className="py-2 px-3.5 font-medium text-slate-900 dark:text-white">
                            {s.label}
                          </td>
                          <td className="py-2 px-3.5 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                            {s.locationType === 'ODF_SITE' ? 'ODF Site' : 'Joint Box'}
                          </td>
                          <td className="py-2 px-3.5 font-mono text-slate-700 dark:text-slate-300">
                            {s.tubeColor}
                          </td>
                          <td className="py-2 px-3.5 font-mono text-slate-800 dark:text-slate-200">
                            F{s.fiberStart}–F{s.fiberEnd} ({s.fiberColorRange})
                          </td>
                          <td className="py-2 px-3.5 font-mono text-[11px] text-blue-700 dark:text-sky-400">
                            {s.action}
                          </td>
                          <td className="py-2 px-3.5 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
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

          {/* =================================================================
              SUB-TAB 4: FIELD SURVEY -> AS-BUILT DIFF & AUDITED VERIFICATION
             ================================================================= */}
          {subTab === 'survey' && (
            <div className="space-y-5">
              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Field Survey → As-Built GPS Comparison
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Upload a post-installation or field-survey .kmz/.kml to compute GPS chamber shifts against the current design. Applying survey data preserves original coordinates and marks nodes as Surveyed (never auto-verified).
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                      Shift Tolerance (m):
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={shiftTolerance}
                      onChange={(e) => setShiftTolerance(Math.max(1, Number(e.target.value) || 5))}
                      className="w-16 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-blue-500"
                    />
                    <button
                      type="button"
                      onClick={() => surveyInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-500 transition-colors"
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
                  <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
                    {surveyError}
                  </div>
                )}

                {surveyReport && (
                  <div className="space-y-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="text-xs text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                        Survey:{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {surveyReport.surveyFileName}
                        </strong>{' '}
                        · Matched {surveyReport.matchedCount} · Shifted {surveyReport.shiftedCount}{' '}
                        · Added {surveyReport.addedCount} · Missing {surveyReport.missingCount} ·
                        Max Shift {surveyReport.maxShiftMeters}m · Route Δ{' '}
                        {surveyReport.lengthDeltaMeters >= 0 ? '+' : ''}
                        {surveyReport.lengthDeltaMeters}m
                      </div>
                      <button
                        type="button"
                        onClick={() => onApplySurveyDiff(surveyReport)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-500 transition-colors"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Apply Matched Survey GPS (Mark Surveyed)
                      </button>
                    </div>

                    <div className="overflow-x-auto max-h-[260px] border border-slate-200 dark:border-slate-800 rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900">
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3">Design Node</th>
                            <th className="py-2 px-3">Survey Pin</th>
                            <th className="py-2 px-3 text-right">Shift (m)</th>
                            <th className="py-2 px-3">Notes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                          {surveyReport.items.map((item) => (
                            <tr
                              key={item.id}
                              className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                            >
                              <td className="py-2 px-3 font-mono font-bold">
                                <span
                                  className={
                                    item.status === 'MATCHED'
                                      ? 'text-emerald-700 dark:text-emerald-400'
                                      : item.status === 'SHIFTED'
                                        ? 'text-amber-700 dark:text-amber-400'
                                        : item.status === 'ADDED_IN_SURVEY'
                                          ? 'text-blue-700 dark:text-sky-400'
                                          : 'text-rose-700 dark:text-rose-400'
                                  }
                                >
                                  {item.status}
                                </span>
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-900 dark:text-white">
                                {item.designNodeId || '—'}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300">
                                {item.surveyName || '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-800 dark:text-slate-200">
                                {item.shiftMeters !== undefined ? `${item.shiftMeters}m` : '—'}
                              </td>
                              <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                                {item.note}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>

              <div className="bg-white dark:bg-[#0d1322] border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      Audited Chamber Verification Ledger (Proposed → Surveyed → Installed → Verified)
                    </span>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Every chamber must be explicitly verified individually; auto-sampled LLD chambers are never bulk-verified.
                    </p>
                  </div>
                  <span className="text-xs font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-300">
                    {surveyedCount}/{pkg.nodes.length} Field-Checked · {verifiedCount}/{pkg.nodes.length} Verified
                  </span>
                </div>
                <div className="overflow-x-auto max-h-[380px]">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 z-10">
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-3.5">Chamber</th>
                        <th className="py-2 px-3.5">GPS Coordinates</th>
                        <th className="py-2 px-3.5">Lifecycle Status</th>
                        <th className="py-2 px-3.5">Latest Audit Trail</th>
                        <th className="py-2 px-3.5 text-right">Sheet</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {pkg.nodes.map((node) => {
                        const currentStatus: AssetLifecycleStatus = node.verified
                          ? 'verified'
                          : node.assetStatus || (node.isAutoGenerated ? 'proposed' : 'supplied');
                        const lastAudit =
                          node.verificationHistory && node.verificationHistory.length > 0
                            ? node.verificationHistory[node.verificationHistory.length - 1]
                            : null;
                        return (
                          <tr
                            key={node.id}
                            className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-2 px-3.5 font-mono font-bold text-slate-900 dark:text-white">
                              {node.id}
                              {node.isJointBox && (
                                <span className="ml-1.5 text-amber-700 dark:text-amber-400 font-semibold">
                                  ({node.jointCode || 'JO'})
                                </span>
                              )}
                            </td>
                            <td className="py-2 px-3.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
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
                                className={`px-2 py-1 text-xs font-semibold rounded border focus:outline-none focus:ring-1 focus:ring-blue-500 ${
                                  currentStatus === 'verified'
                                    ? 'bg-emerald-50 dark:bg-emerald-950/60 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300'
                                    : currentStatus === 'installed' || currentStatus === 'surveyed'
                                      ? 'bg-blue-50 dark:bg-blue-950/60 border-blue-300 dark:border-blue-700 text-blue-800 dark:text-sky-300'
                                      : 'bg-amber-50 dark:bg-amber-950/50 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
                                }`}
                              >
                                {LIFECYCLE_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="py-2 px-3.5 text-[11px] text-slate-600 dark:text-slate-400">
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
                                className="font-mono text-blue-700 dark:text-sky-400 hover:underline font-semibold"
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
