export type DesignStage = 'HLD' | 'LLD' | 'AS-BUILT';

export type TitleBlockStyle = 'MTN_BAYOBAB' | 'BAYOBAB_ICHIEM';
export type DraftingStyle = 'VECTOR_URBAN' | 'HIGHWAY_LONGHAUL';
export type NodePrefix = 'HH' | 'MH' | 'EO-' | 'JE-';
export type DistributionStyle = 'INLINE' | 'STACKED_WITH_LENGTHS';
export type CrossingKind = 'THRUSTBORING' | 'CULVERT' | 'DRAINAGE' | 'ROAD_CROSSING';
export type LandmarkSource = 'pinned' | 'suggested' | 'user-edit';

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
}

export interface TracedRoad {
  id: string;
  name: string;
  points: Array<[number, number]>; // [lat, lon]
  source: 'pinned' | 'user-edit';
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

export interface EngineeringPackage {
  id: string;
  meta: ProjectMeta;
  routes: RouteSegment[];
  sites: TowerSite[];
  nodes: HandholeNode[];
  crossings: ThrustBoringCrossing[];
  landmarks: RouteLandmark[];
  tracedRoads?: TracedRoad[];
  polyline: Array<[number, number]>; // [lat, lon]
  kmzOriginalLengthMeters?: number;
  sceneEdits?: Record<number, SheetEditState>;
  qaIssues: QaIssue[];
  aiSummary?: string;
  sourceFileName?: string;
  updatedAt: string;
}

export interface ParsedKmzCrossing {
  name: string;
  description: string;
  lat: number;
  lon: number;
  lengthMeters: number;
  method: 'thrust-bore' | 'open-cut';
  sleeve: string;
}

export interface ParsedKmzData {
  fileName: string;
  documentName: string;
  polylines: Array<{
    name: string;
    folderName?: string;
    points: Array<[number, number]>;
    lengthMeters: number;
  }>;
  roads: TracedRoad[];
  crossings: ParsedKmzCrossing[];
  placemarks: Array<{
    name: string;
    description: string;
    folderName?: string;
    lat: number;
    lon: number;
    inferredType: 'site' | 'manhole' | 'landmark' | 'crossing';
  }>;
  folderSummary: {
    sites: number;
    manholes: number;
    routes: number;
    roads: number;
    landmarks: number;
    crossings: number;
  };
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
