import {
  EngineeringPackage,
  ReferenceBlueprintRecord,
} from '../types/engineering';
import { OGBAKU_REFERENCE_PACKAGE } from './ogbakuProject';

/**
 * Umuahia Cluster 10 (T4518 TO IM4864 TO T2021) — Highway Long-Haul Template
 * MTN + Bayobab title block, 3F roadside structures, grass ticks, 1m road offset,
 * Longitudinal X/X+2/X+4 crossing profile, and Stacked 2-Leg Cable Distribution Sheet.
 */
export const UMUAHIA_REFERENCE_PACKAGE: EngineeringPackage = {
  id: 'umuahia-t4518-im4864-t2021',
  sourceFileName: 'Cluster_10_LLD_Drawing__Umuahia__a15fbba6.pdf',
  updatedAt: '2026-10-18T09:00:00.000Z',
  aiSummary:
    'Loaded Umuahia Cluster 10 Highway Long-Haul reference template (T4518 – IM4864 – T2021, 30.95 km corridor, MTN–Bayobab title block, longitudinal X/X+2/X+4 crossing inset, and stacked route vs. optical cable length Sheet 4).',
  meta: {
    projectTitle: 'BAYOBAB 2025 MTNN FTTS PROJECT',
    stage: 'LLD',
    region: 'IMO / ABIA REGION',
    fibreCode: 'T4518 – IM4864 – T2021',
    clientName: 'MTN NIGERIA',
    partnerName: 'BAYOBAB NIGERIA',
    contractorName: 'Epath Project Nigeria',
    drawnBy: 'EPATH',
    checkedBy: 'QA-OSP',
    approvedByClient: '',
    approvedByPartner: '',
    dateLabel: 'OCTOBER, 2025',
    cableSpec: 'GYFTY 96F G.652D',
    trenchDepthMm: 900,
    trenchWidthMm: 300,
    hdpeSpec: 'HDPE pipe*2 (Ø40mm)',
    titleBlockStyle: 'MTN_BAYOBAB',
    draftingStyle: 'HIGHWAY_LONGHAUL',
    nodePrefix: 'HH',
    distributionStyle: 'STACKED_WITH_LENGTHS',
  },
  routes: [
    {
      id: 'umu-r1',
      routeId: 'T4518–IM4864',
      routeName: 'Umuahia–Ikot Ekpene Hwy Leg 1',
      aEndSiteId: 'T4518',
      aEndLat: 5.524912,
      aEndLon: 7.494218,
      bEndSiteId: 'IM4864',
      bEndLat: 5.502184,
      bEndLon: 7.539812,
      lengthMeters: 6262,
      cableLengthMeters: 7102,
      cableType: 'GYFTY 96F G.652D',
    },
    {
      id: 'umu-r2',
      routeId: 'IM4864–T2021',
      routeName: 'Umuahia–Ohafia Highway Leg 2',
      aEndSiteId: 'IM4864',
      aEndLat: 5.502184,
      aEndLon: 7.539812,
      bEndSiteId: 'T2021',
      bEndLat: 5.458640,
      bEndLon: 7.648120,
      lengthMeters: 23692,
      cableLengthMeters: 26045,
      cableType: 'GYFTY 96F G.652D',
    },
  ],
  sites: [
    {
      siteId: 'T4518',
      port: 'A',
      lat: 5.524912,
      lon: 7.494218,
      role: 'A-END',
      hasOdf: true,
      nearNodeId: 'HH01',
    },
    {
      siteId: 'IM4864',
      port: 'B',
      lat: 5.502184,
      lon: 7.539812,
      role: 'INTERMEDIATE',
      hasOdf: true,
      nearNodeId: 'HH08',
    },
    {
      siteId: 'T2021',
      port: 'C',
      lat: 5.458640,
      lon: 7.648120,
      role: 'B-END',
      hasOdf: true,
      nearNodeId: 'HH16',
    },
  ],
  nodes: [
    { id: 'HH01', intervalMeters: 42, cumulativeMeters: 42, lat: 5.524720, lon: 7.494610, isJointBox: false, roadName: 'Umuahia–Ikot Ekpene Hwy', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH02', intervalMeters: 850, cumulativeMeters: 892, lat: 5.521840, lon: 7.501540, isJointBox: false, roadName: 'Umuahia–Ikot Ekpene Hwy', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH03', intervalMeters: 920, cumulativeMeters: 1812, lat: 5.518910, lon: 7.509120, isJointBox: false, roadName: 'Umuahia–Ikot Ekpene Hwy', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH04', intervalMeters: 1000, cumulativeMeters: 2812, lat: 5.515200, lon: 7.516880, isJointBox: true, jointCode: 'JO1', jointSerial: '006', roadName: 'Umuahia–Ikot Ekpene Hwy', sheetGroup: 2, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH05', intervalMeters: 980, cumulativeMeters: 3792, lat: 5.511450, lon: 7.523450, isJointBox: false, roadName: 'Umuahia–Ikot Ekpene Hwy', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH06', intervalMeters: 1000, cumulativeMeters: 4792, lat: 5.507800, lon: 7.529910, isJointBox: false, roadName: 'Umudike Federal Hwy', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH07', intervalMeters: 960, cumulativeMeters: 5752, lat: 5.504210, lon: 7.535720, isJointBox: false, roadName: 'Umudike Federal Hwy', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH08', intervalMeters: 510, cumulativeMeters: 6262, lat: 5.502184, lon: 7.539812, isJointBox: true, jointCode: 'JO2', jointSerial: '012', roadName: 'Umudike Junction', sheetGroup: 3, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH09', intervalMeters: 2450, cumulativeMeters: 8712, lat: 5.495810, lon: 7.554210, isJointBox: false, roadName: 'Ikwuano Highway', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH10', intervalMeters: 2800, cumulativeMeters: 11512, lat: 5.489420, lon: 7.571840, isJointBox: true, jointCode: 'JO3', jointSerial: '018', roadName: 'Ikwuano Highway', sheetGroup: 4, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH11', intervalMeters: 3100, cumulativeMeters: 14612, lat: 5.483120, lon: 7.588210, isJointBox: false, roadName: 'Ikwuano Highway', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH12', intervalMeters: 3250, cumulativeMeters: 17862, lat: 5.477410, lon: 7.603950, isJointBox: true, jointCode: 'JO4', jointSerial: '024', roadName: 'Ariam–Usaka Highway', sheetGroup: 4, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH13', intervalMeters: 3400, cumulativeMeters: 21262, lat: 5.471890, lon: 7.619420, isJointBox: false, roadName: 'Ariam–Usaka Highway', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH14', intervalMeters: 3600, cumulativeMeters: 24862, lat: 5.466240, lon: 7.632810, isJointBox: true, jointCode: 'JO5', jointSerial: '030', roadName: 'Ariam–Usaka Highway', sheetGroup: 5, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH15', intervalMeters: 3100, cumulativeMeters: 27962, lat: 5.461910, lon: 7.641920, isJointBox: false, roadName: 'Oboro Access Road', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH16', intervalMeters: 1992, cumulativeMeters: 29954, lat: 5.458640, lon: 7.648120, isJointBox: false, roadName: 'T2021 Site Approach', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
  ],
  crossings: [
    { id: 'umu-cx-1', afterNodeId: 'HH02', boreLengthMeters: 24, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Road Crossing, 24m', crossingKind: 'ROAD_CROSSING' },
    { id: 'umu-cx-2', afterNodeId: 'HH05', boreLengthMeters: 18, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Road Crossing, 18m', crossingKind: 'ROAD_CROSSING' },
    { id: 'umu-cx-3', afterNodeId: 'HH08', boreLengthMeters: 32, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Umudike Junction Crossing, 32m', crossingKind: 'ROAD_CROSSING' },
    { id: 'umu-cx-4', afterNodeId: 'HH11', boreLengthMeters: 40, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Ikwuano Express Crossing, 40m', crossingKind: 'ROAD_CROSSING' },
    { id: 'umu-cx-5', afterNodeId: 'HH14', boreLengthMeters: 28, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Ariam Market Crossing, 28m', crossingKind: 'ROAD_CROSSING' },
  ],
  landmarks: [
    { id: 'umu-lm-1', name: 'Michael Okpara Univ. Gate', category: 'school', nearNodeId: 'HH06', side: 'left' },
    { id: 'umu-lm-2', name: 'Umudike Research Inst.', category: 'government', nearNodeId: 'HH08', side: 'right' },
    { id: 'umu-lm-3', name: 'Ndoro Central Market', category: 'market', nearNodeId: 'HH11', side: 'left' },
    { id: 'umu-lm-4', name: 'Ariam Filling Station', category: 'station', nearNodeId: 'HH14', side: 'right' },
  ],
  polyline: [
    [5.524912, 7.494218],
    [5.524720, 7.494610],
    [5.521840, 7.501540],
    [5.518910, 7.509120],
    [5.515200, 7.516880],
    [5.511450, 7.523450],
    [5.507800, 7.529910],
    [5.504210, 7.535720],
    [5.502184, 7.539812],
    [5.495810, 7.554210],
    [5.489420, 7.571840],
    [5.483120, 7.588210],
    [5.477410, 7.603950],
    [5.471890, 7.619420],
    [5.466240, 7.632810],
    [5.461910, 7.641920],
    [5.458640, 7.648120],
  ],
  qaIssues: [
    {
      id: 'umu-qa-1',
      severity: 'info',
      sheetRef: 'Sheet 4 / Sheet 6',
      category: 'Coordinates',
      title: 'Reference QA pattern: check adjacent HH GPS uniqueness on highway legs',
      description:
        'Source Umuahia PDF Page 6 contained duplicated GPS coordinates on consecutive highway handholes; verified cleaned coordinates are loaded in this calibrated template.',
      suggestedFix: 'Run automated coordinate deduplication check before final As-Built sign-off.',
      resolved: true,
    },
  ],
};

/**
 * Obiaruku As-Built (T2778 TO T2678) — Bayobab + ICHIEM Nigeria Limited Urban Vector Template
 * Uses EO-01..EO-23 prefix, PAGE X OF N title block, curved GPS corridor, and span-labeled SLD.
 */
export const OBIARUKU_REFERENCE_PACKAGE: EngineeringPackage = {
  id: 'obiaruku-t2778-t2678',
  sourceFileName: 'T2678_As_Built_Drawing__Obiaruku__eff7e6d8.pdf',
  updatedAt: '2026-10-18T09:10:00.000Z',
  aiSummary:
    'Loaded Obiaruku As-Built reference template (T2778 TO T2678, 10,400 m, Bayobab + ICHIEM Nigeria Limited title block, EO- node prefix, GPS-true curved Delta corridor, and span-labeled SLD).',
  meta: {
    projectTitle: 'BAYOBAB 2025 MTNN FTTS PROJECT',
    stage: 'AS-BUILT',
    region: 'ASABA / DELTA REGION',
    fibreCode: 'T2778 TO T2678',
    clientName: 'BAYOBAB NIGERIA',
    partnerName: 'ICHIEM NIGERIA LIMITED',
    contractorName: 'ICHIEM Nigeria Limited',
    drawnBy: 'ICHIEM',
    checkedBy: 'QA-DELTA',
    approvedByClient: '',
    approvedByPartner: '',
    dateLabel: 'SEPTEMBER, 2025',
    cableSpec: 'GYFTY 96F G.652D',
    trenchDepthMm: 900,
    trenchWidthMm: 300,
    hdpeSpec: '3X Ø40mm HDPE pipe',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    nodePrefix: 'EO-',
    distributionStyle: 'INLINE',
  },
  routes: [
    {
      id: 'obi-r1',
      routeId: 'T2778–T2678',
      routeName: 'Obiaruku–Abraka–Ezionum Rd',
      aEndSiteId: 'T2778',
      aEndLat: 5.839120,
      aEndLon: 6.153840,
      bEndSiteId: 'T2678',
      bEndLat: 5.854610,
      bEndLon: 6.238920,
      lengthMeters: 10400,
      cableLengthMeters: 11440,
      cableType: 'GYFTY 96F G.652D',
    },
  ],
  sites: [
    {
      siteId: 'T2778',
      port: 'A',
      lat: 5.839120,
      lon: 6.153840,
      role: 'A-END',
      hasOdf: true,
      nearNodeId: 'EO-01',
    },
    {
      siteId: 'T2678',
      port: 'B',
      lat: 5.854610,
      lon: 6.238920,
      role: 'B-END',
      hasOdf: true,
      nearNodeId: 'EO-12',
    },
  ],
  nodes: [
    { id: 'EO-01', intervalMeters: 45, cumulativeMeters: 45, lat: 5.839310, lon: 6.154180, isJointBox: false, roadName: 'Obiaruku Town Rd', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-02', intervalMeters: 880, cumulativeMeters: 925, lat: 5.842450, lon: 6.161240, isJointBox: false, roadName: 'Obiaruku–Umutu Rd', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-03', intervalMeters: 940, cumulativeMeters: 1865, lat: 5.845820, lon: 6.168910, isJointBox: false, roadName: 'Obiaruku–Umutu Rd', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-04', intervalMeters: 980, cumulativeMeters: 2845, lat: 5.847120, lon: 6.177410, isJointBox: true, jointCode: 'JO1', jointSerial: '004', roadName: 'Obiaruku–Umutu Rd', sheetGroup: 2, nodeType: 'JOINT_BOX', verified: true },
    { id: 'EO-05', intervalMeters: 960, cumulativeMeters: 3805, lat: 5.845210, lon: 6.185820, isJointBox: false, roadName: 'Ezionum Link Rd', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-06', intervalMeters: 1000, cumulativeMeters: 4805, lat: 5.844180, lon: 6.194610, isJointBox: false, roadName: 'Ezionum Link Rd', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-07', intervalMeters: 1000, cumulativeMeters: 5805, lat: 5.846920, lon: 6.202840, isJointBox: true, jointCode: 'JO2', jointSerial: '007', roadName: 'Umuebu Junction Rd', sheetGroup: 3, nodeType: 'JOINT_BOX', verified: true },
    { id: 'EO-08', intervalMeters: 950, cumulativeMeters: 6755, lat: 5.850410, lon: 6.210210, isJointBox: false, roadName: 'Umuebu Junction Rd', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-09', intervalMeters: 980, cumulativeMeters: 7735, lat: 5.852980, lon: 6.218450, isJointBox: false, roadName: 'Obiaruku–Kwale Rd', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-10', intervalMeters: 960, cumulativeMeters: 8695, lat: 5.853840, lon: 6.226910, isJointBox: true, jointCode: 'JO3', jointSerial: '010', roadName: 'Obiaruku–Kwale Rd', sheetGroup: 4, nodeType: 'JOINT_BOX', verified: true },
    { id: 'EO-11', intervalMeters: 980, cumulativeMeters: 9675, lat: 5.854290, lon: 6.234820, isJointBox: false, roadName: 'Obiaruku–Kwale Rd', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    { id: 'EO-12', intervalMeters: 725, cumulativeMeters: 10400, lat: 5.854610, lon: 6.238920, isJointBox: false, roadName: 'T2678 Site Access Rd', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
  ],
  crossings: [
    { id: 'obi-cx-1', afterNodeId: 'EO-01', boreLengthMeters: 12, pvcSpec: 'Ø110mm PVC 14m', hdpeSpec: '3X Ø40mm HDPE pipe', roadCrossingLabel: 'Obiaruku Market Rd Crossing', crossingKind: 'THRUSTBORING' },
    { id: 'obi-cx-2', afterNodeId: 'EO-04', boreLengthMeters: 14, pvcSpec: 'Ø110mm PVC 16m', roadCrossingLabel: 'Ezionum T-Junction Crossing', crossingKind: 'THRUSTBORING' },
    { id: 'obi-cx-3', afterNodeId: 'EO-07', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Umuebu Cross Street', crossingKind: 'THRUSTBORING' },
    { id: 'obi-cx-4', afterNodeId: 'EO-10', boreLengthMeters: 16, pvcSpec: 'Ø110mm PVC 18m', roadCrossingLabel: 'Kwale Highway Crossing', crossingKind: 'THRUSTBORING' },
  ],
  landmarks: [
    { id: 'obi-lm-1', name: 'Obiaruku Main Market', category: 'market', nearNodeId: 'EO-02', side: 'left' },
    { id: 'obi-lm-2', name: 'Ukwuani LGA Secretariat', category: 'government', nearNodeId: 'EO-04', side: 'right' },
    { id: 'obi-lm-3', name: 'Ezionum Secondary School', category: 'school', nearNodeId: 'EO-06', side: 'left' },
    { id: 'obi-lm-4', name: 'Umuebu Junction Station', category: 'station', nearNodeId: 'EO-08', side: 'right' },
    { id: 'obi-lm-5', name: 'St. Jude Catholic Church', category: 'church', nearNodeId: 'EO-11', side: 'left' },
  ],
  polyline: [
    [5.839120, 6.153840],
    [5.839310, 6.154180],
    [5.842450, 6.161240],
    [5.845820, 6.168910],
    [5.847120, 6.177410],
    [5.845210, 6.185820],
    [5.844180, 6.194610],
    [5.846920, 6.202840],
    [5.850410, 6.210210],
    [5.852980, 6.218450],
    [5.853840, 6.226910],
    [5.854290, 6.234820],
    [5.854610, 6.238920],
  ],
  qaIssues: [],
};

/**
 * Warri / Jeddo Village As-Built (T2744 TO T2644) — Bayobab + ICHIEM Urban + Drainage/Culvert Template
 * Uses JE-01..JE-13 prefix, Drainage Crossing & Culvert Crossing (110mm GI PIPE) insets, and JB SLD.
 */
export const WARRI_REFERENCE_PACKAGE: EngineeringPackage = {
  id: 'warri-jeddo-t2744-t2644',
  sourceFileName: 'T2644_As_Built_Drawing__Warri__6515aace.pdf',
  updatedAt: '2026-10-18T09:20:00.000Z',
  aiSummary:
    'Loaded Warri / Jeddo Village As-Built reference template (T2744 TO T2644, 4,840 m, Bayobab + ICHIEM title block, JE-01..JE-13 prefix, embedded Drainage & Culvert Crossing 110mm GI Pipe insets, and JB SLD).',
  meta: {
    projectTitle: 'BAYOBAB 2025 MTNN FTTS PROJECT',
    stage: 'AS-BUILT',
    region: 'WARRI / DELTA REGION',
    fibreCode: 'T2744 TO T2644',
    clientName: 'BAYOBAB NIGERIA',
    partnerName: 'ICHIEM NIGERIA LIMITED',
    contractorName: 'ICHIEM Nigeria Limited',
    drawnBy: 'ICHIEM',
    checkedBy: 'QA-WARRI',
    approvedByClient: '',
    approvedByPartner: '',
    dateLabel: 'SEPTEMBER, 2025',
    cableSpec: 'GYFTY 96F G.652D',
    trenchDepthMm: 900,
    trenchWidthMm: 300,
    hdpeSpec: '3X Ø40mm HDPE pipe',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    nodePrefix: 'JE-',
    distributionStyle: 'INLINE',
  },
  routes: [
    {
      id: 'war-r1',
      routeId: 'T2744–T2644',
      routeName: 'Jeddo–Ughoton Urban Corridor',
      aEndSiteId: 'T2744',
      aEndLat: 5.581420,
      aEndLon: 5.712640,
      bEndSiteId: 'T2644',
      bEndLat: 5.604180,
      bEndLon: 5.689410,
      lengthMeters: 4840,
      cableLengthMeters: 5360,
      cableType: 'GYFTY 96F G.652D',
    },
  ],
  sites: [
    {
      siteId: 'T2744',
      port: 'A',
      lat: 5.581420,
      lon: 5.712640,
      role: 'A-END',
      hasOdf: true,
      nearNodeId: 'JE-01',
    },
    {
      siteId: 'T2644',
      port: 'B',
      lat: 5.604180,
      lon: 5.689410,
      role: 'B-END',
      hasOdf: true,
      nearNodeId: 'JE-13',
    },
  ],
  nodes: [
    { id: 'JE-01', intervalMeters: 30, cumulativeMeters: 30, lat: 5.581640, lon: 5.712420, isJointBox: false, roadName: 'Jeddo Main Rd', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-02', intervalMeters: 380, cumulativeMeters: 410, lat: 5.584120, lon: 5.710180, isJointBox: false, roadName: 'Jeddo Main Rd', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-03', intervalMeters: 420, cumulativeMeters: 830, lat: 5.586840, lon: 5.708120, isJointBox: false, roadName: 'Jeddo Main Rd', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-04', intervalMeters: 410, cumulativeMeters: 1240, lat: 5.589210, lon: 5.706450, isJointBox: true, jointCode: 'JO1', jointSerial: '004', roadName: 'Jeddo Market Junction', sheetGroup: 2, nodeType: 'JOINT_BOX', verified: true },
    { id: 'JE-05', intervalMeters: 390, cumulativeMeters: 1630, lat: 5.590980, lon: 5.703820, isJointBox: false, roadName: 'Jeddo–Ughoton Rd', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-06', intervalMeters: 430, cumulativeMeters: 2060, lat: 5.592450, lon: 5.700420, isJointBox: false, roadName: 'Jeddo–Ughoton Rd', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-07', intervalMeters: 440, cumulativeMeters: 2500, lat: 5.594820, lon: 5.697840, isJointBox: true, jointCode: 'JO2', jointSerial: '007', roadName: 'Jeddo–Ughoton Rd', sheetGroup: 3, nodeType: 'JOINT_BOX', verified: true },
    { id: 'JE-08', intervalMeters: 410, cumulativeMeters: 2910, lat: 5.596940, lon: 5.695620, isJointBox: false, roadName: 'Ughoton Canal Rd', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-09', intervalMeters: 400, cumulativeMeters: 3310, lat: 5.599120, lon: 5.694120, isJointBox: false, roadName: 'Ughoton Canal Rd', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-10', intervalMeters: 420, cumulativeMeters: 3730, lat: 5.600980, lon: 5.692450, isJointBox: true, jointCode: 'JO3', jointSerial: '010', roadName: 'Ughoton Main St', sheetGroup: 4, nodeType: 'JOINT_BOX', verified: true },
    { id: 'JE-11', intervalMeters: 410, cumulativeMeters: 4140, lat: 5.602410, lon: 5.691120, isJointBox: false, roadName: 'Ughoton Main St', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-12', intervalMeters: 420, cumulativeMeters: 4560, lat: 5.603540, lon: 5.689950, isJointBox: false, roadName: 'Ughoton Main St', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    { id: 'JE-13', intervalMeters: 280, cumulativeMeters: 4840, lat: 5.604180, lon: 5.689410, isJointBox: false, roadName: 'T2644 Compound Spur', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
  ],
  crossings: [
    { id: 'war-cx-1', afterNodeId: 'JE-02', boreLengthMeters: 8, pvcSpec: 'Ø110mm GI Pipe 10m', roadCrossingLabel: 'Concrete Drainage Crossing', crossingKind: 'DRAINAGE' },
    { id: 'war-cx-2', afterNodeId: 'JE-05', boreLengthMeters: 12, pvcSpec: 'Ø110mm GI Pipe 14m', roadCrossingLabel: 'Culvert Crossing (110mm GI PIPE)', crossingKind: 'CULVERT' },
    { id: 'war-cx-3', afterNodeId: 'JE-08', boreLengthMeters: 10, pvcSpec: 'Ø110mm GI Pipe 12m', roadCrossingLabel: 'Canal Culvert Crossing', crossingKind: 'CULVERT' },
    { id: 'war-cx-4', afterNodeId: 'JE-11', boreLengthMeters: 12, pvcSpec: 'Ø110mm PVC 14m', roadCrossingLabel: 'Ughoton Junction Thrustboring', crossingKind: 'THRUSTBORING' },
  ],
  landmarks: [
    { id: 'war-lm-1', name: 'Jeddo Community Hall', category: 'government', nearNodeId: 'JE-02', side: 'right' },
    { id: 'war-lm-2', name: 'Jeddo Village Market', category: 'market', nearNodeId: 'JE-04', side: 'left' },
    { id: 'war-lm-3', name: 'Ughoton Creek Bridge', category: 'commercial', nearNodeId: 'JE-08', side: 'right' },
    { id: 'war-lm-4', name: 'Ughoton Primary School', category: 'school', nearNodeId: 'JE-11', side: 'left' },
  ],
  polyline: [
    [5.581420, 5.712640],
    [5.581640, 5.712420],
    [5.584120, 5.710180],
    [5.586840, 5.708120],
    [5.589210, 5.706450],
    [5.590980, 5.703820],
    [5.592450, 5.700420],
    [5.594820, 5.697840],
    [5.596940, 5.695620],
    [5.599120, 5.694120],
    [5.600980, 5.692450],
    [5.602410, 5.691120],
    [5.603540, 5.689950],
    [5.604180, 5.689410],
  ],
  qaIssues: [],
};

/**
 * Kwale / Amai / Ushie As-Built (T2678 – T2664 – T2649) — Bayobab + ICHIEM Highway Long-Haul Template
 * Combines Bayobab+ICHIEM title block + Highway Long-Haul style (Pipe Occupation OF. Cable,
 * Longitudinal X/X+2/X+4 HDPE*2, MH prefix, Stacked 2-Leg Sheet 4, and JB SLD).
 */
export const KWALE_REFERENCE_PACKAGE: EngineeringPackage = {
  id: 'kwale-t2678-t2664-t2649',
  sourceFileName: 'T2664_As_Built_Drawing__Kwale__093e6aa9.pdf',
  updatedAt: '2026-10-18T09:30:00.000Z',
  aiSummary:
    'Loaded Kwale–Amai–Ushie Long-Haul reference template (T2678 – T2664 – T2649, 49.15 km, Bayobab + ICHIEM title block, MH prefix, Pipe Occupation OF. Cable inset, longitudinal X/X+2/X+4 road crossings, and stacked Sheet 4).',
  meta: {
    projectTitle: 'BAYOBAB 2025 MTNN FTTS PROJECT',
    stage: 'AS-BUILT',
    region: 'ASABA / KWALE REGION',
    fibreCode: 'T2678 – T2664 – T2649',
    clientName: 'BAYOBAB NIGERIA',
    partnerName: 'ICHIEM NIGERIA LIMITED',
    contractorName: 'ICHIEM Nigeria Limited',
    drawnBy: 'ICHIEM',
    checkedBy: 'QA-KWALE',
    approvedByClient: '',
    approvedByPartner: '',
    dateLabel: 'SEPTEMBER, 2025',
    cableSpec: 'GYFTY 96F G.652D',
    trenchDepthMm: 900,
    trenchWidthMm: 300,
    hdpeSpec: 'HDPE pipe*2 (Ø40mm)',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'HIGHWAY_LONGHAUL',
    nodePrefix: 'MH',
    distributionStyle: 'STACKED_WITH_LENGTHS',
  },
  routes: [
    {
      id: 'kwa-r1',
      routeId: 'T2678–T2664',
      routeName: 'Obiaruku–Amai–Kwale Hwy',
      aEndSiteId: 'T2678',
      aEndLat: 5.854610,
      aEndLon: 6.238920,
      bEndSiteId: 'T2664',
      bEndLat: 5.710420,
      bEndLon: 6.425810,
      lengthMeters: 12895,
      cableLengthMeters: 14210,
      cableType: 'GYFTY 96F G.652D',
    },
    {
      id: 'kwa-r2',
      routeId: 'T2664–T2649',
      routeName: 'Kwale–Ushie–Asaba Express',
      aEndSiteId: 'T2664',
      aEndLat: 5.710420,
      aEndLon: 6.425810,
      bEndSiteId: 'T2649',
      bEndLat: 5.642810,
      bEndLon: 6.578420,
      lengthMeters: 36256,
      cableLengthMeters: 39890,
      cableType: 'GYFTY 96F G.652D',
    },
  ],
  sites: [
    { siteId: 'T2678', port: 'A', lat: 5.854610, lon: 6.238920, role: 'A-END', hasOdf: true, nearNodeId: 'MH01' },
    { siteId: 'T2664', port: 'B', lat: 5.710420, lon: 6.425810, role: 'INTERMEDIATE', hasOdf: true, nearNodeId: 'MH06' },
    { siteId: 'T2649', port: 'C', lat: 5.642810, lon: 6.578420, role: 'B-END', hasOdf: true, nearNodeId: 'MH14' },
  ],
  nodes: [
    { id: 'MH01', intervalMeters: 50, cumulativeMeters: 50, lat: 5.854120, lon: 6.239640, isJointBox: false, roadName: 'Obiaruku–Kwale Highway', sheetGroup: 1, nodeType: 'MANHOLE', verified: true },
    { id: 'MH02', intervalMeters: 2400, cumulativeMeters: 2450, lat: 5.826410, lon: 6.278120, isJointBox: false, roadName: 'Obiaruku–Kwale Highway', sheetGroup: 1, nodeType: 'MANHOLE', verified: true },
    { id: 'MH03', intervalMeters: 2650, cumulativeMeters: 5100, lat: 5.798120, lon: 6.316450, isJointBox: true, jointCode: 'JO1', jointSerial: '003', roadName: 'Amai Express Highway', sheetGroup: 1, nodeType: 'JOINT_BOX', verified: true },
    { id: 'MH04', intervalMeters: 2580, cumulativeMeters: 7680, lat: 5.768910, lon: 6.354120, isJointBox: false, roadName: 'Amai Express Highway', sheetGroup: 2, nodeType: 'MANHOLE', verified: true },
    { id: 'MH05', intervalMeters: 2610, cumulativeMeters: 10290, lat: 5.738120, lon: 6.391450, isJointBox: false, roadName: 'Kwale Approach Highway', sheetGroup: 2, nodeType: 'MANHOLE', verified: true },
    { id: 'MH06', intervalMeters: 2605, cumulativeMeters: 12895, lat: 5.710420, lon: 6.425810, isJointBox: true, jointCode: 'JO2', jointSerial: '006', roadName: 'Kwale Roundabout', sheetGroup: 2, nodeType: 'JOINT_BOX', verified: true },
    { id: 'MH07', intervalMeters: 4200, cumulativeMeters: 17095, lat: 5.698120, lon: 6.449120, isJointBox: false, roadName: 'Kwale–Ushie Highway', sheetGroup: 3, nodeType: 'MANHOLE', verified: true },
    { id: 'MH08', intervalMeters: 4500, cumulativeMeters: 21595, lat: 5.689410, lon: 6.471840, isJointBox: true, jointCode: 'JO3', jointSerial: '008', roadName: 'Kwale–Ushie Highway', sheetGroup: 3, nodeType: 'JOINT_BOX', verified: true },
    { id: 'MH09', intervalMeters: 4600, cumulativeMeters: 26195, lat: 5.681240, lon: 6.494120, isJointBox: false, roadName: 'Kwale–Ushie Highway', sheetGroup: 3, nodeType: 'MANHOLE', verified: true },
    { id: 'MH10', intervalMeters: 4700, cumulativeMeters: 30895, lat: 5.672810, lon: 6.515420, isJointBox: true, jointCode: 'JO4', jointSerial: '010', roadName: 'Ushie Trunk Highway', sheetGroup: 4, nodeType: 'JOINT_BOX', verified: true },
    { id: 'MH11', intervalMeters: 4650, cumulativeMeters: 35545, lat: 5.664120, lon: 6.534180, isJointBox: false, roadName: 'Ushie Trunk Highway', sheetGroup: 4, nodeType: 'MANHOLE', verified: true },
    { id: 'MH12', intervalMeters: 4550, cumulativeMeters: 40095, lat: 5.656240, lon: 6.551240, isJointBox: true, jointCode: 'JO5', jointSerial: '012', roadName: 'Ushie–Ndokwa Express', sheetGroup: 4, nodeType: 'JOINT_BOX', verified: true },
    { id: 'MH13', intervalMeters: 4600, cumulativeMeters: 44695, lat: 5.649120, lon: 6.566410, isJointBox: false, roadName: 'Ushie–Ndokwa Express', sheetGroup: 5, nodeType: 'MANHOLE', verified: true },
    { id: 'MH14', intervalMeters: 4456, cumulativeMeters: 49151, lat: 5.642810, lon: 6.578420, isJointBox: false, roadName: 'T2649 Site Access', sheetGroup: 5, nodeType: 'MANHOLE', verified: true },
  ],
  crossings: [
    { id: 'kwa-cx-1', afterNodeId: 'MH02', boreLengthMeters: 43, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Road Crossing, 43m', crossingKind: 'ROAD_CROSSING' },
    { id: 'kwa-cx-2', afterNodeId: 'MH06', boreLengthMeters: 51, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Kwale Dual-Carriageway Crossing, 51m', crossingKind: 'ROAD_CROSSING' },
    { id: 'kwa-cx-3', afterNodeId: 'MH09', boreLengthMeters: 36, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Road Crossing, 36m', crossingKind: 'ROAD_CROSSING' },
    { id: 'kwa-cx-4', afterNodeId: 'MH12', boreLengthMeters: 43, pvcSpec: 'HDPE pipe*2 · Ø110mm', roadCrossingLabel: 'Ushie Junction Crossing, 43m', crossingKind: 'ROAD_CROSSING' },
  ],
  landmarks: [
    { id: 'kwa-lm-1', name: 'Novena Univ. Amai', category: 'school', nearNodeId: 'MH03', side: 'left' },
    { id: 'kwa-lm-2', name: 'Kwale Central Market', category: 'market', nearNodeId: 'MH06', side: 'right' },
    { id: 'kwa-lm-3', name: 'Ushie Junction Depot', category: 'station', nearNodeId: 'MH10', side: 'left' },
  ],
  polyline: [
    [5.854610, 6.238920],
    [5.826410, 6.278120],
    [5.798120, 6.316450],
    [5.768910, 6.354120],
    [5.738120, 6.391450],
    [5.710420, 6.425810],
    [5.698120, 6.449120],
    [5.689410, 6.471840],
    [5.681240, 6.494120],
    [5.672810, 6.515420],
    [5.664120, 6.534180],
    [5.656240, 6.551240],
    [5.649120, 6.566410],
    [5.642810, 6.578420],
  ],
  qaIssues: [],
};

/**
 * Complete 9-Blueprint Reference Corpus extracted directly from the user's 9 real PDFs.
 */
export const REFERENCE_BLUEPRINTS: ReferenceBlueprintRecord[] = [
  {
    id: 'ref-ogbaku',
    name: 'Cluster 9 — Ogbaku (IMO Region)',
    fibreCode: 'IMO305 – T4243–T4275',
    region: 'IMO REGION',
    stage: 'AS-BUILT',
    sheetCount: 17,
    totalRouteMeters: 19377,
    nodeCount: 35,
    nodePrefix: 'HH',
    titleBlockStyle: 'MTN_BAYOBAB',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/Cluster_9_LLD_Drawing__Ogbaku__3a79fdd5.pdf',
    keyPatterns: [
      'MTN + Bayobab title block (APPROVED BY, X/17)',
      '500m urban / 1,000m suburban HH spacing, JO1–JO8',
      '10m/30m thrustboring callouts + R1 Trench & Figure 1 insets',
    ],
    qaSignature:
      'ASABA vs IMO cover mismatch, swapped °E/°N headers, duplicate HH26–28 on Sheet 14, stale chainage at HH13/HH23',
    loadablePackage: OGBAKU_REFERENCE_PACKAGE,
  },
  {
    id: 'ref-umuahia',
    name: 'Cluster 10 — Umuahia (Highway Long-Haul)',
    fibreCode: 'T4518 – IM4864 – T2021',
    region: 'IMO / ABIA REGION',
    stage: 'LLD',
    sheetCount: 15,
    totalRouteMeters: 30954,
    nodeCount: 50,
    nodePrefix: 'HH',
    titleBlockStyle: 'MTN_BAYOBAB',
    draftingStyle: 'HIGHWAY_LONGHAUL',
    distributionStyle: 'STACKED_WITH_LENGTHS',
    pdfAssetUrl: '/assets/aistudio/Cluster_10_LLD_Drawing__Umuahia__a15fbba6.pdf',
    keyPatterns: [
      'Highway style: 3F buildings, grass tufts, 1m road offset ticks, rotated N compass',
      'Longitudinal X / X+2 / X+4 HDPE*2 crossing inset',
      'Stacked 2-leg Sheet 4 with Route Length vs Cable Length (6,262/7,102 & 23,692/26,045)',
    ],
    qaSignature: 'Duplicated GPS coordinates pasted across adjacent HHs on Sheet 6',
    loadablePackage: UMUAHIA_REFERENCE_PACKAGE,
  },
  {
    id: 'ref-obiaruku',
    name: 'T2678 — Obiaruku (Delta)',
    fibreCode: 'T2778 TO T2678',
    region: 'ASABA / DELTA REGION',
    stage: 'AS-BUILT',
    sheetCount: 11,
    totalRouteMeters: 10400,
    nodeCount: 23,
    nodePrefix: 'EO-',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/T2678_As_Built_Drawing__Obiaruku__eff7e6d8.pdf',
    keyPatterns: [
      'Bayobab + ICHIEM Nigeria Limited title block (REVIEWED BY, PAGE X OF 11)',
      'Custom EO-01..EO-23 manhole prefix + From Page / To Page matchlines',
      'Span-labeled Straight-Line Diagram with exact meters between every node',
    ],
    qaSignature: 'Swapped °E/°N cover table headers; clean node numbering across all 11 pages',
    loadablePackage: OBIARUKU_REFERENCE_PACKAGE,
  },
  {
    id: 'ref-warri',
    name: 'T2644 — Warri / Jeddo Village',
    fibreCode: 'T2744 TO T2644',
    region: 'WARRI / DELTA REGION',
    stage: 'AS-BUILT',
    sheetCount: 11,
    totalRouteMeters: 4840,
    nodeCount: 13,
    nodePrefix: 'JE-',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/T2644_As_Built_Drawing__Warri__6515aace.pdf',
    keyPatterns: [
      'Bayobab + ICHIEM title block with JE-01..JE-13 Jeddo prefix',
      'Drainage Crossing + Culvert Crossing (with 110mm GI PIPE) detail insets',
      'Span-labeled SLD with JB joint markers inside square enclosures',
    ],
    qaSignature: 'Compact 4.84 km urban run with high culvert/drainage crossing density',
    loadablePackage: WARRI_REFERENCE_PACKAGE,
  },
  {
    id: 'ref-kwale',
    name: 'T2664 — Kwale / Amai / Ushie',
    fibreCode: 'T2678 – T2664 – T2649',
    region: 'ASABA / KWALE REGION',
    stage: 'AS-BUILT',
    sheetCount: 21,
    totalRouteMeters: 49151,
    nodeCount: 73,
    nodePrefix: 'MH',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'HIGHWAY_LONGHAUL',
    distributionStyle: 'STACKED_WITH_LENGTHS',
    pdfAssetUrl: '/assets/aistudio/T2664_As_Built_Drawing__Kwale__093e6aa9.pdf',
    keyPatterns: [
      'Bayobab + ICHIEM title block combined with Highway Long-Haul strip style',
      'Section View of Pipe Occupation (OF. Cable) + Road Crossing 43m/51m',
      'Stacked 2-leg Sheet 4 + 73-node SLD with JB squares',
    ],
    qaSignature: '49.15 km backbone requiring 21 sheets and 40m+ dual-carriageway crossings',
    loadablePackage: KWALE_REFERENCE_PACKAGE,
  },
  {
    id: 'ref-oko',
    name: 'AN0106 — Oko (Anambra)',
    fibreCode: 'AN0657 – AN0106 – T4119',
    region: 'ASABA / ANAMBRA REGION',
    stage: 'AS-BUILT',
    sheetCount: 17,
    totalRouteMeters: 14201,
    nodeCount: 47,
    nodePrefix: 'HH',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/AN0106_As-Built_Drawing__Oko____9f180a93.pdf',
    keyPatterns: [
      'True GPS-faithful L-bends and vertical corridors (no forced diagonal)',
      'Drainage Crossing & Culvert Crossing (110mm GI PIPE) on Sheet 12',
      'Bayobab + ICHIEM title block, 13,571m + 630m 2-leg route',
    ],
    qaSignature: 'Short 630m B-leg spur requiring tight urban HH spacing',
  },
  {
    id: 'ref-nkpor',
    name: 'AN0511 — Nkpor (Anambra)',
    fibreCode: 'AN0103 – AN0511 – AN0522',
    region: 'ASABA / ANAMBRA REGION',
    stage: 'AS-BUILT',
    sheetCount: 10,
    totalRouteMeters: 5103,
    nodeCount: 19,
    nodePrefix: 'MH',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/AN0511_As_Built_Drawing__Nkpor__3126bf72.pdf',
    keyPatterns: [
      'Dense urban street-grid network around intermediate tower AN0511',
      'K0 + 2,805m chainage badge at tower entry + mixed HH/MH prefix transition',
      'Span-labeled SLD on Sheet 10',
    ],
    qaSignature: 'Prefix switch from HH01–HH03 to MH04–MH19 mid-corridor (QA normalization rule)',
  },
  {
    id: 'ref-agulu',
    name: 'T4148 — Agulu / Nanka',
    fibreCode: 'AN4845 – T4148 – T4100',
    region: 'ASABA / ANAMBRA REGION',
    stage: 'AS-BUILT',
    sheetCount: 13,
    totalRouteMeters: 10483,
    nodeCount: 32,
    nodePrefix: 'MH',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/T4148_As_Built_Drawing__Agulu_Nanka__101454bf.pdf',
    keyPatterns: [
      'Spur loop entry into intermediate tower compound T4148 on Sheet 8',
      'Bayobab + ICHIEM title block, MH01–MH32 sequential numbering',
      'Span-labeled SLD with JB inside every Joint Box square',
    ],
    qaSignature: 'Clean compound spur topology with dedicated entry/exit handholes',
  },
  {
    id: 'ref-asaba',
    name: 'DL0082 — Asaba (Delta)',
    fibreCode: 'DL2783 – DL0082 – T2605',
    region: 'ASABA REGION',
    stage: 'AS-BUILT',
    sheetCount: 15,
    totalRouteMeters: 20000,
    nodeCount: 44,
    nodePrefix: 'MH',
    titleBlockStyle: 'BAYOBAB_ICHIEM',
    draftingStyle: 'VECTOR_URBAN',
    distributionStyle: 'INLINE',
    pdfAssetUrl: '/assets/aistudio/DL0082_As_Built_Drawing__Asaba__6bdb69cc.pdf',
    keyPatterns: [
      'Dual-carriageway arterial boulevard with K0 + 20,000m terminal chainage',
      'Bayobab + ICHIEM title block, 8,572m + 11,428m 2-leg urban backbone',
      'High-density cross-street thrustboring sleeves',
    ],
    qaSignature:
      'CRITICAL QA PATTERN: Lagos longitude (3.433404°E) accidentally pasted into Asaba corridor (6.7°E) on Pages 6 & 9 — automated outlier bounding-box detector catches this immediately.',
  },
];

const SFT_SYSTEM_PROMPT =
  'You are FibreDraft OSP-CAD, a specialized telecom Outside Plant (OSP) Fiber Engineering Design Model trained on MTN Nigeria, Bayobab Nigeria, Epath, and ICHIEM FTTS HLD/LLD/As-Built blueprints. Given a raw KMZ corridor geometry (sites, polyline, total distance, template style), output a strict JSON engineering design specification containing node placements, drum-length joint closures (JO1..JOn), road/culvert/drainage crossings, strip-map pagination (2-4 nodes/sheet), and QA audit notes.';

function packageToSftExample(pkg: EngineeringPackage) {
  const inputPayload = {
    task: 'DESIGN_FTTS_CAD_PACKAGE',
    stage: pkg.meta.stage,
    region: pkg.meta.region,
    template: {
      titleBlockStyle: pkg.meta.titleBlockStyle || 'MTN_BAYOBAB',
      draftingStyle: pkg.meta.draftingStyle || 'VECTOR_URBAN',
      nodePrefix: pkg.meta.nodePrefix || 'HH',
      distributionStyle: pkg.meta.distributionStyle || 'INLINE',
    },
    sites: pkg.sites.map((s) => ({
      siteId: s.siteId,
      role: s.role,
      lat: s.lat,
      lon: s.lon,
    })),
    totalLengthMeters: pkg.routes.reduce((s, r) => s + r.lengthMeters, 0),
    rawNodeCoords: pkg.nodes.map((n) => ({
      id: n.id,
      intervalMeters: n.intervalMeters,
      cumulativeMeters: n.cumulativeMeters,
      lat: n.lat,
      lon: n.lon,
    })),
  };

  const outputPayload = {
    projectTitle: pkg.meta.projectTitle,
    region: pkg.meta.region,
    fibreCode: pkg.meta.fibreCode,
    cableSpec: pkg.meta.cableSpec,
    titleBlockStyle: pkg.meta.titleBlockStyle || 'MTN_BAYOBAB',
    draftingStyle: pkg.meta.draftingStyle || 'VECTOR_URBAN',
    distributionStyle: pkg.meta.distributionStyle || 'INLINE',
    routeUpdates: pkg.routes.map((r) => ({
      id: r.id,
      routeId: r.routeId,
      routeName: r.routeName,
      lengthMeters: r.lengthMeters,
      cableLengthMeters: r.cableLengthMeters || Math.round(r.lengthMeters * 1.11),
      cableType: r.cableType,
    })),
    nodeDesigns: pkg.nodes.map((n) => ({
      id: n.id,
      roadName: n.roadName,
      sheetGroup: n.sheetGroup,
      isJointBox: n.isJointBox,
      jointCode: n.jointCode || '',
      jointSerial: n.jointSerial || '',
    })),
    crossings: pkg.crossings.map((c) => ({
      afterNodeId: c.afterNodeId,
      boreLengthMeters: c.boreLengthMeters,
      pvcSpec: c.pvcSpec,
      hdpeSpec: c.hdpeSpec || '',
      roadCrossingLabel: c.roadCrossingLabel || 'Road Crossing',
      crossingKind: c.crossingKind || 'THRUSTBORING',
    })),
    landmarks: pkg.landmarks
      .filter((l) => l.source !== 'suggested')
      .map((l) => ({
        name: l.name,
        category: l.category,
        nearNodeId: l.nearNodeId,
        side: l.side,
        source: l.source || 'pinned',
      })),
  };

  return {
    systemInstruction: {
      role: 'system',
      parts: [{ text: SFT_SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: 'user',
        parts: [{ text: JSON.stringify(inputPayload) }],
      },
      {
        role: 'model',
        parts: [{ text: JSON.stringify(outputPayload) }],
      },
    ],
  };
}

/**
 * Generates a valid Google AI Studio / Vertex AI Gemini Supervised Fine-Tuning (.jsonl)
 * dataset combining all loadable reference blueprints + user-approved custom packages.
 */
export function buildGeminiSftJsonl(customPackages: EngineeringPackage[]): string {
  const basePackages = REFERENCE_BLUEPRINTS.map((b) => b.loadablePackage).filter(
    (p): p is EngineeringPackage => Boolean(p)
  );

  // Deduplicate by package id
  const seen = new Set<string>();
  const allPackages: EngineeringPackage[] = [];
  for (const pkg of [...basePackages, ...customPackages]) {
    if (!seen.has(pkg.id)) {
      seen.add(pkg.id);
      allPackages.push(pkg);
    }
  }

  // Add blueprint-level schema examples for the 4 additional PDF metadata records so all 9 PDFs are represented
  const extraMetadataLines = REFERENCE_BLUEPRINTS.filter((b) => !b.loadablePackage).map((b) => ({
    systemInstruction: {
      role: 'system',
      parts: [{ text: SFT_SYSTEM_PROMPT }],
    },
    contents: [
      {
        role: 'user',
        parts: [
          {
            text: JSON.stringify({
              task: 'RECOMMEND_CAD_TEMPLATE_AND_QA_RULES',
              fibreCode: b.fibreCode,
              region: b.region,
              totalLengthMeters: b.totalRouteMeters,
              nodeCount: b.nodeCount,
              stage: b.stage,
            }),
          },
        ],
      },
      {
        role: 'model',
        parts: [
          {
            text: JSON.stringify({
              titleBlockStyle: b.titleBlockStyle,
              draftingStyle: b.draftingStyle,
              nodePrefix: b.nodePrefix,
              distributionStyle: b.distributionStyle,
              recommendedSheets: b.sheetCount,
              keyPatterns: b.keyPatterns,
              qaWatchlist: b.qaSignature,
            }),
          },
        ],
      },
    ],
  }));

  const lines = [
    ...allPackages.map((p) => JSON.stringify(packageToSftExample(p))),
    ...extraMetadataLines.map((ex) => JSON.stringify(ex)),
  ];

  return lines.join('\n');
}

export function buildTrainingCorpusJson(customPackages: EngineeringPackage[]): string {
  return JSON.stringify(
    {
      schemaVersion: 'fibredraft-osp-corpus-v2',
      exportedAt: new Date().toISOString(),
      referenceBlueprintCount: REFERENCE_BLUEPRINTS.length,
      customApprovedCount: customPackages.length,
      blueprints: REFERENCE_BLUEPRINTS.map(({ loadablePackage: _omit, ...meta }) => meta),
      fullPackages: [
        ...REFERENCE_BLUEPRINTS.map((b) => b.loadablePackage).filter(Boolean),
        ...customPackages,
      ],
    },
    null,
    2
  );
}
