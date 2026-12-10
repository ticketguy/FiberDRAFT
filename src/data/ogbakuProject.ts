import { EngineeringPackage } from '../types/engineering';

/**
 * Authentic Ogbaku FTTS Package extracted directly from the user's attached
 * 17-sheet PDF (Cluster_9_LLD_Drawing__Ogbaku) and Google Earth HLD image.
 * Includes the real-world QA discrepancies detected in the original As-Built
 * so engineers can inspect and auto-correct them in one click or via AI prompt.
 */
export const OGBAKU_REFERENCE_PACKAGE: EngineeringPackage = {
  id: 'ogbaku-imo305-t4243-t4275',
  sourceFileName: 'Cluster_9_LLD_Drawing__Ogbaku__3a79fdd5.pdf',
  updatedAt: '2026-10-15T10:00:00.000Z',
  aiSummary:
    'Loaded authentic 17-sheet BAYOBAB 2025 MTNN FTTS reference package (IMO305 – T4243–T4275, 19,377 m, 35 handholes, 8 joint closures). Automated QA scanner flagged 6 real drafting discrepancies from the source PDF ready for one-click or prompt-driven repair.',
  meta: {
    projectTitle: 'BAYOBAB 2025 MTNN FTTS PROJECT',
    stage: 'AS-BUILT',
    region: 'IMO REGION',
    headerRegionOverride: 'ASABA REGION', // Real mismatch in original PDF page 1 vs page 3
    fibreCode: 'IMO305 – T4243–T4275',
    clientName: 'MTN NIGERIA',
    partnerName: 'BAYOBAB NIGERIA',
    contractorName: 'Epath Project Nigeria',
    drawnBy: 'EPATH',
    checkedBy: '',
    approvedByClient: '',
    approvedByPartner: '',
    dateLabel: 'OCTOBER, 2026',
    cableSpec: 'GYFTY 96F G.652D',
    trenchDepthMm: 900,
    trenchWidthMm: 300,
    hdpeSpec: '3X Ø40mm HDPE pipe',
    overviewImageUrl: '/assets/aistudio/BAYOBAB_2025_MTNN_FTTS_PROJECT__IMO_REGION_b_OGBAKU_43eec18d.jpg',
    titleBlockStyle: 'MTN_BAYOBAB',
    draftingStyle: 'VECTOR_URBAN',
    nodePrefix: 'HH',
    distributionStyle: 'INLINE',
  },
  routes: [
    {
      id: 'route-1',
      routeId: 'Ogbaku Junction',
      routeName: 'Ogbaku Jumnction', // Original PDF typo captured for QA audit
      aEndSiteId: 'IM0301',
      aEndLat: 5.51946,
      aEndLon: 6.992061,
      bEndSiteId: 'T4243',
      bEndLat: 5.561404,
      bEndLon: 6.968093,
      lengthMeters: 5628,
      cableType: 'GYFTY 96F G.652D',
      rawCoverOverrides: {
        aEndLatDisplay: '5.519460° E',
        aEndLonDisplay: '6.992061° N',
        bEndLatDisplay: '5.561404° E',
        bEndLonDisplay: '5.561404° N',
        lengthHeaderTypo: 'Routh Length(m)',
      },
    },
    {
      id: 'route-2',
      routeId: 'Ogbafu Market',
      routeName: 'Pgnafu Market', // Original PDF typo captured for QA audit
      aEndSiteId: 'T4243',
      aEndLat: 5.561404,
      aEndLon: 6.968093,
      bEndSiteId: 'T4275',
      bEndLat: 5.553484,
      bEndLon: 6.892796,
      lengthMeters: 13754,
      cableType: 'GYFTY 96F G.652D',
      rawCoverOverrides: {
        aEndLatDisplay: '5.561404° E',
        aEndLonDisplay: '5.561404° N',
        bEndLatDisplay: '5.561404° E',
        bEndLonDisplay: '6.892796° N',
      },
    },
  ],
  sites: [
    {
      siteId: 'IM0301',
      displayCode: 'IM0305',
      port: 'A',
      lat: 5.51946,
      lon: 6.992061,
      role: 'A-END',
      hasOdf: true,
      nearNodeId: 'HH01',
    },
    {
      siteId: 'T4243',
      displayCode: 'T4243',
      port: 'B',
      lat: 5.561404,
      lon: 6.968093,
      role: 'INTERMEDIATE',
      hasOdf: true,
      nearNodeId: 'HH15',
    },
    {
      siteId: 'T4275',
      displayCode: 'T4275',
      port: 'C',
      lat: 5.553484,
      lon: 6.892796,
      role: 'B-END',
      hasOdf: true,
      nearNodeId: 'HH35',
    },
  ],
  nodes: [
    // Sheet 5 (stripGroup 1)
    { id: 'HH01', intervalMeters: 35, cumulativeMeters: 35, lat: 5.519262, lon: 6.992086, isJointBox: false, roadName: 'Umunwanlo Rd.', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH02', intervalMeters: 81, cumulativeMeters: 190, lat: 5.519455, lon: 6.991197, isJointBox: false, roadName: 'Onitsha–Owerri Expressway', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH03', intervalMeters: 500, cumulativeMeters: 725, lat: 5.524876, lon: 6.988055, isJointBox: false, roadName: 'Onitsha–Owerri Expressway', sheetGroup: 1, nodeType: 'HANDHOLE', verified: true },
    // Sheet 6 (stripGroup 2)
    { id: 'HH04', intervalMeters: 500, cumulativeMeters: 1225, lat: 5.527875, lon: 6.986602, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH05', intervalMeters: 500, cumulativeMeters: 1725, lat: 5.531085, lon: 6.985423, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH06', intervalMeters: 500, cumulativeMeters: 2225, lat: 5.535498, lon: 6.983639, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 2, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH07', intervalMeters: 500, cumulativeMeters: 2725, lat: 5.539883, lon: 6.982116, isJointBox: true, jointCode: 'JO1', jointSerial: '007', roadName: 'Orogwe-Ndegwu Rd Junction', sheetGroup: 2, nodeType: 'JOINT_BOX', verified: true },
    // Sheet 7 (stripGroup 3)
    { id: 'HH08', intervalMeters: 496, cumulativeMeters: 3225, lat: 5.543934, lon: 6.979982, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH09', intervalMeters: 500, cumulativeMeters: 3725, lat: 5.547288, lon: 6.977059, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 3, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH10', intervalMeters: 500, cumulativeMeters: 4225, lat: 5.550367, lon: 6.973647, isJointBox: true, jointCode: 'JO2', jointSerial: '013', roadName: 'Onitsha-Owerri Expy', sheetGroup: 3, nodeType: 'JOINT_BOX', verified: true },
    // Sheet 8 (stripGroup 4)
    { id: 'HH11', intervalMeters: 500, cumulativeMeters: 4725, lat: 5.554296, lon: 6.971665, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH12', intervalMeters: 500, cumulativeMeters: 5225, lat: 5.558756, lon: 6.96945, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH13', intervalMeters: 31, cumulativeMeters: 5225, lat: 5.558829, lon: 6.968987, isJointBox: false, roadName: 'Onitsha-Owerri Expy', sheetGroup: 4, nodeType: 'HANDHOLE', verified: true },
    // Sheet 9 (stripGroup 5)
    { id: 'HH14', intervalMeters: 333, cumulativeMeters: 5558, lat: 5.561065, lon: 6.967823, isJointBox: false, roadName: 'Oguta-Ogbaku Rd', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH15', intervalMeters: 70, cumulativeMeters: 5628, lat: 5.56124, lon: 6.968131, isJointBox: false, roadName: 'Oguta-Owerri Road', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH16', intervalMeters: 60, cumulativeMeters: 5688, lat: 5.561259, lon: 6.968173, isJointBox: false, roadName: 'Oguta-Owerri Road', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH17', intervalMeters: 85, cumulativeMeters: 5773, lat: 5.561558, lon: 6.968416, isJointBox: false, roadName: 'Oguta-Owerri Road', sheetGroup: 5, nodeType: 'HANDHOLE', verified: true },
    // Sheet 10 (stripGroup 6)
    { id: 'HH18', intervalMeters: 1000, cumulativeMeters: 6773, lat: 5.567233, lon: 6.961629, isJointBox: false, roadName: 'Ogbaku-Owerri Rd.', sheetGroup: 6, nodeType: 'HANDHOLE', verified: true },
    // Sheet 11 (stripGroup 7)
    { id: 'HH19', intervalMeters: 1000, cumulativeMeters: 7773, lat: 5.572137, lon: 6.954181, isJointBox: true, jointCode: 'JO3', jointSerial: '019', roadName: 'Oguta-Owerri Road', sheetGroup: 7, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH20', intervalMeters: 1000, cumulativeMeters: 8773, lat: 5.57655, lon: 6.946427, isJointBox: false, roadName: 'Oguta-Owerri Road', sheetGroup: 7, nodeType: 'HANDHOLE', verified: true },
    // Sheet 12 (stripGroup 8)
    { id: 'HH21', intervalMeters: 1000, cumulativeMeters: 9773, lat: 5.582954, lon: 6.940167, isJointBox: true, jointCode: 'JO4', jointSerial: '021', roadName: 'Oguta-Owerri Road', sheetGroup: 8, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH22', intervalMeters: 1000, cumulativeMeters: 10773, lat: 5.590127, lon: 6.93511, isJointBox: false, roadName: 'Oguta-Owerri Road', sheetGroup: 8, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH23', intervalMeters: 1000, cumulativeMeters: 10773, lat: 5.592888, lon: 6.929839, isJointBox: false, roadName: 'Oguta-Owerri Road', sheetGroup: 8, nodeType: 'HANDHOLE', verified: true },
    // Sheet 13 (stripGroup 9)
    { id: 'HH24', intervalMeters: 1000, cumulativeMeters: 11773, lat: 5.594722, lon: 6.925834, isJointBox: true, jointCode: 'JO5', jointSerial: '024', roadName: 'Oguta-Owerri Road', sheetGroup: 9, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH25', intervalMeters: 1000, cumulativeMeters: 12773, lat: 5.588321, lon: 6.920003, isJointBox: false, roadName: 'Ejemekwuru–Agwa Rd.', sheetGroup: 9, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH26', intervalMeters: 1000, cumulativeMeters: 13773, lat: 5.582521, lon: 6.913342, isJointBox: false, roadName: 'Ejemekwuru–Agwa Rd.', sheetGroup: 9, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH27', intervalMeters: 1000, cumulativeMeters: 14773, lat: 5.576317, lon: 6.907161, isJointBox: false, roadName: 'Ejemekwuru–Agwa Rd.', sheetGroup: 9, nodeType: 'HANDHOLE', verified: true },
    // Sheet 14 (stripGroup 10 — original PDF had duplicate HH26/HH27/HH28 labels here!)
    { id: 'HH28', printedLabel: 'HH26', intervalMeters: 1000, cumulativeMeters: 15773, lat: 5.5742, lon: 6.9035, isJointBox: true, jointCode: 'JO6', jointSerial: '028', roadName: 'Obudi–Agwa Rd.', sheetGroup: 10, nodeType: 'JOINT_BOX', verified: true },
    { id: 'HH29', printedLabel: 'HH27', intervalMeters: 1000, cumulativeMeters: 16773, lat: 5.5701, lon: 6.8975, isJointBox: false, roadName: 'Obudi–Agwa Rd.', sheetGroup: 10, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH30', printedLabel: 'HH28', intervalMeters: 1000, cumulativeMeters: 17773, lat: 5.5648, lon: 6.8919, isJointBox: true, jointCode: 'JO7', jointSerial: '028', roadName: 'Obudi–Agwa Rd.', sheetGroup: 10, nodeType: 'JOINT_BOX', verified: true },
    // Sheet 15 (stripGroup 11)
    { id: 'HH31', intervalMeters: 424, cumulativeMeters: 18197, lat: 5.558396, lon: 6.887869, isJointBox: false, roadName: 'Agwa Rd.', sheetGroup: 11, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH32', intervalMeters: 22, cumulativeMeters: 18219, lat: 5.558268, lon: 6.888064, isJointBox: true, jointCode: 'JO8', jointSerial: '032', roadName: 'Agwa Rd.', sheetGroup: 11, nodeType: 'JOINT_BOX', verified: true },
    // Sheet 16 (stripGroup 12)
    { id: 'HH33', intervalMeters: 852, cumulativeMeters: 19071, lat: 5.554006, lon: 6.89428, isJointBox: false, roadName: 'Agwa Rd.', sheetGroup: 12, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH34', intervalMeters: 291, cumulativeMeters: 19362, lat: 5.553687, lon: 6.892751, isJointBox: false, roadName: 'Agwa Rd.', sheetGroup: 12, nodeType: 'HANDHOLE', verified: true },
    { id: 'HH35', intervalMeters: 15, cumulativeMeters: 19377, lat: 5.553542, lon: 6.892777, isJointBox: false, roadName: 'Agwa Rd.', sheetGroup: 12, nodeType: 'HANDHOLE', verified: true },
  ],
  crossings: [
    { id: 'cx-1', afterNodeId: 'HH01', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', hdpeSpec: '3X Ø40mm HDPE pipe', roadCrossingLabel: 'Umunwanlo Rd. Crossing' },
    { id: 'cx-2', afterNodeId: 'HH02', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Irete Market Crossing' },
    { id: 'cx-3', afterNodeId: 'HH07', boreLengthMeters: 30, pvcSpec: 'Ø110mm PVC 32m', roadCrossingLabel: 'Orogwe–Ndegwu Rd. Crossing' },
    { id: 'cx-4', afterNodeId: 'HH09', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Access Rd. Crossing' },
    { id: 'cx-5', afterNodeId: 'HH11', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Ogbaku Market Crossing' },
    { id: 'cx-6', afterNodeId: 'HH12', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Ogbaku Junction Crossing' },
    { id: 'cx-7', afterNodeId: 'HH14', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Oguta-Ogbaku Rd. Crossing' },
    { id: 'cx-8', afterNodeId: 'HH16', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Site T4243 Spur Crossing' },
    { id: 'cx-9', afterNodeId: 'HH17', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Oguta-Owerri Rd. Crossing' },
    { id: 'cx-10', afterNodeId: 'HH20', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Side Road Crossing' },
    { id: 'cx-11', afterNodeId: 'HH22', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Oguta-Owerri Rd. Crossing' },
    { id: 'cx-12', afterNodeId: 'HH24', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Ejemekwuru Junction Crossing' },
    { id: 'cx-13', afterNodeId: 'HH31', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Crossroads Market Crossing' },
    { id: 'cx-14', afterNodeId: 'HH33', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Agwa Rd. Crossing' },
    { id: 'cx-15', afterNodeId: 'HH34', boreLengthMeters: 10, pvcSpec: 'Ø110mm PVC 12m', roadCrossingLabel: 'Site T4275 Entry Crossing' },
  ],
  landmarks: [
    { id: 'lm-1', name: 'Cb Studio', category: 'commercial', nearNodeId: 'HH02', side: 'left' },
    { id: 'lm-2', name: 'Irete Market', category: 'market', nearNodeId: 'HH02', side: 'right' },
    { id: 'lm-3', name: 'Irete Market Shops', category: 'market', nearNodeId: 'HH03', side: 'left' },
    { id: 'lm-4', name: 'Flourish All Seasons', category: 'commercial', nearNodeId: 'HH03', side: 'right' },
    { id: 'lm-5', name: 'Magco', category: 'commercial', nearNodeId: 'HH04', side: 'right' },
    { id: 'lm-6', name: '7 Chris Oil & Gas', category: 'station', nearNodeId: 'HH06', side: 'right' },
    { id: 'lm-7', name: 'Govt. of Imo State Judiciary', category: 'government', nearNodeId: 'HH06', side: 'right' },
    { id: 'lm-8', name: 'The Orogwe Market', category: 'market', nearNodeId: 'HH07', side: 'left' },
    { id: 'lm-9', name: 'The Salvation Army Orogwe', category: 'church', nearNodeId: 'HH08', side: 'right' },
    { id: 'lm-10', name: 'Craziella Hotels & Suites', category: 'hotel', nearNodeId: 'HH09', side: 'left' },
    { id: 'lm-11', name: 'Sobaz Filling Station', category: 'station', nearNodeId: 'HH10', side: 'right' },
    { id: 'lm-12', name: 'Ohanaeze Bus Stop', category: 'commercial', nearNodeId: 'HH10', side: 'right' },
    { id: 'lm-13', name: 'Market Area', category: 'market', nearNodeId: 'HH11', side: 'left' },
    { id: 'lm-14', name: 'St. Kelvin Catholic Church Ogbaku', category: 'church', nearNodeId: 'HH11', side: 'left' },
    { id: 'lm-15', name: 'Secondary School', category: 'school', nearNodeId: 'HH12', side: 'right' },
    { id: 'lm-16', name: 'Eastcycles Interprices Nigeria', category: 'commercial', nearNodeId: 'HH17', side: 'left' },
    { id: 'lm-17', name: 'Ogbaku Timber Market', category: 'market', nearNodeId: 'HH18', side: 'left' },
    { id: 'lm-18', name: 'Toprate Energy Filling Station', category: 'station', nearNodeId: 'HH18', side: 'right' },
    { id: 'lm-19', name: 'Akah Farms Limited', category: 'farm', nearNodeId: 'HH20', side: 'left' },
    { id: 'lm-20', name: 'Rehoboth Garden', category: 'commercial', nearNodeId: 'HH21', side: 'right' },
    { id: 'lm-21', name: 'Saint Peter Primary School, Ojemekuru', category: 'school', nearNodeId: 'HH24', side: 'left' },
    { id: 'lm-22', name: 'Saint Mark Anglican Church', category: 'church', nearNodeId: 'HH25', side: 'left' },
    { id: 'lm-23', name: 'Obudi Agwa Dispensary', category: 'government', nearNodeId: 'HH30', side: 'right' },
    { id: 'lm-24', name: 'Crossroads Market', category: 'market', nearNodeId: 'HH31', side: 'left' },
    { id: 'lm-25', name: 'Ogborie Market Square', category: 'market', nearNodeId: 'HH33', side: 'left' },
    { id: 'lm-26', name: 'Kingdom Hall of Jehovah Witnesses', category: 'church', nearNodeId: 'HH35', side: 'right' },
  ],
  polyline: [
    [5.51946, 6.992061],
    [5.519262, 6.992086],
    [5.519455, 6.991197],
    [5.524876, 6.988055],
    [5.527875, 6.986602],
    [5.531085, 6.985423],
    [5.535498, 6.983639],
    [5.539883, 6.982116],
    [5.543934, 6.979982],
    [5.547288, 6.977059],
    [5.550367, 6.973647],
    [5.554296, 6.971665],
    [5.558756, 6.96945],
    [5.558829, 6.968987],
    [5.561065, 6.967823],
    [5.56124, 6.968131],
    [5.561404, 6.968093],
    [5.561259, 6.968173],
    [5.561558, 6.968416],
    [5.567233, 6.961629],
    [5.572137, 6.954181],
    [5.57655, 6.946427],
    [5.582954, 6.940167],
    [5.590127, 6.93511],
    [5.592888, 6.929839],
    [5.594722, 6.925834],
    [5.588321, 6.920003],
    [5.582521, 6.913342],
    [5.576317, 6.907161],
    [5.5742, 6.9035],
    [5.5701, 6.8975],
    [5.5648, 6.8919],
    [5.558396, 6.887869],
    [5.558268, 6.888064],
    [5.554006, 6.89428],
    [5.553687, 6.892751],
    [5.553542, 6.892777],
    [5.553484, 6.892796],
  ],
  qaIssues: [
    {
      id: 'qa-region',
      severity: 'critical',
      sheetRef: 'Sheet 1 / Sheet 3',
      category: 'Title Block',
      title: 'Cover sheet region mismatch (ASABA vs IMO)',
      description:
        'Cover page title prints "ASABA REGION", while the Google Earth HLD map (Sheet 3) and GPS coordinates (5.519°N, 6.992°E) place the route in IMO REGION.',
      suggestedFix: 'Standardize cover sheet header to "IMO REGION" across all sheets.',
      resolved: false,
      autoFixKey: 'fix-region',
    },
    {
      id: 'qa-coords',
      severity: 'critical',
      sheetRef: 'Sheet 1',
      category: 'Coordinates',
      title: 'Swapped N/E hemispheres & duplicated B-End coordinates on Cover Table',
      description:
        'Cover table swaps °E/°N labels (e.g. 5.519460° E) and duplicates latitude 5.561404 into T4243 longitude and T4275 latitude instead of actual site GPS (T4243: 5.561404°N, 6.968093°E; T4275: 5.553484°N, 6.892796°E).',
      suggestedFix: 'Populate cover table directly from verified site GPS coordinates with °N / °E hemispheres.',
      resolved: false,
      autoFixKey: 'fix-cover-coords',
    },
    {
      id: 'qa-duplicate-hh',
      severity: 'critical',
      sheetRef: 'Sheet 14',
      category: 'Numbering',
      title: 'Duplicate handhole IDs (HH26, HH27, HH28) repeated from Sheet 13',
      description:
        'Sheet 14 repeats labels HH26, HH27, and HH28 after Sheet 13 already ended at HH27, breaking sequential numbering before HH31 on Sheet 15.',
      suggestedFix: 'Re-index Sheet 14 handholes sequentially as HH28, HH29, and HH30.',
      resolved: false,
      autoFixKey: 'fix-duplicate-hh',
    },
    {
      id: 'qa-chainage',
      severity: 'warning',
      sheetRef: 'Sheet 8 & Sheet 12',
      category: 'Chainage',
      title: 'Stale cumulative chainage at HH13 (5,225m) and HH23 (10,773m)',
      description:
        'HH13 adds 31m after HH12 (5,225m) yet repeats 5,225m; HH23 adds 1,000m after HH22 (10,773m) yet repeats 10,773m.',
      suggestedFix: 'Recalculate cumulative chainage strictly as previous cumulative + interval meters.',
      resolved: false,
      autoFixKey: 'fix-chainage',
    },
    {
      id: 'qa-typos',
      severity: 'warning',
      sheetRef: 'Sheet 1',
      category: 'Typography',
      title: 'Cover table spelling typos ("Ogbaku Jumnction", "Pgnafu Market", "Routh Length")',
      description:
        'Three spelling errors appear in the Cover Sheet route summary table that can trigger MTN/Bayobab acceptance rejection.',
      suggestedFix: 'Correct to "Ogbaku Junction", "Ogbaku Market", and "Route Length (m)".',
      resolved: false,
      autoFixKey: 'fix-typos',
    },
    {
      id: 'qa-site-id',
      severity: 'info',
      sheetRef: 'Sheet 1 / Sheet 4 / Sheet 5',
      category: 'Title Block',
      title: 'Site A ID variance (IM0305 vs IM0301)',
      description:
        'Fibre code and Cable Distribution sheet reference IM0305, whereas Cover Table, Strip Map Sheet 5, and SLD label the A-End tower IM0301.',
      suggestedFix: 'Cross-verify site ID with MTN BOQ and unify A-End code to IM0301.',
      resolved: false,
      autoFixKey: 'fix-site-id',
    },
  ],
};

export function applyAutoFixToPackage(
  pkg: EngineeringPackage,
  autoFixKey: string
): EngineeringPackage {
  const next: EngineeringPackage = JSON.parse(JSON.stringify(pkg));

  if (autoFixKey === 'fix-region' || autoFixKey === 'fix-all') {
    next.meta.headerRegionOverride = undefined;
    next.meta.region = next.meta.region || 'IMO REGION';
  }

  if (autoFixKey === 'fix-cover-coords' || autoFixKey === 'fix-all') {
    next.routes = next.routes.map((r) => ({
      ...r,
      rawCoverOverrides: r.rawCoverOverrides
        ? {
            ...r.rawCoverOverrides,
            aEndLatDisplay: undefined,
            aEndLonDisplay: undefined,
            bEndLatDisplay: undefined,
            bEndLonDisplay: undefined,
          }
        : undefined,
    }));
  }

  if (autoFixKey === 'fix-typos' || autoFixKey === 'fix-all') {
    next.routes = next.routes.map((r) => ({
      ...r,
      routeName:
        r.routeName === 'Ogbaku Jumnction'
          ? 'Ogbaku Junction'
          : r.routeName === 'Pgnafu Market'
            ? 'Ogbaku Market'
            : r.routeName,
      routeId: r.routeId === 'Ogbafu Market' ? 'Ogbaku Market' : r.routeId,
      rawCoverOverrides: r.rawCoverOverrides
        ? { ...r.rawCoverOverrides, lengthHeaderTypo: undefined }
        : undefined,
    }));
  }

  if (autoFixKey === 'fix-duplicate-hh' || autoFixKey === 'fix-all') {
    const prefix = next.meta.nodePrefix || 'HH';
    next.nodes = next.nodes.map((n, idx) => ({
      ...n,
      id: `${prefix}${String(idx + 1).padStart(2, '0')}`,
      printedLabel: undefined,
    }));
  }

  if (autoFixKey === 'fix-chainage' || autoFixKey === 'fix-all') {
    let running = 0;
    next.nodes = next.nodes.map((n, idx) => {
      if (idx === 0) {
        running = n.intervalMeters;
      } else {
        running += n.intervalMeters;
      }
      return { ...n, cumulativeMeters: running };
    });
  }

  if (autoFixKey === 'fix-site-id' || autoFixKey === 'fix-all') {
    next.meta.fibreCode = next.meta.fibreCode.replace('IMO305', 'IM0301');
    next.sites = next.sites.map((s) =>
      s.siteId === 'IM0301' ? { ...s, displayCode: 'IM0301' } : s
    );
  }

  next.qaIssues = next.qaIssues.map((q) => {
    if (autoFixKey === 'fix-all' || q.autoFixKey === autoFixKey) {
      return { ...q, resolved: true };
    }
    return q;
  });

  next.updatedAt = new Date().toISOString();
  return next;
}
