export type DesignStage = 'HLD' | 'LLD' | 'AS-BUILT';

export type TitleBlockStyle = 'CUSTOM' | 'MTN_BAYOBAB' | 'BAYOBAB_ICHIEM';
export type DraftingStyle = 'VECTOR_URBAN' | 'HIGHWAY_LONGHAUL';
export type NodePrefix = string;
export type DistributionStyle = 'INLINE' | 'STACKED_WITH_LENGTHS';
export type CrossingKind = 'THRUSTBORING' | 'CULVERT' | 'DRAINAGE' | 'ROAD_CROSSING';
export type LandmarkSource = 'pinned' | 'suggested' | 'user-edit';
export type AssetLifecycleStatus =
  | 'supplied'
  | 'proposed'
  | 'existing'
  | 'surveyed'
  | 'installed'
  | 'verified';

export interface CoordinatePoint3D {
  lat: number;
  lon: number;
  alt?: number;
}

export interface CoordinateValidationIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  featureName?: string;
  folderPath?: string[];
  rawToken?: string;
}

export interface CoordinateSystemReport {
  valid: boolean;
  utmZones: number[];
  hemispheres: Array<'N' | 'S'>;
  spansMultipleZones: boolean;
  issues: CoordinateValidationIssue[];
}

export interface RouteGeometry {
  id: string;
  name: string;
  folderPath: string[];
  description?: string;
  points: Array<[number, number]>; // validated [lat, lon]
  originalCoordinates: CoordinatePoint3D[];
  lengthMeters: number;
  utmZone: number;
  hemisphere: 'N' | 'S';
  connectedToPrevious: boolean;
  gapFromPreviousMeters: number;
  assetStatus: AssetLifecycleStatus;
  source: 'kmz' | 'synthesized' | 'user-edit';
  extendedData?: Record<string, string>;
}

export type EngineeringParameterStatus =
  | "source_explicit"
  | "engineer_approved"
  | "missing"
  | "candidate_unapproved";

export interface EngineeringRuleEvidenceRef {
  artifactId: string;
  sourceFile: string;
  sourceRef: string;
  sha256: string;
  note?: string;
}

export interface EngineeringRuleParameter<T> {
  value: T | null;
  unit: string;
  status: EngineeringParameterStatus;
  sourceEvidence: EngineeringRuleEvidenceRef[];
  approvedBy?: string;
  approvedAt?: string;
  note?: string;
}

export interface EngineeringRuleProfile {
  profileId: string;
  version: number;
  name: string;
  scope: {
    clientName?: string;
    operator?: string;
    partnerName?: string;
    region: string;
    stage: DesignStage;
  };
  createdBy: string;
  createdAt: string;
  parameters: {
    construction: {
      trenchWidthMm: EngineeringRuleParameter<number>;
      trenchDepthMm: EngineeringRuleParameter<number>;
      hdpeDuctCount: EngineeringRuleParameter<number>;
      fiberCount: EngineeringRuleParameter<number>;
    };
    cable: {
      jointPlacementMode: EngineeringRuleParameter<"auto" | "manual">;
      nominalSpanMeters: EngineeringRuleParameter<number>;
      effectiveTrenchSpacingMeters: EngineeringRuleParameter<number>;
      drumLengthMeters: EngineeringRuleParameter<number>;
      chamberSlackMeters: EngineeringRuleParameter<number>;
      slackEveryNChambers: EngineeringRuleParameter<number>;
      jointSpliceSlackMeters: EngineeringRuleParameter<number>;
      odfSiteSlackMeters: EngineeringRuleParameter<number>;
      trenchSagPercent: EngineeringRuleParameter<number>;
      drumSafetyReserveMeters: EngineeringRuleParameter<number>;
    };
    optical: {
      attenuation1310DbPerKm: EngineeringRuleParameter<number>;
      attenuation1550DbPerKm: EngineeringRuleParameter<number>;
      spliceLossDb: EngineeringRuleParameter<number>;
      connectorLossDb: EngineeringRuleParameter<number>;
      connectorPairsPerLink: EngineeringRuleParameter<number>;
      safetyMarginDb: EngineeringRuleParameter<number>;
      maximumLoss1310Db: EngineeringRuleParameter<number>;
      maximumLoss1550Db: EngineeringRuleParameter<number>;
      fibersPerTube: EngineeringRuleParameter<number>;
      routeConnectionToleranceMeters: EngineeringRuleParameter<number>;
      ringClosureToleranceMeters: EngineeringRuleParameter<number>;
    };
    boq: {
      hdpeAllowancePercent: EngineeringRuleParameter<number>;
      ductCouplerSpacingMeters: EngineeringRuleParameter<number>;
      minimumDuctCouplers: EngineeringRuleParameter<number>;
      ductEntriesPerChamber: EngineeringRuleParameter<number>;
      routeMarkerSpacingMeters: EngineeringRuleParameter<number>;
      routeMarkersPerCrossing: EngineeringRuleParameter<number>;
      minimumRouteMarkers: EngineeringRuleParameter<number>;
      sandBeddingDepthMeters: EngineeringRuleParameter<number>;
    };
  };
}

export interface FiberCoreRange {
  start: number;
  end: number;
}

export type FiberAllocationReviewStatus = "candidate" | "engineer_approved";
export type FiberAllocationRole = "ODF_TERMINATION" | "BRANCH_DROP" | "PASS_THROUGH";
export type FiberSpliceOperation = "ODF_TERMINATION" | "JOINT_STRAIGHT" | "BRANCH_DROP" | "REPAIR";

export interface FiberSiteAllocation {
  id: string;
  routeId: string;
  routeGeometryId: string;
  siteId: string;
  role: FiberAllocationRole;
  portLabel: string;
  fiberRanges: FiberCoreRange[];
  sourceEvidence: EngineeringRuleEvidenceRef[];
  note?: string;
}

export interface FiberSpliceEvent {
  id: string;
  routeId: string;
  routeGeometryId: string;
  locationId: string;
  locationType: "ODF_SITE" | "JOINT_BOX";
  operation: FiberSpliceOperation;
  fiberRanges: FiberCoreRange[];
  spliceCount: number;
  sleeveCount: number;
  pigtailCount: number;
  sourceEvidence: EngineeringRuleEvidenceRef[];
  note?: string;
}

export interface FiberAllocationPlan {
  version: number;
  ruleProfileId: string;
  ruleProfileVersion: number;
  fiberCount: number;
  allocations: FiberSiteAllocation[];
  spliceEvents: FiberSpliceEvent[];
  sourceEvidence: EngineeringRuleEvidenceRef[];
  status: FiberAllocationReviewStatus;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
}

export type RoadSurfaceType =
  | "asphalt"
  | "concrete"
  | "block_paving"
  | "gravel"
  | "earth"
  | "grass"
  | "other";

export interface RoadSurfaceSection {
  id: string;
  routeId: string;
  routeGeometryId: string;
  ruleProfileId: string;
  ruleProfileVersion: number;
  chainageStartMeters: number;
  chainageEndMeters: number;
  surfaceType: RoadSurfaceType;
  reinstatementWidthMm: number;
  specification: string;
  status: FiberAllocationReviewStatus;
  sourceEvidence: EngineeringRuleEvidenceRef[];
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
}

export interface EngineeringRuleProfileIssue {
  severity: "error" | "warning";
  parameterPath: string;
  message: string;
}

export interface EngineeringRuleProfileValidation {
  valid: boolean;
  issues: EngineeringRuleProfileIssue[];
}

export interface ProjectMeta {
  projectTitle: string;
  stage: DesignStage;
  region: string;
  headerRegionOverride?: string;
  fibreCode: string;
  clientName: string;
  partnerName: string;
  contractorName: string;
  drawnBy: string;
  checkedBy: string;
  approvedByClient: string;
  approvedByPartner: string;
  dateLabel: string;
  cableSpec: string;
  trenchDepthMm: number;
  trenchWidthMm: number;
  hdpeSpec: string;
  overviewImageUrl?: string;
  titleBlockStyle?: TitleBlockStyle;
  draftingStyle?: DraftingStyle;
  nodePrefix?: NodePrefix;
  distributionStyle?: DistributionStyle;
}

export interface RouteSegment {
  id: string;
  routeId: string;
  routeName: string;
  aEndSiteId: string;
  aEndLat: number;
  aEndLon: number;
  bEndSiteId: string;
  bEndLat: number;
  bEndLon: number;
  lengthMeters: number;
  cableLengthMeters?: number;
  cableType: string;
  routeGeometryId?: string;
  assetStatus?: AssetLifecycleStatus;
  disconnectedFromPrevious?: boolean;
  gapFromPreviousMeters?: number;
  rawCoverOverrides?: {
    aEndLatDisplay?: string;
    aEndLonDisplay?: string;
    bEndLatDisplay?: string;
    bEndLonDisplay?: string;
    lengthHeaderTypo?: string;
  };
}

export interface TowerSite {
  siteId: string;
  displayCode?: string;
  port: string;
  lat: number;
  lon: number;
  role: 'A-END' | 'INTERMEDIATE' | 'B-END';
  hasOdf: boolean;
  nearNodeId?: string;
  routeGeometryId?: string;
  assetStatus?: AssetLifecycleStatus;
  isAutoGenerated?: boolean;
  originalName?: string;
  folderPath?: string[];
  description?: string;
  originalCoordinates?: CoordinatePoint3D;
  extendedData?: Record<string, string>;
}

export interface HandholeNode {
  id: string; // e.g., HH01, MH04, EO-01, JE-01
  printedLabel?: string; // captures source drafting duplicate if QA issue exists
  intervalMeters: number;
  cumulativeMeters: number;
  lat: number;
  lon: number;
  isJointBox: boolean;
  jointCode?: string; // e.g., JO1
  jointSerial?: string; // e.g., 007
  roadName: string;
  sheetGroup: number; // 1-indexed strip map page number (corresponds to Sheet 5+)
  nodeType: 'HANDHOLE' | 'MANHOLE' | 'JOINT_BOX';
  verified: boolean;
  assetStatus?: AssetLifecycleStatus;
  isAutoGenerated?: boolean;
  routeGeometryId?: string;
  legChainageMeters?: number;
  originalName?: string;
  folderPath?: string[];
  description?: string;
  originalCoordinates?: CoordinatePoint3D;
  extendedData?: Record<string, string>;
  // Deterministic cable & slack engineering metadata
  slackMeters?: number;
  slackReason?: 'ODF_SITE' | 'JOINT_SPLICE' | 'MAINTENANCE_COIL' | 'NONE';
  cableIntervalMeters?: number;
  cableCumulativeMeters?: number;
  drumNumber?: number;
  // Audited field-verification lifecycle trail
  verificationHistory?: VerificationHistoryEntry[];
}

export interface VerificationHistoryEntry {
  timestamp: string;
  fromStatus: AssetLifecycleStatus;
  toStatus: AssetLifecycleStatus;
  note?: string;
}

export interface ThrustBoringCrossing {
  id: string;
  afterNodeId: string;
  boreLengthMeters: number;
  pvcSpec: string; // e.g., "Ø110mm PVC 12m"
  hdpeSpec?: string; // e.g., "3X Ø40mm HDPE pipe"
  roadCrossingLabel?: string;
  crossingKind?: CrossingKind;
  method?: 'thrust-bore' | 'open-cut';
  sleeve?: string;
  lat?: number;
  lon?: number;
  source?: LandmarkSource;
  assetStatus?: AssetLifecycleStatus;
  routeGeometryId?: string;
  folderPath?: string[];
  description?: string;
  originalCoordinates?: CoordinatePoint3D;
  extendedData?: Record<string, string>;
}

export type LandmarkCategory =
  | 'junction'
  | 'market'
  | 'school'
  | 'church'
  | 'station'
  | 'government'
  | 'hotel'
  | 'bank'
  | 'bus_stop'
  | 'farm'
  | 'commercial'
  | 'building';

export interface RouteLandmark {
  id: string;
  name: string;
  category: LandmarkCategory;
  nearNodeId: string;
  side: 'left' | 'right';
  offsetRatio?: number; // 0..1 along sheet
  lat?: number;
  lon?: number;
  chainage?: number; // projected meters along route
  offsetMeters?: number; // perpendicular meters from route
  source?: LandmarkSource; // 'pinned' | 'suggested' | 'user-edit'
  score?: number;
  confirmed?: boolean; // true for pinned/user-edit, false for suggested until user confirms
  placeId?: string;
  assetStatus?: AssetLifecycleStatus;
  routeGeometryId?: string;
  folderPath?: string[];
  description?: string;
  originalCoordinates?: CoordinatePoint3D;
  extendedData?: Record<string, string>;
}

export interface TracedRoad {
  id: string;
  name: string;
  points: Array<[number, number]>; // [lat, lon]
  source: 'pinned' | 'user-edit';
  folderPath?: string[];
  description?: string;
  originalCoordinates?: CoordinatePoint3D[];
}

export type AssetSymbolKind =
  | 'handhole'
  | 'joint-box'
  | 'tower'
  | 'market'
  | 'church'
  | 'station'
  | 'school'
  | 'culvert'
  | 'thrustbore';

export interface SceneObject {
  id: string;
  type:
    | 'route'
    | 'road'
    | 'handhole'
    | 'joint-box'
    | 'site'
    | 'landmark'
    | 'crossing'
    | 'matchline'
    | 'symbol';
  x: number;
  y: number;
  rotation: number;
  label: string;
  chainage: number;
  side?: 'left' | 'right';
  offset?: number;
  source: LandmarkSource;
  category?: LandmarkCategory;
  symbolKind?: AssetSymbolKind;
  confirmed?: boolean;
  anchorX?: number;
  anchorY?: number;
  meta?: Record<string, string | number | boolean | undefined>;
}

export interface CustomRoadLine {
  id: string;
  label: string;
  points: Array<{ x: number; y: number }>;
  source: 'user-edit';
}

export interface SheetEditState {
  overrides: Record<string, Partial<SceneObject>>;
  addedObjects: SceneObject[];
  deletedIds: string[];
  addedRoads: CustomRoadLine[];
}

export interface ClippedTracedRoad {
  id: string;
  name: string;
  points: Array<{ x: number; y: number }>;
  labelPos: { x: number; y: number };
  labelAngle: number;
  source: 'pinned' | 'user-edit';
}

export interface SheetSceneGraph {
  sheetGroup: number;
  utmZone: number;
  rotationDeg: number;
  northRotationDeg: number;
  corridorPoints: Array<{ x: number; y: number }>;
  simplifiedVertexCount: number;
  tracedRoads: ClippedTracedRoad[];
  objects: SceneObject[];
  entryPt: { x: number; y: number };
  exitPt: { x: number; y: number };
  entryAngleDeg: number;
  exitAngleDeg: number;
  matchIn?: string;
  matchOut?: string;
  sheetLengthMeters: number;
  sheetStartChainage: number;
  sheetEndChainage: number;
  landmarkGapWarning: boolean;
}

export type DrawingOperationKind =
  | "draw-sheet-frame"
  | "draw-road"
  | "draw-route"
  | "draw-leader"
  | "draw-symbol"
  | "draw-label"
  | "draw-annotation";

export interface DrawingLayer {
  id: string;
  name: string;
  description: string;
  order: number;
  color: string;
  operationIds: string[];
}

export interface DrawingOperation {
  id: string;
  index: number;
  layerId: string;
  kind: DrawingOperationKind;
  targetObjectId?: string;
  targetObjectType?: SceneObject["type"];
  points?: Array<{ x: number; y: number }>;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  radius?: number;
  text?: string;
  symbolKind?: AssetSymbolKind;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  fontSize?: number;
  rotation?: number;
  durationMs: number;
}

export type DrawingGestureKind =
  | "move-object"
  | "place-symbol"
  | "add-landmark"
  | "edit-label"
  | "delete-object"
  | "draw-road"
  | "request-correction";

export interface DrawingGestureEvent {
  id: string;
  sequence: number;
  sheetGroup: number;
  kind: DrawingGestureKind;
  objectId?: string;
  objectType?: SceneObject["type"];
  symbolKind?: AssetSymbolKind;
  fromX?: number;
  fromY?: number;
  toX?: number;
  toY?: number;
  label?: string;
  points?: Array<{ x: number; y: number }>;
  createdAt: string;
}

export interface DrawingProcessTrace {
  id: string;
  sheetGroup: number;
  sheetNumber: number;
  sheetTitle: string;
  viewBox: { width: number; height: number };
  compilerVersion: string;
  sourcePackageUpdatedAt: string;
  origin: "compiler_reconstruction" | "engineer_recorded";
  approvalStatus: "candidate" | "engineer_approved";
  layers: DrawingLayer[];
  operations: DrawingOperation[];
  sourceArtifactIds: string[];
  sourceVisualAssetIds: string[];
  createdAt: string;
  approvedBy?: string;
  approvedAt?: string;
  approvalNote?: string;
}

export interface ValidationCheck {
  id: string;
  rule: string;
  status: 'pass' | 'fail' | 'warn';
  message: string;
  sheetRef?: string;
  sheetNumber?: number;
}

export interface ValidationReport {
  passed: boolean;
  failCount: number;
  warnCount: number;
  passCount: number;
  kmzLengthMeters: number;
  routeLengthMeters: number;
  lengthDriftPercent: number;
  sheetsMissingLandmarks: number[];
  checks: ValidationCheck[];
}

export interface QaIssue {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  sheetRef: string;
  category: 'Coordinates' | 'Chainage' | 'Numbering' | 'Title Block' | 'Typography';
  title: string;
  description: string;
  suggestedFix: string;
  resolved: boolean;
  autoFixKey?: string;
}

export type GlobeNoteCategory =
  | 'obstacle'
  | 'crossing'
  | 'soil_rock'
  | 'row_permit'
  | 'tower_access'
  | 'design_note';

export interface GlobeFieldNote {
  id: string;
  title: string;
  body: string;
  category: GlobeNoteCategory;
  lat: number;
  lon: number;
  nearNodeId?: string;
  relatedAssetId?: string;
  source?: 'user-edit' | 'ai-suggested' | 'field-survey';
  createdAt: string;
  updatedAt: string;
}

export interface AiDesignReasoningEntry {
  id: string;
  timestamp: string;
  action: 'generate' | 'refine' | 'sheet-change' | 'audit' | 'kmz-import';
  modelUsed: string;
  prompt?: string;
  sheetRef?: string;
  summary: string;
  modelUnderstanding: string;
  designDecisions: string[];
  inputsConsidered?: string[];
}

export interface EngineeringPackage {
  id: string;
  meta: ProjectMeta;
  routes: RouteSegment[];
  sites: TowerSite[];
  nodes: HandholeNode[];
  crossings: ThrustBoringCrossing[];
  landmarks: RouteLandmark[];
  tracedRoads?: TracedRoad[];
  globeNotes?: GlobeFieldNote[];
  polyline: Array<[number, number]>; // Primary continuous route [lat, lon] for backwards compatibility
  routeGeometries?: RouteGeometry[]; // Authoritative independent route geometries (never concatenated across disconnected legs)
  kmzOriginalLengthMeters?: number;
  parseDiagnostics?: CoordinateValidationIssue[];
  coordinateSystem?: CoordinateSystemReport;
  sceneEdits?: Record<number, SheetEditState>;
  excludedSheetKeys?: string[];
  qaIssues: QaIssue[];
  cableConfig?: CableCalculatorConfig; // Legacy editable candidate; never sufficient to authorize engineering calculations.
  engineeringRuleProfile?: EngineeringRuleProfile;
  engineeringRuleProfileHistory?: EngineeringRuleProfile[];
  manualJointPlacementDecision?: ManualJointPlacementDecision;
  fiberAllocationPlan?: FiberAllocationPlan;
  roadSurfaceSections?: RoadSurfaceSection[];
  drawingProcessTraces?: DrawingProcessTrace[];
  drawingGestureEvents?: DrawingGestureEvent[];
  boqCurrency?: string;
  boqOverrides?: Record<
    string,
    Partial<Pick<BoqLineItem, 'quantity' | 'unitRate' | 'specification' | 'notes' | 'description' | 'unit'>>
  >;
  customBoqItems?: BoqLineItem[];
  revisionLabel?: string;
  aiSummary?: string;
  aiReasoningHistory?: AiDesignReasoningEntry[];
  sourceFileName?: string;
  updatedAt: string;
}

export interface ParsedKmzCrossing {
  name: string;
  description: string;
  lat: number;
  lon: number;
  alt?: number;
  folderName?: string;
  folderPath: string[];
  lengthMeters: number;
  method: 'thrust-bore' | 'open-cut';
  sleeve: string;
  extendedData?: Record<string, string>;
}

export interface ParsedKmzData {
  fileName: string;
  documentName: string;
  polylines: Array<{
    id: string;
    name: string;
    folderName?: string;
    folderPath: string[];
    description?: string;
    points: Array<[number, number]>;
    originalCoordinates: CoordinatePoint3D[];
    lengthMeters: number;
    connectedToPrevious: boolean;
    gapFromPreviousMeters: number;
    source: 'kmz' | 'synthesized';
    extendedData?: Record<string, string>;
  }>;
  roads: TracedRoad[];
  crossings: ParsedKmzCrossing[];
  placemarks: Array<{
    name: string;
    description: string;
    folderName?: string;
    folderPath: string[];
    lat: number;
    lon: number;
    alt?: number;
    inferredType: 'site' | 'manhole' | 'landmark' | 'crossing';
    assetStatus: AssetLifecycleStatus;
    extendedData?: Record<string, string>;
  }>;
  folderSummary: {
    sites: number;
    manholes: number;
    routes: number;
    roads: number;
    landmarks: number;
    crossings: number;
  };
  disconnectedRouteCount: number;
  parseDiagnostics: CoordinateValidationIssue[];
  coordinateSystem: CoordinateSystemReport;
  totalLengthMeters: number;
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
}

export interface SheetDescriptor {
  sheetNumber: number;
  totalSheets: number;
  kind: 'cover' | 'legend' | 'hld-map' | 'distribution' | 'strip-map' | 'sld';
  title: string;
  subtitle: string;
  stripGroupIndex?: number;
  matchIn?: string;
  matchOut?: string;
}

export interface ReferenceBlueprintRecord {
  id: string;
  name: string;
  fibreCode: string;
  region: string;
  stage: DesignStage;
  sheetCount: number;
  totalRouteMeters: number;
  nodeCount: number;
  nodePrefix: NodePrefix;
  titleBlockStyle: TitleBlockStyle;
  draftingStyle: DraftingStyle;
  distributionStyle: DistributionStyle;
  pdfAssetUrl: string;
  keyPatterns: string[];
  qaSignature: string;
  loadablePackage?: EngineeringPackage;
}

// --- Milestone 2: Deterministic Cable, Drum, Slack, Topology, Optical Loss & BoQ Types ---

export type SpacingPresetId = '480_FOR_500' | '450_FOR_500' | '950_FOR_1000' | 'CUSTOM';

export interface ManualJointPlacementDecision {
  nodeIds: string[];
  status: "candidate" | "engineer_approved";
  proposedBy?: string;
  proposedAt?: string;
  approvedBy?: string;
  approvedAt?: string;
  note?: string;
}

export interface CableCalculatorConfig {
  presetId: SpacingPresetId;
  nominalSpanMeters: number; // Flexible project nominal span (e.g., 500, 1000, or custom)
  effectiveTrenchSpacingMeters: number; // Flexible manhole/handhole spacing (e.g., 450, 480, 950, or custom)
  drumLengthMeters: number; // Flexible cable drum length (any positive number)
  chamberSlackMeters: number; // Flexible slack coil left inside standard handhole/manhole
  slackEveryNChambers: number; // Apply slack every N chambers (1, 2, 3...)
  jointSpliceSlackMeters: number; // Flexible total splice loop at a Joint Box
  odfSiteSlackMeters: number; // Flexible riser + rack coil at ODF/tower sites
  trenchSagPercent: number; // Flexible routing undulations/depth drops (%)
  drumSafetyReserveMeters: number; // Flexible safety reserve before cutting drum
  jointPlacementMode?: 'auto' | 'manual'; // Auto at drum limit OR custom engineer-pinned joint chambers
}

export interface NodeCableAllocation {
  nodeId: string;
  routeGeometryId?: string;
  trenchIntervalMeters: number;
  trenchCumulativeMeters: number;
  trenchWithSagMeters: number;
  slackMeters: number;
  slackReason: 'ODF_SITE' | 'JOINT_SPLICE' | 'MAINTENANCE_COIL' | 'NONE';
  cableIntervalMeters: number;
  cableCumulativeMeters: number;
  drumNumber: number;
  drumCumulativeMeters: number;
  drumRemainingMeters: number;
  isJointBox: boolean;
  predictedJointBox: boolean;
  jointCode?: string;
  jointSerial?: string;
  isNearOdfSite: boolean;
}

export interface DrumSection {
  drumNumber: number;
  routeGeometryId?: string;
  startLabel: string;
  endLabel: string;
  startNodeId?: string;
  endNodeId?: string;
  jointCodeAtEnd?: string;
  trenchLengthMeters: number;
  slackMeters: number;
  cableUsedMeters: number;
  drumCapacityMeters: number;
  spareTailMeters: number;
  utilizationPercent: number;
  exceedsDrumCapacity: boolean;
}

export interface EngineeringCalculationProvenance {
  ruleProfileId: string;
  ruleProfileVersion: number;
  algorithmId: string;
  algorithmVersion: string;
  inputPackageId: string;
  inputRevisionLabel?: string;
  acceptedRuleProfile: true;
}

export interface CableDrumPlan {
  config: CableCalculatorConfig;
  provenance: EngineeringCalculationProvenance;
  totalTrenchMeters: number;
  totalSagAllowanceMeters: number;
  totalChamberSlackMeters: number;
  totalJointSlackMeters: number;
  totalOdfSlackMeters: number;
  totalCableMeters: number;
  slackOverheadPercent: number;
  drumsRequired: number;
  predictedJointCount: number;
  drums: DrumSection[];
  nodeAllocations: NodeCableAllocation[];
  routeCableLengths: Record<string, number>;
  warnings: string[];
}

export interface TopologyJunction {
  id: string;
  kind: 'RING_CLOSURE' | 'T_BRANCH' | 'END_TO_END' | 'DISCONNECTED';
  fromRouteId: string;
  fromRouteName: string;
  toRouteId: string;
  toRouteName: string;
  lat: number;
  lon: number;
  gapMeters: number;
  nearestNodeId?: string;
}

export interface SpliceScheduleEntry {
  routeId: string;
  locationId: string;
  locationType: 'ODF_SITE' | 'JOINT_BOX';
  label: string;
  tubeNumber: number;
  tubeColor: string;
  fiberStart: number;
  fiberEnd: number;
  fiberColorRange: string;
  fiberRanges: FiberCoreRange[];
  action: 'TERMINATE_ODF' | 'STRAIGHT_SPLICE' | 'BRANCH_DROP';
  spliceCount: number;
  sleeveCount?: number;
  pigtailCount?: number;
}

export interface OpticalLinkBudget {
  routeId: string;
  routeName: string;
  aEndSiteId: string;
  bEndSiteId: string;
  fiberCount: number;
  trenchMeters: number;
  cableMeters: number;
  jointCount: number;
  spliceCount: number;
  connectorPairs: number;
  loss1310Db: number;
  loss1550Db: number;
  fiberLoss1310Db: number;
  fiberLoss1550Db: number;
  spliceLossDb: number;
  connectorLossDb: number;
  safetyMarginDb: number;
  status: 'PASS' | 'REVIEW';
}

export interface NetworkTopologyReport {
  topologyType: 'LINEAR' | 'BRANCHED_TREE' | 'RING' | 'MULTI_SEGMENT';
  provenance: EngineeringCalculationProvenance;
  fiberCount: number;
  tubeCount: number;
  junctions: TopologyJunction[];
  siteFiberAllocations: FiberSiteAllocation[];
  spliceSchedule: SpliceScheduleEntry[];
  linkBudgets: OpticalLinkBudget[];
}

export type BoqCategory =
  | 'PRELIMINARIES'
  | 'CIVIL'
  | 'DUCTS'
  | 'CHAMBERS'
  | 'CROSSINGS'
  | 'CABLE'
  | 'SPLICING'
  | 'TERMINATION'
  | 'TESTING'
  | 'CUSTOM';

export interface BoqLineItem {
  itemCode: string;
  category: BoqCategory;
  description: string;
  specification: string;
  unit: string;
  quantity: number;
  notes: string;
  unitRate?: number;
  totalCost?: number;
  isCustom?: boolean;
  isModified?: boolean;
  sourceArtifactRefs?: string[];
}

export interface BoqCategorySummary {
  category: BoqCategory;
  label: string;
  itemCount: number;
  subtotalCost: number;
}

export interface BoqReport {
  provenance: EngineeringCalculationProvenance;
  projectTitle: string;
  stage: DesignStage;
  generatedAt: string;
  totalTrenchMeters: number;
  totalCableMeters: number;
  drumsRequired: number;
  currency: string;
  estimatedTotalCost: number;
  categorySummary: BoqCategorySummary[];
  items: BoqLineItem[];
}

// --- Milestone 3: Field Survey -> As-Built Diff Types ---

export type SurveyDiffStatus = 'MATCHED' | 'SHIFTED' | 'ADDED_IN_SURVEY' | 'MISSING_IN_SURVEY';

export interface SurveyDiffItem {
  id: string;
  status: SurveyDiffStatus;
  designNodeId?: string;
  surveyName?: string;
  designLat?: number;
  designLon?: number;
  surveyLat?: number;
  surveyLon?: number;
  shiftMeters?: number;
  chainageDeltaMeters?: number;
  note: string;
}

export interface SurveyDiffReport {
  surveyFileName: string;
  comparedAt: string;
  designLengthMeters: number;
  surveyLengthMeters: number;
  lengthDeltaMeters: number;
  matchedCount: number;
  shiftedCount: number;
  addedCount: number;
  missingCount: number;
  maxShiftMeters: number;
  items: SurveyDiffItem[];
}

// --- Milestone 5: Local Project Workspace Record ---

export interface SavedProjectRecord {
  id: string;
  projectTitle: string;
  clientName: string;
  region: string;
  stage: DesignStage;
  revisionLabel: string;
  nodeCount: number;
  routeMeters: number;
  updatedAt: string;
  pkg: EngineeringPackage;
}

