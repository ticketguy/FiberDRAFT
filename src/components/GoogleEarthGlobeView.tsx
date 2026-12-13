import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import {
  Compass,
  Crosshair,
  ExternalLink,
  Eye,
  EyeOff,
  FileUp,
  FolderKanban,
  Globe2,
  Layers,
  MapPin,
  Minus,
  Move,
  Navigation,
  Network,
  NotebookPen,
  Plus,
  Route,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import {
  CrossingKind,
  EngineeringPackage,
  GlobeFieldNote,
  GlobeNoteCategory,
  LandmarkCategory,
  ParsedKmzData,
  RouteLandmark,
  SavedProjectRecord,
} from '../types/engineering';
import { REFERENCE_BLUEPRINTS } from '../data/referenceCorpus';
import { parseKmzOrKmlFile } from '../lib/kmzParser';

// Explicitly bind MapLibre GL v6 worker URL so Vite dev & production builds never fail to load the worker.
try {
  maplibregl.setWorkerUrl(maplibreWorkerUrl);
} catch {
  // Ignore if worker URL is already locked
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export type GlobeToolMode =
  | 'inspect'
  | 'add-note'
  | 'add-chamber'
  | 'add-crossing'
  | 'add-landmark'
  | 'move-asset';

type SelectedAssetRef =
  | { kind: 'site'; id: string }
  | { kind: 'node'; id: string }
  | { kind: 'crossing'; id: string }
  | { kind: 'landmark'; id: string }
  | { kind: 'note'; id: string }
  | {
      kind: 'kmz-feature';
      id: string;
      fileName: string;
      name: string;
      featureType: string;
      folderPath: string;
      description: string;
      lengthMeters?: number;
      lat: number;
      lon: number;
    };

interface DesignedNetworkLayer {
  id: string;
  label: string;
  fibreCode: string;
  region: string;
  isActive: boolean;
  polylines: [number, number][][]; // One or more [lon, lat] branches (full multi-route KMZ support)
  coordinates: [number, number][]; // Primary [lon, lat] path
  towers: Array<{
    id: string;
    siteId: string;
    role: string;
    lon: number;
    lat: number;
    networkLabel: string;
    isActive: boolean;
  }>;
  totalMeters: number;
}

interface GoogleEarthGlobeViewProps {
  pkg: EngineeringPackage;
  savedProjects?: SavedProjectRecord[];
  kmzOverlays?: ParsedKmzData[];
  onAddKmzOverlay?: (parsed: ParsedKmzData) => void;
  onRemoveKmzOverlay?: (fileName: string) => void;
  onBuildProjectFromKmz?: (parsed: ParsedKmzData) => void;
  onUpdatePackage: (nextPkg: EngineeringPackage, statusMsg?: string) => void;
  onJumpToStripSheet: (stripGroup: number) => void;
  onAddSuggestedLandmarks?: (suggestions: RouteLandmark[]) => void;
}

const NOTE_CATEGORIES: Array<{ value: GlobeNoteCategory; label: string }> = [
  { value: 'design_note', label: 'Design Note' },
  { value: 'obstacle', label: 'Field Obstacle' },
  { value: 'crossing', label: 'Road / Culvert Crossing' },
  { value: 'soil_rock', label: 'Soil / Rock / Trench' },
  { value: 'row_permit', label: 'ROW / Permit' },
  { value: 'tower_access', label: 'Tower / Site Access' },
];

const CROSSING_KINDS: Array<{ value: CrossingKind; label: string }> = [
  { value: 'THRUSTBORING', label: 'Thrustboring' },
  { value: 'ROAD_CROSSING', label: 'Road Crossing' },
  { value: 'CULVERT', label: 'Culvert (GI Pipe)' },
  { value: 'DRAINAGE', label: 'Drainage Crossing' },
];

const LANDMARK_CATEGORIES: Array<{ value: LandmarkCategory; label: string }> = [
  { value: 'commercial', label: 'Commercial / Building' },
  { value: 'market', label: 'Market' },
  { value: 'school', label: 'School / University' },
  { value: 'church', label: 'Church / Mosque' },
  { value: 'station', label: 'Filling Station' },
  { value: 'government', label: 'Government / Civic' },
  { value: 'building', label: 'Building / Residential' },
];

function extractNetworkPolylines(targetPkg: EngineeringPackage): [number, number][][] {
  if (targetPkg.routeGeometries && targetPkg.routeGeometries.length > 0) {
    const geomPaths = targetPkg.routeGeometries
      .map((g) =>
        (g.points || [])
          .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
          .map(([lat, lon]) => [lon, lat] as [number, number])
      )
      .filter((coords) => coords.length >= 2);
    if (geomPaths.length > 0) return geomPaths;
  }
  if (targetPkg.polyline && targetPkg.polyline.length >= 2) {
    const single = targetPkg.polyline
      .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
      .map(([lat, lon]) => [lon, lat] as [number, number]);
    if (single.length >= 2) return [single];
  }
  if (targetPkg.nodes.length >= 2) {
    const nodePath = targetPkg.nodes
      .filter((n) => Number.isFinite(n.lat) && Number.isFinite(n.lon))
      .map((n) => [n.lon, n.lat] as [number, number]);
    if (nodePath.length >= 2) return [nodePath];
  }
  const sitePath = targetPkg.sites
    .filter((s) => Number.isFinite(s.lat) && Number.isFinite(s.lon))
    .map((s) => [s.lon, s.lat] as [number, number]);
  return sitePath.length >= 2 ? [sitePath] : [];
}

function interpolateAlongPath(coords: [number, number][], t: number): [number, number] {
  if (coords.length === 0) return [0, 0];
  if (coords.length === 1) return coords[0];
  const clamped = ((t % 1) + 1) % 1;
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const dx = coords[i][0] - coords[i - 1][0];
    const dy = coords[i][1] - coords[i - 1][1];
    const len = Math.hypot(dx, dy);
    segLengths.push(len);
    total += len;
  }
  if (total <= 1e-9) return coords[0];
  let dist = clamped * total;
  for (let i = 0; i < segLengths.length; i++) {
    if (dist <= segLengths[i] || i === segLengths.length - 1) {
      const ratio = segLengths[i] > 1e-9 ? dist / segLengths[i] : 0;
      return [
        coords[i][0] + (coords[i + 1][0] - coords[i][0]) * ratio,
        coords[i][1] + (coords[i + 1][1] - coords[i][1]) * ratio,
      ];
    }
    dist -= segLengths[i];
  }
  return coords[coords.length - 1];
}

function zoomToEyeAltKm(zoom: number, lat: number): number {
  const earthCircumferenceKm = 40075.017;
  const clampedZoom = Math.max(0.5, zoom);
  const metersPerPixel =
    (earthCircumferenceKm * 1000 * Math.cos((lat * Math.PI) / 180)) /
    Math.pow(2, clampedZoom + 8);
  return Math.max(0.08, (metersPerPixel * 900) / 1000);
}

function formatEyeAlt(km: number): string {
  if (km >= 1000) return `${km.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} km`;
  if (km >= 10) return `${km.toFixed(1)} km`;
  if (km >= 1) return `${km.toFixed(2)} km`;
  return `${Math.round(km * 1000)} m`;
}

function findNearestNode(pkg: EngineeringPackage, lat: number, lon: number) {
  let nearest = pkg.nodes[0];
  let minDist = Infinity;
  for (const node of pkg.nodes) {
    const d = haversineMeters(lat, lon, node.lat, node.lon);
    if (d < minDist) {
      minDist = d;
      nearest = node;
    }
  }
  return { node: nearest, distanceMeters: Number.isFinite(minDist) ? Math.round(minDist) : 0 };
}

function nextChamberId(pkg: EngineeringPackage): string {
  const prefix = pkg.meta.nodePrefix || 'HH';
  const existingNums = pkg.nodes
    .map((n) => {
      const m = n.id.match(/(\d+)$/);
      return m ? Number(m[1]) : 0;
    })
    .filter((n) => Number.isFinite(n));
  const nextNum = (existingNums.length ? Math.max(...existingNums) : 0) + 1;
  return `${prefix}${String(nextNum).padStart(2, '0')}`;
}

export const GoogleEarthGlobeView: React.FC<GoogleEarthGlobeViewProps> = ({
  pkg,
  savedProjects = [],
  kmzOverlays = [],
  onAddKmzOverlay,
  onRemoveKmzOverlay,
  onBuildProjectFromKmz,
  onUpdatePackage,
  onJumpToStripSheet,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
  const kmzInputRef = useRef<HTMLInputElement | null>(null);
  const mapReadyRef = useRef(false);

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  // Interactive globe state
  const [activeTool, setActiveTool] = useState<GlobeToolMode>('inspect');
  const [showAllDesignedNetworks, setShowAllDesignedNetworks] = useState(true);
  const [showBordersAndLabels, setShowBordersAndLabels] = useState(true);
  const [isTilted3D, setIsTilted3D] = useState(false);
  const [showDrawer, setShowDrawer] = useState(true);
  const [drawerTab, setDrawerTab] = useState<'inspector' | 'notes' | 'networks'>('networks');
  const [selectedAsset, setSelectedAsset] = useState<SelectedAssetRef | null>(null);

  // Local fallback KMZ overlays if parent doesn't supply callbacks, plus per-file visibility & drag state
  const [localKmzOverlays, setLocalKmzOverlays] = useState<ParsedKmzData[]>([]);
  const [hiddenKmzNames, setHiddenKmzNames] = useState<Record<string, boolean>>({});
  const [isDraggingKmz, setIsDraggingKmz] = useState(false);
  const [kmzLoadError, setKmzLoadError] = useState<string | null>(null);
  const [isParsingKmz, setIsParsingKmz] = useState(false);

  const allKmzOverlays = useMemo(() => {
    const map = new Map<string, ParsedKmzData>();
    for (const k of kmzOverlays) map.set(k.fileName, k);
    for (const k of localKmzOverlays) {
      if (!map.has(k.fileName)) map.set(k.fileName, k);
    }
    return Array.from(map.values());
  }, [kmzOverlays, localKmzOverlays]);

  const visibleKmzOverlays = useMemo(
    () => allKmzOverlays.filter((k) => !hiddenKmzNames[k.fileName]),
    [allKmzOverlays, hiddenKmzNames]
  );

  // Pending note placement dialog state
  const [pendingNoteCoord, setPendingNoteCoord] = useState<{ lat: number; lon: number } | null>(
    null
  );
  const [noteTitleDraft, setNoteTitleDraft] = useState('');
  const [noteCategoryDraft, setNoteCategoryDraft] = useState<GlobeNoteCategory>('design_note');
  const [noteBodyDraft, setNoteBodyDraft] = useState('');

  // Camera HUD readout
  const [cameraHud, setCameraHud] = useState({
    lat: 6.45,
    lon: 7.45,
    zoom: 1.85,
    eyeAltKm: 19200,
    bearing: 0,
  });

  // Collect all tower-to-tower fiber networks (Active + Built-In Designed Originals + Saved Projects)
  const designedNetworks = useMemo<DesignedNetworkLayer[]>(() => {
    const list: DesignedNetworkLayer[] = [];
    const seen = new Set<string>();

    const addPkgLayer = (target: EngineeringPackage, isActive: boolean, labelOverride?: string) => {
      const key = isActive ? `active::${target.id}` : target.id;
      if (seen.has(key) || (!isActive && target.id === pkg.id)) return;
      seen.add(key);

      const polylines = extractNetworkPolylines(target);
      const coordinates = polylines[0] ?? [];
      if (polylines.length === 0 && target.sites.length === 0) return;

      const label =
        labelOverride || target.meta.fibreCode || target.meta.projectTitle || target.id;
      const totalMeters =
        target.kmzOriginalLengthMeters ??
        target.routes.reduce((sum, r) => sum + (r.lengthMeters || 0), 0);

      list.push({
        id: key,
        label,
        fibreCode: target.meta.fibreCode || target.meta.projectTitle,
        region: target.meta.region || 'OSP Corridor',
        isActive,
        polylines,
        coordinates,
        towers: target.sites.map((s) => ({
          id: `${key}::${s.siteId}`,
          siteId: s.siteId,
          role: s.role,
          lon: s.lon,
          lat: s.lat,
          networkLabel: label,
          isActive,
        })),
        totalMeters: Math.round(totalMeters),
      });
    };

    // 1. Active project (always highlighted)
    addPkgLayer(
      pkg,
      true,
      `${pkg.meta.fibreCode || pkg.meta.projectTitle}${pkg.sourceFileName ? ` · ${pkg.sourceFileName}` : ' (Active)'}`
    );

    // 2. All built-in already-designed fiber projects
    for (const bp of REFERENCE_BLUEPRINTS) {
      if (bp.loadablePackage) {
        addPkgLayer(bp.loadablePackage, false, bp.name);
      }
    }

    // 3. Any user-saved projects in local workspace
    for (const saved of savedProjects) {
      addPkgLayer(saved.pkg, false, saved.projectTitle);
    }

    return list;
  }, [pkg, savedProjects]);

  const visibleNetworks = useMemo(
    () =>
      showAllDesignedNetworks
        ? designedNetworks
        : designedNetworks.filter((n) => n.isActive),
    [designedNetworks, showAllDesignedNetworks]
  );

  // Refs so map event handlers always read freshest state without tearing down WebGL context
  const activeToolRef = useRef(activeTool);
  const selectedAssetRef = useRef(selectedAsset);
  const pkgRef = useRef(pkg);
  const onUpdatePackageRef = useRef(onUpdatePackage);
  const visibleNetworksRef = useRef(visibleNetworks);
  const visibleKmzRef = useRef(visibleKmzOverlays);

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);
  useEffect(() => {
    selectedAssetRef.current = selectedAsset;
  }, [selectedAsset]);
  useEffect(() => {
    pkgRef.current = pkg;
  }, [pkg]);
  useEffect(() => {
    onUpdatePackageRef.current = onUpdatePackage;
  }, [onUpdatePackage]);
  useEffect(() => {
    visibleNetworksRef.current = visibleNetworks;
  }, [visibleNetworks]);
  useEffect(() => {
    visibleKmzRef.current = visibleKmzOverlays;
  }, [visibleKmzOverlays]);

  // --- Fly camera helpers ---
  const flyToFullEarth = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setIsTilted3D(false);
    map.flyTo({
      center: [8.5, 7.5],
      zoom: 1.85,
      pitch: 0,
      bearing: 0,
      duration: 1400,
    });
  }, []);

  const flyToNetwork = useCallback(
    (network: DesignedNetworkLayer) => {
      const map = mapRef.current;
      if (!map) return;
      const pts: [number, number][] = [];
      for (const poly of network.polylines) {
        for (const pt of poly) pts.push(pt);
      }
      if (pts.length === 0) {
        for (const t of network.towers) pts.push([t.lon, t.lat]);
      }
      if (pts.length === 0) return;

      const bounds = new maplibregl.LngLatBounds(pts[0], pts[0]);
      for (const pt of pts) bounds.extend(pt);
      map.fitBounds(bounds, {
        padding: { top: 80, bottom: 80, left: 90, right: 360 },
        maxZoom: 15.2,
        duration: 1300,
        pitch: isTilted3D ? 48 : 20,
      });
    },
    [isTilted3D]
  );

  const flyToKmzOverlay = useCallback(
    (kmz: ParsedKmzData) => {
      const map = mapRef.current;
      if (!map) return;
      const pts: [number, number][] = [];
      for (const poly of kmz.polylines) {
        for (const [lat, lon] of poly.points) {
          if (Number.isFinite(lat) && Number.isFinite(lon)) pts.push([lon, lat]);
        }
      }
      for (const pm of kmz.placemarks) {
        if (Number.isFinite(pm.lat) && Number.isFinite(pm.lon)) pts.push([pm.lon, pm.lat]);
      }
      for (const c of kmz.crossings) {
        if (Number.isFinite(c.lat) && Number.isFinite(c.lon)) pts.push([c.lon, c.lat]);
      }
      if (pts.length === 0) return;

      const bounds = new maplibregl.LngLatBounds(pts[0], pts[0]);
      for (const pt of pts) bounds.extend(pt);
      map.fitBounds(bounds, {
        padding: { top: 80, bottom: 80, left: 90, right: 360 },
        maxZoom: 15.5,
        duration: 1400,
        pitch: isTilted3D ? 48 : 22,
      });
    },
    [isTilted3D]
  );

  const handleLoadKmzFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files).filter((f) => /\.(kmz|kml)$/i.test(f.name));
      if (list.length === 0) {
        setKmzLoadError('Please select a valid .kmz or .kml file.');
        return;
      }
      setKmzLoadError(null);
      setIsParsingKmz(true);
      try {
        let lastParsed: ParsedKmzData | null = null;
        for (const file of list) {
          const parsed = await parseKmzOrKmlFile(file);
          lastParsed = parsed;
          if (onAddKmzOverlay) {
            onAddKmzOverlay(parsed);
          } else {
            setLocalKmzOverlays((prev) => [
              parsed,
              ...prev.filter((k) => k.fileName !== parsed.fileName),
            ]);
          }
          setHiddenKmzNames((prev) => {
            const next = { ...prev };
            delete next[parsed.fileName];
            return next;
          });
        }
        setDrawerTab('networks');
        setShowDrawer(true);
        if (lastParsed) {
          // Fly straight to the newly loaded KMZ corridor on the 3D Earth!
          setTimeout(() => flyToKmzOverlay(lastParsed!), 150);
        }
      } catch (err) {
        setKmzLoadError(
          err instanceof Error ? err.message : 'Unable to parse KMZ/KML file.'
        );
      } finally {
        setIsParsingKmz(false);
      }
    },
    [flyToKmzOverlay, onAddKmzOverlay]
  );

  const flyToActiveRoute = useCallback(() => {
    const activeNet = designedNetworks.find((n) => n.isActive);
    if (activeNet) flyToNetwork(activeNet);
  }, [designedNetworks, flyToNetwork]);

  const flyToPoint = useCallback((lat: number, lon: number, zoom = 15.8) => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: [lon, lat],
      zoom,
      pitch: isTilted3D ? 50 : 25,
      duration: 1000,
    });
  }, [isTilted3D]);

  // --- Package Mutation Helpers for Globe Marking & Placement Editing ---
  const handleRelocateAsset = useCallback(
    (target: SelectedAssetRef, lat: number, lon: number) => {
      const current = pkgRef.current;
      const roundedLat = Number(lat.toFixed(6));
      const roundedLon = Number(lon.toFixed(6));
      const now = new Date().toISOString();

      if (target.kind === 'node') {
        const nextNodes = current.nodes.map((n) =>
          n.id === target.id
            ? {
                ...n,
                lat: roundedLat,
                lon: roundedLon,
                originalCoordinates: n.originalCoordinates ?? { lat: n.lat, lon: n.lon },
                assetStatus: n.verified ? n.assetStatus : ('surveyed' as const),
              }
            : n
        );
        onUpdatePackageRef.current(
          { ...current, nodes: nextNodes, updatedAt: now },
          `Repositioned chamber ${target.id} to ${roundedLat.toFixed(5)}, ${roundedLon.toFixed(5)}.`
        );
        return;
      }

      if (target.kind === 'site') {
        const nextSites = current.sites.map((s) =>
          s.siteId === target.id ? { ...s, lat: roundedLat, lon: roundedLon } : s
        );
        onUpdatePackageRef.current(
          { ...current, sites: nextSites, updatedAt: now },
          `Repositioned tower ${target.id} to ${roundedLat.toFixed(5)}, ${roundedLon.toFixed(5)}.`
        );
        return;
      }

      if (target.kind === 'crossing') {
        const { node } = findNearestNode(current, roundedLat, roundedLon);
        const nextCrossings = current.crossings.map((c) =>
          c.id === target.id
            ? {
                ...c,
                lat: roundedLat,
                lon: roundedLon,
                afterNodeId: node?.id || c.afterNodeId,
                source: 'user-edit' as const,
              }
            : c
        );
        onUpdatePackageRef.current(
          { ...current, crossings: nextCrossings, updatedAt: now },
          `Moved crossing marker to ${roundedLat.toFixed(5)}, ${roundedLon.toFixed(5)}.`
        );
        return;
      }

      if (target.kind === 'landmark') {
        const { node } = findNearestNode(current, roundedLat, roundedLon);
        const nextLandmarks = current.landmarks.map((l) =>
          l.id === target.id
            ? {
                ...l,
                lat: roundedLat,
                lon: roundedLon,
                nearNodeId: node?.id || l.nearNodeId,
                source: 'user-edit' as const,
                confirmed: true,
              }
            : l
        );
        onUpdatePackageRef.current(
          { ...current, landmarks: nextLandmarks, updatedAt: now },
          `Moved landmark marker to ${roundedLat.toFixed(5)}, ${roundedLon.toFixed(5)}.`
        );
        return;
      }

      if (target.kind === 'note') {
        const { node } = findNearestNode(current, roundedLat, roundedLon);
        const nextNotes = (current.globeNotes ?? []).map((note) =>
          note.id === target.id
            ? {
                ...note,
                lat: roundedLat,
                lon: roundedLon,
                nearNodeId: node?.id || note.nearNodeId,
                updatedAt: now,
              }
            : note
        );
        onUpdatePackageRef.current(
          { ...current, globeNotes: nextNotes, updatedAt: now },
          `Moved field note to ${roundedLat.toFixed(5)}, ${roundedLon.toFixed(5)}.`
        );
      }
    },
    []
  );

  const handleSavePendingNote = () => {
    if (!pendingNoteCoord) return;
    const title = noteTitleDraft.trim() || 'Field Observation';
    const body = noteBodyDraft.trim();
    const { node } = findNearestNode(pkg, pendingNoteCoord.lat, pendingNoteCoord.lon);
    const now = new Date().toISOString();
    const created: GlobeFieldNote = {
      id: `gn-${Date.now().toString(36)}`,
      title,
      body,
      category: noteCategoryDraft,
      lat: Number(pendingNoteCoord.lat.toFixed(6)),
      lon: Number(pendingNoteCoord.lon.toFixed(6)),
      nearNodeId: node?.id,
      createdAt: now,
      updatedAt: now,
      source: 'user-edit',
    };
    onUpdatePackage(
      {
        ...pkg,
        globeNotes: [created, ...(pkg.globeNotes ?? [])],
        updatedAt: now,
      },
      `Pinned globe field note "${created.title}" (${created.lat.toFixed(5)}, ${created.lon.toFixed(5)}).`
    );
    setPendingNoteCoord(null);
    setNoteTitleDraft('');
    setNoteBodyDraft('');
    setSelectedAsset({ kind: 'note', id: created.id });
    setDrawerTab('notes');
    setActiveTool('inspect');
  };

  // --- Build GeoJSON Sources for MapLibre Globe ---
  const geoJsonData = useMemo(() => {
    // 1. Fiber routes connecting towers (Active + Designed — supports multi-branch routeGeometries!)
    const fiberLinesFeatures = visibleNetworks.flatMap((n) =>
      n.polylines
        .filter((poly) => poly.length >= 2)
        .map((poly, branchIdx) => ({
          type: 'Feature' as const,
          properties: {
            kind: 'fiber-route',
            id: `${n.id}::branch-${branchIdx}`,
            label:
              n.polylines.length > 1
                ? `${n.label} (Leg ${branchIdx + 1})`
                : n.label,
            fibreCode: n.fibreCode,
            totalKm: (n.totalMeters / 1000).toFixed(2),
            isActive: n.isActive ? 1 : 0,
          },
          geometry: {
            type: 'LineString' as const,
            coordinates: poly,
          },
        }))
    );

    // 1B. Traced Roads (from active KMZ Roads folder + loaded KMZ overlays)
    const tracedRoadFeatures = [
      ...(pkg.tracedRoads ?? []).map((r, idx) => ({
        name: r.name || `Road ${idx + 1}`,
        fileName: pkg.sourceFileName || pkg.meta.projectTitle,
        points: r.points,
      })),
      ...visibleKmzOverlays.flatMap((k) =>
        k.roads.map((r, idx) => ({
          name: r.name || `KMZ Road ${idx + 1}`,
          fileName: k.fileName,
          points: r.points,
        }))
      ),
    ]
      .map((road, idx) => {
        const coords = (road.points || [])
          .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
          .map(([lat, lon]) => [lon, lat] as [number, number]);
        if (coords.length < 2) return null;
        return {
          type: 'Feature' as const,
          properties: {
            kind: 'traced-road',
            id: `road-${idx}`,
            label: road.name,
            fileName: road.fileName,
          },
          geometry: {
            type: 'LineString' as const,
            coordinates: coords,
          },
        };
      })
      .filter((f): f is NonNullable<typeof f> => f !== null);

    // 1C. Loaded KMZ / KML Overlay Polylines (All routes/branches inside loaded KMZ files)
    const kmzLineFeatures = visibleKmzOverlays.flatMap((kmz) =>
      kmz.polylines
        .map((poly, idx) => {
          const coords = poly.points
            .filter((pt) => Number.isFinite(pt[0]) && Number.isFinite(pt[1]))
            .map(([lat, lon]) => [lon, lat] as [number, number]);
          if (coords.length < 2) return null;
          return {
            type: 'Feature' as const,
            properties: {
              kind: 'kmz-line',
              id: `kmz-line::${kmz.fileName}::${poly.id || idx}`,
              fileName: kmz.fileName,
              label: poly.name || `${kmz.documentName} Route ${idx + 1}`,
              folderPath: (poly.folderPath || []).join(' / ') || poly.folderName || 'KMZ Route',
              description: poly.description || '',
              lengthMeters: Math.round(poly.lengthMeters || 0),
              featureType: 'KMZ Route',
            },
            geometry: {
              type: 'LineString' as const,
              coordinates: coords,
            },
          };
        })
        .filter((f): f is NonNullable<typeof f> => f !== null)
    );

    // 1D. Loaded KMZ / KML Overlay Placemarks & Crossings (Sites, Manholes, Crossings, Landmarks)
    const kmzPointFeatures = visibleKmzOverlays.flatMap((kmz) => {
      const pmFeatures = kmz.placemarks
        .filter((pm) => Number.isFinite(pm.lat) && Number.isFinite(pm.lon))
        .map((pm, idx) => ({
          type: 'Feature' as const,
          properties: {
            kind: 'kmz-point',
            id: `kmz-pm::${kmz.fileName}::${idx}`,
            fileName: kmz.fileName,
            label: pm.name || `Placemark ${idx + 1}`,
            inferredType: pm.inferredType,
            featureType: `KMZ ${pm.inferredType.toUpperCase()}`,
            folderPath: (pm.folderPath || []).join(' / ') || pm.folderName || 'KMZ Placemarks',
            description: pm.description || '',
            selected:
              selectedAsset?.kind === 'kmz-feature' &&
              selectedAsset.id === `kmz-pm::${kmz.fileName}::${idx}`
                ? 1
                : 0,
          },
          geometry: {
            type: 'Point' as const,
            coordinates: [pm.lon, pm.lat],
          },
        }));

      const cxFeatures = kmz.crossings
        .filter((cx) => Number.isFinite(cx.lat) && Number.isFinite(cx.lon))
        .map((cx, idx) => ({
          type: 'Feature' as const,
          properties: {
            kind: 'kmz-point',
            id: `kmz-cx::${kmz.fileName}::${idx}`,
            fileName: kmz.fileName,
            label: cx.name || `Crossing (${cx.lengthMeters}m)`,
            inferredType: 'crossing',
            featureType: `KMZ CROSSING (${cx.method})`,
            folderPath: (cx.folderPath || []).join(' / ') || cx.folderName || 'Crossings',
            description: cx.description || `${cx.lengthMeters}m · ${cx.sleeve}`,
            lengthMeters: cx.lengthMeters,
            selected:
              selectedAsset?.kind === 'kmz-feature' &&
              selectedAsset.id === `kmz-cx::${kmz.fileName}::${idx}`
                ? 1
                : 0,
          },
          geometry: {
            type: 'Point' as const,
            coordinates: [cx.lon, cx.lat],
          },
        }));

      return [...pmFeatures, ...cxFeatures];
    });

    // 2. Telecom Towers across visible designed networks
    const towerFeatures = visibleNetworks.flatMap((n) =>
      n.towers.map((t) => ({
        type: 'Feature' as const,
        properties: {
          kind: 'site',
          id: t.siteId,
          label: `Tower ${t.siteId} (${t.role})`,
          siteId: t.siteId,
          role: t.role,
          networkLabel: t.networkLabel,
          isActive: t.isActive ? 1 : 0,
          selected:
            t.isActive && selectedAsset?.kind === 'site' && selectedAsset.id === t.siteId ? 1 : 0,
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [t.lon, t.lat],
        },
      }))
    );

    // 3. Active Project Chambers (Handholes / Manholes / Joint Boxes)
    const nodeFeatures = pkg.nodes
      .filter((n) => Number.isFinite(n.lat) && Number.isFinite(n.lon))
      .map((n) => ({
        type: 'Feature' as const,
        properties: {
          kind: 'node',
          id: n.id,
          label: n.isJointBox ? `${n.id} (${n.jointCode || 'JO'})` : n.id,
          roadName: n.roadName,
          chainage: n.cumulativeMeters,
          isJointBox: n.isJointBox ? 1 : 0,
          selected: selectedAsset?.kind === 'node' && selectedAsset.id === n.id ? 1 : 0,
        },
        geometry: {
          type: 'Point' as const,
          coordinates: [n.lon, n.lat],
        },
      }));

    // 4. Active Project Crossings (use explicit lat/lon if present, otherwise nearest afterNodeId)
    const nodeMap = new Map(pkg.nodes.map((n) => [n.id, n]));
    const crossingFeatures = pkg.crossings
      .map((c) => {
        const anchor = nodeMap.get(c.afterNodeId);
        const lat = Number.isFinite(c.lat) ? c.lat! : anchor?.lat;
        const lon = Number.isFinite(c.lon) ? c.lon! : anchor?.lon;
        if (lat === undefined || lon === undefined) return null;
        return {
          type: 'Feature' as const,
          properties: {
            kind: 'crossing',
            id: c.id,
            label: `${c.crossingKind || 'CROSSING'} (${c.boreLengthMeters}m) · ${c.roadCrossingLabel || c.afterNodeId}`,
            selected: selectedAsset?.kind === 'crossing' && selectedAsset.id === c.id ? 1 : 0,
          },
          geometry: {
            type: 'Point' as const,
            coordinates: [lon, lat],
          },
        };
      })
      .filter((f): f is NonNullable<typeof f> => f !== null);

    // 5. Active Project Landmarks
    const landmarkFeatures = pkg.landmarks
      .filter((l) => l.source !== 'suggested')
      .map((l) => {
        const anchor = nodeMap.get(l.nearNodeId);
        const lat = Number.isFinite(l.lat) ? l.lat! : anchor?.lat;
        const lon = Number.isFinite(l.lon) ? l.lon! : anchor?.lon;
        if (lat === undefined || lon === undefined) return null;
        return {
          type: 'Feature' as const,
          properties: {
            kind: 'landmark',
            id: l.id,
            label: l.name,
            selected: selectedAsset?.kind === 'landmark' && selectedAsset.id === l.id ? 1 : 0,
          },
          geometry: {
            type: 'Point' as const,
            coordinates: [lon, lat],
          },
        };
      })
      .filter((f): f is NonNullable<typeof f> => f !== null);

    // 6. Globe Field Notes
    const noteFeatures = (pkg.globeNotes ?? []).map((note) => ({
      type: 'Feature' as const,
      properties: {
        kind: 'note',
        id: note.id,
        label: note.title,
        category: note.category,
        selected: selectedAsset?.kind === 'note' && selectedAsset.id === note.id ? 1 : 0,
      },
      geometry: {
        type: 'Point' as const,
        coordinates: [note.lon, note.lat],
      },
    }));

    return {
      fiberLines: { type: 'FeatureCollection' as const, features: fiberLinesFeatures },
      tracedRoads: { type: 'FeatureCollection' as const, features: tracedRoadFeatures },
      kmzLines: { type: 'FeatureCollection' as const, features: kmzLineFeatures },
      kmzPoints: { type: 'FeatureCollection' as const, features: kmzPointFeatures },
      towers: { type: 'FeatureCollection' as const, features: towerFeatures },
      nodes: { type: 'FeatureCollection' as const, features: nodeFeatures },
      crossings: { type: 'FeatureCollection' as const, features: crossingFeatures },
      landmarks: { type: 'FeatureCollection' as const, features: landmarkFeatures },
      notes: { type: 'FeatureCollection' as const, features: noteFeatures },
    };
  }, [pkg, visibleNetworks, visibleKmzOverlays, selectedAsset]);

  // --- Initialize Full 3D Earth Globe (MapLibre GL v6 native globe projection) ---
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container,
        center: [8.5, 7.5],
        zoom: 1.85,
        pitch: 0,
        bearing: 0,
        maxZoom: 19,
        minZoom: 0.7,
        attributionControl: false,
        style: {
          version: 8,
          projection: { type: 'globe' },
          sources: {
            'esri-satellite': {
              type: 'raster',
              tiles: [
                'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
              ],
              tileSize: 256,
              maxzoom: 19,
              attribution: 'Esri, Maxar, Earthstar Geographics',
            },
            'esri-borders-labels': {
              type: 'raster',
              tiles: [
                'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
              ],
              tileSize: 256,
              maxzoom: 19,
            },
          },
          layers: [
            {
              id: 'satellite-base',
              type: 'raster',
              source: 'esri-satellite',
              paint: {
                'raster-saturation': 0.08,
                'raster-contrast': 0.06,
              },
            },
            {
              id: 'borders-labels-overlay',
              type: 'raster',
              source: 'esri-borders-labels',
              paint: {
                'raster-opacity': 0.85,
              },
            },
          ],
        },
      });
    } catch (err) {
      setMapError(
        err instanceof Error ? err.message : 'WebGL 3D globe could not initialize in this browser.'
      );
      return;
    }

    mapRef.current = map;

    const hoverPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 12,
      className: 'globe-hover-popup',
    });
    hoverPopupRef.current = hoverPopup;

    map.on('error', (evt) => {
      // Surface fatal worker/WebGL init errors without breaking on occasional satellite tile timeouts
      const msg = evt?.error instanceof Error ? evt.error.message : '';
      if (msg && /worker|webgl/i.test(msg)) {
        setMapError(msg);
      }
    });

    map.on('style.load', () => {
      try {
        map.setProjection({ type: 'globe' });
      } catch {
        // Already configured via style.projection
      }
      try {
        map.setSky({
          'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 5, 1, 7, 0],
        });
      } catch {
        // Optional atmosphere styling
      }
    });

    map.on('load', () => {
      const emptyCollection = { type: 'FeatureCollection' as const, features: [] };

      map.addSource('traced-roads', { type: 'geojson', data: emptyCollection });
      map.addSource('fiber-lines', { type: 'geojson', data: emptyCollection });
      map.addSource('kmz-lines', { type: 'geojson', data: emptyCollection });
      map.addSource('fiber-pulses', { type: 'geojson', data: emptyCollection });
      map.addSource('kmz-points', { type: 'geojson', data: emptyCollection });
      map.addSource('towers', { type: 'geojson', data: emptyCollection });
      map.addSource('chambers', { type: 'geojson', data: emptyCollection });
      map.addSource('crossings', { type: 'geojson', data: emptyCollection });
      map.addSource('landmarks', { type: 'geojson', data: emptyCollection });
      map.addSource('field-notes', { type: 'geojson', data: emptyCollection });

      // Traced Roads from KMZ Roads folder
      map.addLayer({
        id: 'traced-roads-line',
        type: 'line',
        source: 'traced-roads',
        minzoom: 8,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#cbd5e1',
          'line-width': 2.2,
          'line-dasharray': [2.5, 2],
          'line-opacity': 0.72,
        },
      });

      // Glowing fiber cable halo
      map.addLayer({
        id: 'fiber-lines-glow',
        type: 'line',
        source: 'fiber-lines',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['case', ['==', ['get', 'isActive'], 1], '#38bdf8', '#10b981'],
          'line-width': ['case', ['==', ['get', 'isActive'], 1], 10, 6],
          'line-blur': 6,
          'line-opacity': ['case', ['==', ['get', 'isActive'], 1], 0.5, 0.35],
        },
      });

      // Core fiber cable trunk connecting towers
      map.addLayer({
        id: 'fiber-lines-core',
        type: 'line',
        source: 'fiber-lines',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['case', ['==', ['get', 'isActive'], 1], '#22d3ee', '#34d399'],
          'line-width': ['case', ['==', ['get', 'isActive'], 1], 3.4, 2.2],
          'line-opacity': 0.95,
        },
      });

      // Loaded KMZ / KML Overlay Routes (bright magenta-gold so uploaded KMZ files pop unmistakably!)
      map.addLayer({
        id: 'kmz-lines-glow',
        type: 'line',
        source: 'kmz-lines',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#f472b6',
          'line-width': 11,
          'line-blur': 6,
          'line-opacity': 0.52,
        },
      });

      map.addLayer({
        id: 'kmz-lines-core',
        type: 'line',
        source: 'kmz-lines',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#fbbf24',
          'line-width': 3.6,
          'line-opacity': 0.98,
        },
      });

      // Default optical light pulses animating smoothly along tower-to-tower & KMZ fiber lines
      map.addLayer({
        id: 'fiber-pulses-halo',
        type: 'circle',
        source: 'fiber-pulses',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'isKmz'], 1], 9.5, ['==', ['get', 'isActive'], 1], 9, 6],
          'circle-color': ['case', ['==', ['get', 'isKmz'], 1], '#fde047', ['==', ['get', 'isActive'], 1], '#7dd3fc', '#6ee7b7'],
          'circle-blur': 0.85,
          'circle-opacity': 0.88,
        },
      });

      map.addLayer({
        id: 'fiber-pulses-dot',
        type: 'circle',
        source: 'fiber-pulses',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'isKmz'], 1], 3.6, ['==', ['get', 'isActive'], 1], 3.4, 2.5],
          'circle-color': '#ffffff',
          'circle-opacity': 1,
        },
      });

      // Loaded KMZ / KML Overlay Placemarks & Crossings (visible from regional altitude!)
      map.addLayer({
        id: 'kmz-points-circle',
        type: 'circle',
        source: 'kmz-points',
        minzoom: 4,
        paint: {
          'circle-radius': [
            'case',
            ['==', ['get', 'selected'], 1],
            9,
            ['==', ['get', 'inferredType'], 'site'],
            6.8,
            ['==', ['get', 'inferredType'], 'crossing'],
            6.2,
            5.2,
          ],
          'circle-color': [
            'match',
            ['get', 'inferredType'],
            'site',
            '#fb923c',
            'manhole',
            '#38bdf8',
            'crossing',
            '#fb7185',
            '#e879f9',
          ],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2.6, 1.6],
        },
      });

      // Active project chambers (Handholes / Manholes / Joint Boxes)
      map.addLayer({
        id: 'chambers-circle',
        type: 'circle',
        source: 'chambers',
        minzoom: 5,
        paint: {
          'circle-radius': [
            'case',
            ['==', ['get', 'selected'], 1],
            8,
            ['==', ['get', 'isJointBox'], 1],
            6.5,
            4.8,
          ],
          'circle-color': ['case', ['==', ['get', 'isJointBox'], 1], '#f59e0b', '#0ea5e9'],
          'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], '#ffffff', '#000000'],
          'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 2.5, 1.5],
        },
      });

      // Crossings (Thrustboring / Road / Culvert / Drainage)
      map.addLayer({
        id: 'crossings-circle',
        type: 'circle',
        source: 'crossings',
        minzoom: 5,
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 8.5, 6],
          'circle-color': '#f43f5e',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.8,
        },
      });

      // Verified Landmarks
      map.addLayer({
        id: 'landmarks-circle',
        type: 'circle',
        source: 'landmarks',
        minzoom: 6,
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 8, 5.5],
          'circle-color': '#a855f7',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.6,
        },
      });

      // Field Notes (Visible from high altitude too so observations are never lost!)
      map.addLayer({
        id: 'field-notes-halo',
        type: 'circle',
        source: 'field-notes',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 13, 10],
          'circle-color': '#facc15',
          'circle-opacity': 0.28,
        },
      });

      map.addLayer({
        id: 'field-notes-dot',
        type: 'circle',
        source: 'field-notes',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'selected'], 1], 8, 6.2],
          'circle-color': '#eab308',
          'circle-stroke-color': '#000000',
          'circle-stroke-width': 2,
        },
      });

      // Telecom Towers (visible even from full-Earth view!)
      map.addLayer({
        id: 'towers-halo',
        type: 'circle',
        source: 'towers',
        paint: {
          'circle-radius': ['case', ['==', ['get', 'isActive'], 1], 12, 8],
          'circle-color': ['case', ['==', ['get', 'isActive'], 1], '#38bdf8', '#34d399'],
          'circle-opacity': 0.25,
        },
      });

      map.addLayer({
        id: 'towers-circle',
        type: 'circle',
        source: 'towers',
        paint: {
          'circle-radius': [
            'case',
            ['==', ['get', 'selected'], 1],
            8.5,
            ['==', ['get', 'isActive'], 1],
            6.5,
            4.8,
          ],
          'circle-color': ['case', ['==', ['get', 'isActive'], 1], '#f97316', '#10b981'],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 2,
        },
      });

      mapReadyRef.current = true;
      setMapReady(true);
    });

    // Camera + cursor HUD tracking + clean hover callout tooltip
    const updateCameraHud = () => {
      const center = map.getCenter();
      const z = map.getZoom();
      setCameraHud((prev) => ({
        ...prev,
        zoom: Number(z.toFixed(2)),
        eyeAltKm: zoomToEyeAltKm(z, center.lat),
        bearing: Math.round(map.getBearing()),
      }));
    };

    const escapeHtml = (s: string) =>
      s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

    map.on('move', updateCameraHud);
    map.on('mousemove', (e: maplibregl.MapMouseEvent) => {
      setCameraHud((prev) => ({
        ...prev,
        lat: Number(e.lngLat.lat.toFixed(6)),
        lon: Number(e.lngLat.lng.toFixed(6)),
      }));

      if (!mapReadyRef.current) return;
      const hoverLayers = [
        'field-notes-dot',
        'kmz-points-circle',
        'towers-circle',
        'chambers-circle',
        'crossings-circle',
        'landmarks-circle',
        'kmz-lines-core',
        'fiber-lines-core',
      ].filter((id) => Boolean(map.getLayer(id)));

      const hits = map.queryRenderedFeatures(e.point, { layers: hoverLayers });
      if (hits.length > 0 && activeToolRef.current === 'inspect') {
        const props = hits[0].properties as Record<string, unknown>;
        const title = String(props.label || props.id || 'Fiber Asset');
        const sub =
          props.kind === 'kmz-line'
            ? `KMZ · ${String(props.fileName || '')} (${((Number(props.lengthMeters) || 0) / 1000).toFixed(2)} km)`
            : props.kind === 'kmz-point'
              ? `${String(props.featureType || 'KMZ')} · ${String(props.folderPath || '')}`
              : props.kind === 'fiber-route'
                ? `${String(props.totalKm || '0')} km fiber corridor`
                : props.kind === 'node'
                  ? `${String(props.roadName || 'Corridor')} · Ch ${Number(props.chainage || 0)}m`
                  : props.kind === 'site'
                    ? `${String(props.networkLabel || 'Tower Site')}`
                    : String(props.kind || '');

        hoverPopup
          .setLngLat(e.lngLat)
          .setHTML(
            `<div style="font-weight:700;color:#ffffff">${escapeHtml(title)}</div>` +
              (sub
                ? `<div style="font-size:10px;color:#a3a3a3;margin-top:2px">${escapeHtml(sub)}</div>`
                : '')
          )
          .addTo(map);
      } else {
        hoverPopup.remove();
      }
    });

    map.on('mouseout', () => {
      hoverPopup.remove();
    });

    // Interactive click handler for Inspect, Add Note, Mark Chamber, Mark Crossing, Mark Landmark, Move Asset
    map.on('click', (e: maplibregl.MapMouseEvent) => {
      const tool = activeToolRef.current;
      const currentPkg = pkgRef.current;
      const clickLat = Number(e.lngLat.lat.toFixed(6));
      const clickLon = Number(e.lngLat.lng.toFixed(6));

      // Check clickable feature layers first when inspecting or picking an asset to move
      const interactiveLayers = [
        'field-notes-dot',
        'kmz-points-circle',
        'towers-circle',
        'chambers-circle',
        'crossings-circle',
        'landmarks-circle',
        'kmz-lines-core',
      ].filter((id) => Boolean(map.getLayer(id)));

      const hitFeatures = map.queryRenderedFeatures(e.point, { layers: interactiveLayers });

      if (tool === 'inspect') {
        if (hitFeatures.length > 0) {
          const props = hitFeatures[0].properties as Record<string, unknown>;
          const kind = String(props.kind || '');
          const id = String(props.id || '');
          if (kind === 'kmz-point' || kind === 'kmz-line') {
            setSelectedAsset({
              kind: 'kmz-feature',
              id,
              fileName: String(props.fileName || 'Uploaded KMZ'),
              name: String(props.label || id),
              featureType: String(props.featureType || 'KMZ Feature'),
              folderPath: String(props.folderPath || 'KMZ'),
              description: String(props.description || ''),
              lengthMeters: props.lengthMeters ? Number(props.lengthMeters) : undefined,
              lat: clickLat,
              lon: clickLon,
            });
            setDrawerTab('inspector');
            setShowDrawer(true);
            return;
          }
          // Only select active project sites or any active project asset
          if (kind === 'site' && Number(props.isActive) !== 1) {
            return;
          }
          if (
            kind === 'site' ||
            kind === 'node' ||
            kind === 'crossing' ||
            kind === 'landmark' ||
            kind === 'note'
          ) {
            setSelectedAsset({ kind, id });
            setDrawerTab(kind === 'note' ? 'notes' : 'inspector');
            setShowDrawer(true);
          }
        }
        return;
      }

      if (tool === 'move-asset') {
        // If user clicked directly on an active asset and nothing is selected yet, select it first
        if (!selectedAssetRef.current && hitFeatures.length > 0) {
          const props = hitFeatures[0].properties as Record<string, unknown>;
          const kind = String(props.kind || '');
          const id = String(props.id || '');
          if (
            (kind === 'site' && Number(props.isActive) === 1) ||
            kind === 'node' ||
            kind === 'crossing' ||
            kind === 'landmark' ||
            kind === 'note'
          ) {
            setSelectedAsset({
              kind: kind as 'site' | 'node' | 'crossing' | 'landmark' | 'note',
              id,
            });
            setDrawerTab('inspector');
            setShowDrawer(true);
            return;
          }
        }
        if (selectedAssetRef.current && selectedAssetRef.current.kind !== 'kmz-feature') {
          handleRelocateAsset(selectedAssetRef.current, clickLat, clickLon);
        }
        return;
      }

      if (tool === 'add-note') {
        setPendingNoteCoord({ lat: clickLat, lon: clickLon });
        setNoteTitleDraft('');
        setNoteBodyDraft('');
        setDrawerTab('notes');
        setShowDrawer(true);
        return;
      }

      if (tool === 'add-chamber') {
        const newId = nextChamberId(currentPkg);
        const { node: nearest, distanceMeters } = findNearestNode(currentPkg, clickLat, clickLon);
        const lastNode = currentPkg.nodes[currentPkg.nodes.length - 1];
        const intervalMeters = Math.max(10, distanceMeters || 480);
        const cumulativeMeters = (lastNode?.cumulativeMeters || 0) + intervalMeters;
        const prefix = currentPkg.meta.nodePrefix || 'HH';

        const createdNode = {
          id: newId,
          intervalMeters,
          cumulativeMeters,
          lat: clickLat,
          lon: clickLon,
          isJointBox: false,
          roadName: nearest?.roadName || 'Globe Marked Corridor',
          sheetGroup: nearest?.sheetGroup || 1,
          nodeType: prefix === 'MH' ? ('MANHOLE' as const) : ('HANDHOLE' as const),
          verified: false,
          assetStatus: 'proposed' as const,
        };

        onUpdatePackageRef.current(
          {
            ...currentPkg,
            nodes: [...currentPkg.nodes, createdNode],
            updatedAt: new Date().toISOString(),
          },
          `Marked new chamber ${newId} on globe (${clickLat.toFixed(5)}, ${clickLon.toFixed(5)}).`
        );
        setSelectedAsset({ kind: 'node', id: newId });
        setDrawerTab('inspector');
        setShowDrawer(true);
        setActiveTool('inspect');
        return;
      }

      if (tool === 'add-crossing') {
        const { node: nearest } = findNearestNode(currentPkg, clickLat, clickLon);
        const newId = `cx-globe-${Date.now().toString(36)}`;
        const createdCrossing = {
          id: newId,
          afterNodeId: nearest?.id || currentPkg.nodes[0]?.id || 'HH01',
          boreLengthMeters: 12,
          pvcSpec: 'Ø110mm PVC / HDPE Sleeve',
          roadCrossingLabel: 'Globe Marked Crossing',
          crossingKind: 'ROAD_CROSSING' as CrossingKind,
          lat: clickLat,
          lon: clickLon,
          source: 'user-edit' as const,
        };
        onUpdatePackageRef.current(
          {
            ...currentPkg,
            crossings: [...currentPkg.crossings, createdCrossing],
            updatedAt: new Date().toISOString(),
          },
          `Marked crossing near ${createdCrossing.afterNodeId} (${clickLat.toFixed(5)}, ${clickLon.toFixed(5)}).`
        );
        setSelectedAsset({ kind: 'crossing', id: newId });
        setDrawerTab('inspector');
        setShowDrawer(true);
        setActiveTool('inspect');
        return;
      }

      if (tool === 'add-landmark') {
        const { node: nearest } = findNearestNode(currentPkg, clickLat, clickLon);
        const newId = `lm-globe-${Date.now().toString(36)}`;
        const createdLandmark: RouteLandmark = {
          id: newId,
          name: 'Field Landmark',
          category: 'commercial',
          nearNodeId: nearest?.id || currentPkg.nodes[0]?.id || 'HH01',
          side: 'left',
          lat: clickLat,
          lon: clickLon,
          source: 'user-edit',
          confirmed: true,
        };
        onUpdatePackageRef.current(
          {
            ...currentPkg,
            landmarks: [...currentPkg.landmarks, createdLandmark],
            updatedAt: new Date().toISOString(),
          },
          `Pinned landmark near ${createdLandmark.nearNodeId} (${clickLat.toFixed(5)}, ${clickLon.toFixed(5)}).`
        );
        setSelectedAsset({ kind: 'landmark', id: newId });
        setDrawerTab('inspector');
        setShowDrawer(true);
        setActiveTool('inspect');
      }
    });

    const resizeObserver = new ResizeObserver(() => {
      map.resize();
    });
    resizeObserver.observe(container);

    return () => {
      hoverPopup.remove();
      hoverPopupRef.current = null;
      resizeObserver.disconnect();
      mapReadyRef.current = false;
      setMapReady(false);
      map.remove();
      mapRef.current = null;
    };
  }, [handleRelocateAsset]);

  // --- Sync GeoJSON Layers whenever package, KMZ overlays, visibility, or selection changes ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    const setData = (sourceId: string, data: unknown) => {
      const src = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data as GeoJSON.FeatureCollection);
    };

    setData('traced-roads', geoJsonData.tracedRoads);
    setData('fiber-lines', geoJsonData.fiberLines);
    setData('kmz-lines', geoJsonData.kmzLines);
    setData('kmz-points', geoJsonData.kmzPoints);
    setData('towers', geoJsonData.towers);
    setData('chambers', geoJsonData.nodes);
    setData('crossings', geoJsonData.crossings);
    setData('landmarks', geoJsonData.landmarks);
    setData('field-notes', geoJsonData.notes);
  }, [geoJsonData, mapReady]);

  // --- Toggle Borders & Labels Overlay ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (map.getLayer('borders-labels-overlay')) {
      map.setLayoutProperty(
        'borders-labels-overlay',
        'visibility',
        showBordersAndLabels ? 'visible' : 'none'
      );
    }
  }, [showBordersAndLabels, mapReady]);

  // --- Always-On Optical Fiber Pulse Animation Along Tower-to-Tower & KMZ Lines (No Simulation Controls!) ---
  useEffect(() => {
    if (!mapReady) return;
    let rafId = 0;
    let lastFrameTime = 0;

    const animatePulses = (nowMs: number) => {
      rafId = requestAnimationFrame(animatePulses);
      // Throttle smooth updates to ~30fps to keep WebGL crisp and battery-friendly
      if (nowMs - lastFrameTime < 33) return;
      lastFrameTime = nowMs;

      const map = mapRef.current;
      if (!map || !mapReadyRef.current) return;
      const pulseSource = map.getSource('fiber-pulses') as maplibregl.GeoJSONSource | undefined;
      if (!pulseSource) return;

      const networks = visibleNetworksRef.current;
      const kmzList = visibleKmzRef.current;
      const tBase = (nowMs % 7000) / 7000;
      const features: GeoJSON.Feature<GeoJSON.Point>[] = [];

      for (let nIdx = 0; nIdx < networks.length; nIdx++) {
        const net = networks[nIdx];
        for (let bIdx = 0; bIdx < net.polylines.length; bIdx++) {
          const poly = net.polylines[bIdx];
          if (poly.length < 2) continue;
          const pulseCount = net.isActive ? 3 : 2;
          for (let p = 0; p < pulseCount; p++) {
            const phase = (tBase + p / pulseCount + (nIdx + bIdx) * 0.17) % 1;
            const pt = interpolateAlongPath(poly, phase);
            features.push({
              type: 'Feature',
              properties: {
                isActive: net.isActive ? 1 : 0,
                isKmz: 0,
              },
              geometry: {
                type: 'Point',
                coordinates: pt,
              },
            });
          }
        }
      }

      // Animate golden optical light pulses along every loaded KMZ overlay route too!
      for (let kIdx = 0; kIdx < kmzList.length; kIdx++) {
        const kmz = kmzList[kIdx];
        for (let rIdx = 0; rIdx < kmz.polylines.length; rIdx++) {
          const rawPts = kmz.polylines[rIdx].points;
          if (rawPts.length < 2) continue;
          const lonLat = rawPts.map(([lat, lon]) => [lon, lat] as [number, number]);
          for (let p = 0; p < 3; p++) {
            const phase = (tBase + p / 3 + (kIdx + rIdx) * 0.23) % 1;
            const pt = interpolateAlongPath(lonLat, phase);
            features.push({
              type: 'Feature',
              properties: {
                isActive: 1,
                isKmz: 1,
              },
              geometry: {
                type: 'Point',
                coordinates: pt,
              },
            });
          }
        }
      }

      pulseSource.setData({
        type: 'FeatureCollection',
        features,
      });
    };

    rafId = requestAnimationFrame(animatePulses);
    return () => cancelAnimationFrame(rafId);
  }, [mapReady]);

  // --- Cursor hint styling based on active marking tool ---
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const canvas = map.getCanvas();
    canvas.style.cursor =
      activeTool === 'inspect'
        ? 'grab'
        : activeTool === 'move-asset'
          ? 'crosshair'
          : 'cell';
  }, [activeTool, mapReady]);

  // --- Resolve Selected Asset Object for Inspector Editing ---
  const selectedNode =
    selectedAsset?.kind === 'node'
      ? pkg.nodes.find((n) => n.id === selectedAsset.id) || null
      : null;
  const selectedSite =
    selectedAsset?.kind === 'site'
      ? pkg.sites.find((s) => s.siteId === selectedAsset.id) || null
      : null;
  const selectedCrossing =
    selectedAsset?.kind === 'crossing'
      ? pkg.crossings.find((c) => c.id === selectedAsset.id) || null
      : null;
  const selectedLandmark =
    selectedAsset?.kind === 'landmark'
      ? pkg.landmarks.find((l) => l.id === selectedAsset.id) || null
      : null;
  const selectedNote =
    selectedAsset?.kind === 'note'
      ? (pkg.globeNotes ?? []).find((n) => n.id === selectedAsset.id) || null
      : null;

  const selectedKmzFeature =
    selectedAsset?.kind === 'kmz-feature' ? selectedAsset : null;

  const globeNotes = pkg.globeNotes ?? [];

  const handleToggleTilt = () => {
    const map = mapRef.current;
    if (!map) return;
    const next = !isTilted3D;
    setIsTilted3D(next);
    map.easeTo({ pitch: next ? 52 : 0, duration: 700 });
  };

  const handleResetNorth = () => {
    mapRef.current?.easeTo({ bearing: 0, duration: 500 });
  };

  const handleZoomStep = (delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({ zoom: map.getZoom() + delta, duration: 350 });
  };

  return (
    <div
      className="relative w-full h-full overflow-hidden select-none"
      onDragOver={(e) => {
        e.preventDefault();
        if (!isDraggingKmz) setIsDraggingKmz(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node)) return;
        setIsDraggingKmz(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingKmz(false);
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleLoadKmzFiles(e.dataTransfer.files);
        }
      }}
      style={{
        backgroundColor: '#000000',
        backgroundImage:
          'radial-gradient(1.2px 1.2px at 12% 18%, rgba(255,255,255,0.75), transparent),' +
          'radial-gradient(1px 1px at 26% 74%, rgba(226,232,240,0.55), transparent),' +
          'radial-gradient(1.5px 1.5px at 42% 14%, rgba(255,255,255,0.8), transparent),' +
          'radial-gradient(1px 1px at 58% 82%, rgba(186,230,253,0.55), transparent),' +
          'radial-gradient(1.3px 1.3px at 78% 22%, rgba(255,255,255,0.75), transparent),' +
          'radial-gradient(1px 1px at 88% 66%, rgba(226,232,240,0.5), transparent),' +
          'radial-gradient(1.2px 1.2px at 6% 52%, rgba(255,255,255,0.6), transparent),' +
          'radial-gradient(1px 1px at 67% 41%, rgba(255,255,255,0.45), transparent),' +
          'radial-gradient(circle at 50% 50%, rgba(14, 116, 144, 0.1) 0%, rgba(0, 0, 0, 0.98) 72%)',
      }}
    >
      {/* Hidden KMZ / KML File Input */}
      <input
        ref={kmzInputRef}
        type="file"
        accept=".kmz,.kml"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void handleLoadKmzFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* FULL-BLEED 3D EARTH CANVAS */}
      <div ref={mapContainerRef} className="absolute inset-0 w-full h-full" />

      {/* DRAG-AND-DROP KMZ OVERLAY INDICATOR */}
      {isDraggingKmz && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/75 backdrop-blur-sm border-2 border-dashed border-amber-400 pointer-events-none">
          <div className="rounded-xl bg-black/90 border border-amber-400/70 px-6 py-4 text-center space-y-1.5 shadow-2xl">
            <FileUp className="w-7 h-7 text-amber-400 mx-auto" />
            <div className="text-sm font-bold text-white">Drop .KMZ or .KML File on Earth</div>
            <div className="text-xs text-slate-400">
              Routes, towers, chambers, crossings &amp; landmarks render immediately on the 3D globe
            </div>
          </div>
        </div>
      )}

      {mapError && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/90 p-6">
          <div className="max-w-md rounded-xl border border-rose-800 bg-neutral-950 p-5 text-xs text-slate-200 space-y-2">
            <div className="font-bold text-rose-400">3D Earth Globe Unavailable</div>
            <p className="text-slate-400">{mapError}</p>
          </div>
        </div>
      )}

      {/* TOP-LEFT FLOATING MARKING & OBSERVATION TOOLBAR */}
      <div className="absolute top-3 left-3 z-20 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-24px)]">
        <div className="flex items-center gap-1 rounded-xl bg-black/85 backdrop-blur-md border border-neutral-800 p-1 shadow-xl">
          {(
            [
              { id: 'inspect', label: 'Explore', icon: Compass },
              { id: 'add-note', label: 'Field Note', icon: StickyNote },
              { id: 'add-chamber', label: 'Mark Chamber', icon: MapPin },
              { id: 'add-crossing', label: 'Mark Crossing', icon: Route },
              { id: 'add-landmark', label: 'Landmark', icon: Crosshair },
              { id: 'move-asset', label: 'Move Asset', icon: Move },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTool(item.id);
                  if (item.id !== 'add-note') setPendingNoteCoord(null);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-sky-500 text-black shadow-sm'
                    : 'text-slate-200 hover:bg-neutral-800 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Quick View, KMZ Loader & Layer Controls */}
        <div className="flex items-center gap-1 rounded-xl bg-black/85 backdrop-blur-md border border-neutral-800 p-1 shadow-xl">
          <button
            type="button"
            onClick={() => kmzInputRef.current?.click()}
            disabled={isParsingKmz}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-semibold bg-amber-400 hover:bg-amber-300 text-black whitespace-nowrap transition-colors"
            title="Load a .KMZ or .KML file directly onto the 3D Earth Globe"
          >
            <FileUp className="w-3.5 h-3.5" />
            {isParsingKmz ? 'Loading KMZ…' : 'Load KMZ / KML'}
          </button>
          <button
            type="button"
            onClick={flyToFullEarth}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium text-slate-200 hover:bg-neutral-800 hover:text-white whitespace-nowrap"
            title="Zoom out to Full 3D Earth"
          >
            <Globe2 className="w-3.5 h-3.5 text-sky-400" />
            Full Earth
          </button>
          <button
            type="button"
            onClick={flyToActiveRoute}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium text-slate-200 hover:bg-neutral-800 hover:text-white whitespace-nowrap"
            title="Zoom to active project fiber route"
          >
            <Navigation className="w-3.5 h-3.5 text-cyan-400" />
            Active Route
          </button>
          <button
            type="button"
            onClick={() => setShowAllDesignedNetworks((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11.5px] font-medium whitespace-nowrap transition-colors ${
              showAllDesignedNetworks
                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                : 'text-slate-400 hover:bg-neutral-800 hover:text-slate-200'
            }`}
            title="Show fiber lines connecting towers across all designed projects"
          >
            <Network className="w-3.5 h-3.5" />
            Designed Routes ({designedNetworks.length})
          </button>
          <button
            type="button"
            onClick={() => setShowBordersAndLabels((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[11.5px] font-medium whitespace-nowrap transition-colors ${
              showBordersAndLabels
                ? 'bg-neutral-800 text-amber-300'
                : 'text-slate-400 hover:bg-neutral-800 hover:text-slate-200'
            }`}
            title="Toggle country borders & city labels"
          >
            <Layers className="w-3.5 h-3.5" />
            Labels
          </button>
        </div>
      </div>

      {/* ACTIVE TOOL GUIDANCE STRIP */}
      {activeTool !== 'inspect' && (
        <div className="absolute top-16 left-3 z-20 rounded-lg bg-sky-950/90 backdrop-blur-md border border-sky-500/50 px-3 py-1.5 text-[11.5px] text-sky-100 shadow-lg flex items-center gap-2">
          <span>
            {activeTool === 'add-note' &&
              'Click anywhere on Earth to pin a field note for design & AI training.'}
            {activeTool === 'add-chamber' &&
              'Click on the globe to place a new Handhole / Manhole onto the active project.'}
            {activeTool === 'add-crossing' &&
              'Click on the globe to mark a Road, Culvert, or Drainage crossing.'}
            {activeTool === 'add-landmark' &&
              'Click on the globe to pin a verified navigation landmark.'}
            {activeTool === 'move-asset' &&
              (selectedAsset
                ? `Click the new globe location to move ${selectedAsset.kind.toUpperCase()} (${selectedAsset.id}).`
                : 'Click any active Tower, Chamber, Crossing, Landmark, or Note to select it, then click its new location.')}
          </span>
          <button
            type="button"
            onClick={() => setActiveTool('inspect')}
            className="text-sky-300 hover:text-white font-semibold ml-1"
          >
            Done
          </button>
        </div>
      )}

      {/* GOOGLE-EARTH STYLE RIGHT NAVIGATION STACK (Zoom / North / 3D Tilt / Drawer Toggle) */}
      <div
        className={`absolute top-3 z-20 flex flex-col items-center gap-1.5 transition-all ${
          showDrawer ? 'right-[332px]' : 'right-3'
        }`}
      >
        <div className="flex flex-col rounded-xl bg-slate-950/85 backdrop-blur-md border border-slate-700/80 p-1 shadow-xl">
          <button
            type="button"
            onClick={handleResetNorth}
            className="p-2 rounded-lg text-slate-200 hover:bg-slate-800 hover:text-white transition-colors"
            title="Reset North"
            aria-label="Reset North"
          >
            <Compass
              className="w-4 h-4 text-sky-400 transition-transform"
              style={{ transform: `rotate(${-cameraHud.bearing}deg)` }}
            />
          </button>
          <button
            type="button"
            onClick={() => handleZoomStep(1.4)}
            className="p-2 rounded-lg text-slate-200 hover:bg-slate-800 hover:text-white transition-colors"
            title="Zoom in"
            aria-label="Zoom in"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleZoomStep(-1.4)}
            className="p-2 rounded-lg text-slate-200 hover:bg-slate-800 hover:text-white transition-colors"
            title="Zoom out"
            aria-label="Zoom out"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleToggleTilt}
            className={`px-2 py-1.5 rounded-lg text-[10.5px] font-mono font-bold transition-colors ${
              isTilted3D
                ? 'bg-sky-500 text-slate-950'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`}
            title="Toggle 3D camera tilt"
          >
            {isTilted3D ? '3D' : '2D'}
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowDrawer((v) => !v)}
          className={`p-2 rounded-xl border backdrop-blur-md shadow-xl transition-colors ${
            showDrawer
              ? 'bg-sky-500 text-slate-950 border-sky-400'
              : 'bg-slate-950/85 text-slate-200 border-slate-700/80 hover:bg-slate-800'
          }`}
          title={showDrawer ? 'Hide Globe Panel' : 'Open Field Notes & Asset Inspector'}
          aria-label="Toggle Globe Inspector Drawer"
        >
          <SlidersHorizontal className="w-4 h-4" />
        </button>
      </div>

      {/* RIGHT SLIDE-OVER FIELD NOTES, ASSET INSPECTOR & DESIGNED NETWORKS DRAWER */}
      {showDrawer && (
        <aside className="absolute top-3 right-3 bottom-12 z-20 w-[316px] max-w-[calc(100vw-24px)] rounded-xl bg-slate-950/90 backdrop-blur-xl border border-slate-700/80 shadow-2xl flex flex-col overflow-hidden text-slate-100">
          {/* Drawer Header & Tabs */}
          <div className="px-3.5 pt-3 pb-2 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setDrawerTab('notes')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  drawerTab === 'notes'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Notes ({globeNotes.length})
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('inspector')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  drawerTab === 'inspector'
                    ? 'bg-slate-800 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Edit Asset
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab('networks')}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  drawerTab === 'networks'
                    ? 'bg-slate-800 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                KMZ &amp; Routes ({allKmzOverlays.length + designedNetworks.length})
              </button>
            </div>
            <button
              type="button"
              onClick={() => setShowDrawer(false)}
              className="p-1 text-slate-400 hover:text-white rounded"
              aria-label="Close panel"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3 text-xs">
            {/* PENDING NOTE COMPOSER */}
            {pendingNoteCoord && (
              <div className="rounded-lg border border-amber-500/50 bg-amber-950/35 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-amber-300 flex items-center gap-1.5">
                    <NotebookPen className="w-3.5 h-3.5" />
                    New Field Observation
                  </span>
                  <span className="font-mono text-[10px] text-amber-200/80">
                    {pendingNoteCoord.lat.toFixed(5)}, {pendingNoteCoord.lon.toFixed(5)}
                  </span>
                </div>
                <input
                  type="text"
                  value={noteTitleDraft}
                  onChange={(e) => setNoteTitleDraft(e.target.value)}
                  placeholder="Short title (e.g. Rock outcrop, Canal bridge)…"
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none"
                />
                <select
                  value={noteCategoryDraft}
                  onChange={(e) => setNoteCategoryDraft(e.target.value as GlobeNoteCategory)}
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 focus:border-amber-400 focus:outline-none"
                >
                  {NOTE_CATEGORIES.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
                <textarea
                  rows={3}
                  value={noteBodyDraft}
                  onChange={(e) => setNoteBodyDraft(e.target.value)}
                  placeholder="Engineering details for design & AI learning (e.g. needs 18m HDD thrustbore under dual carriageway)…"
                  className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-400 focus:outline-none resize-none"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPendingNoteCoord(null)}
                    className="px-2.5 py-1 rounded text-[11px] text-slate-400 hover:text-white"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSavePendingNote}
                    className="px-3 py-1 rounded-md bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px]"
                  >
                    Save Note
                  </button>
                </div>
              </div>
            )}

            {/* DRAWER TAB 1: FIELD NOTES */}
            {drawerTab === 'notes' && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Pin geotagged engineering notes directly on Earth. All notes are saved with the project and exported into AI training data.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTool('add-note')}
                    className="shrink-0 inline-flex items-center gap-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 px-2.5 py-1 text-[11px] font-semibold text-amber-300"
                  >
                    <Plus className="w-3 h-3" />
                    Pin Note
                  </button>
                </div>

                {globeNotes.length === 0 ? (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-center text-[11px] text-slate-400">
                    No field notes pinned yet. Click <strong className="text-slate-200">Field Note</strong> above and click anywhere on the globe.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {globeNotes.map((note) => {
                      const isSel = selectedAsset?.kind === 'note' && selectedAsset.id === note.id;
                      return (
                        <div
                          key={note.id}
                          onClick={() => {
                            setSelectedAsset({ kind: 'note', id: note.id });
                            flyToPoint(note.lat, note.lon, 15.5);
                          }}
                          className={`cursor-pointer rounded-lg border p-2.5 transition-colors space-y-1 ${
                            isSel
                              ? 'border-amber-400/70 bg-amber-950/30'
                              : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-100 truncate">
                                {note.title}
                              </div>
                              <div className="text-[10px] font-mono text-amber-300/90">
                                {NOTE_CATEGORIES.find((c) => c.value === note.category)?.label ||
                                  note.category}
                                {note.nearNodeId ? ` · near ${note.nearNodeId}` : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onUpdatePackage(
                                  {
                                    ...pkg,
                                    globeNotes: globeNotes.filter((n) => n.id !== note.id),
                                    updatedAt: new Date().toISOString(),
                                  },
                                  `Deleted field note "${note.title}".`
                                );
                                if (isSel) setSelectedAsset(null);
                              }}
                              className="p-1 text-slate-500 hover:text-rose-400"
                              title="Delete note"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          {note.body && (
                            <p className="text-[11px] text-slate-300 leading-relaxed">
                              {note.body}
                            </p>
                          )}
                          <div className="font-mono text-[10px] text-slate-500 tabular-nums">
                            {note.lat.toFixed(5)}, {note.lon.toFixed(5)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* DRAWER TAB 2: SELECTED ASSET EDITOR & PLACEMENT CONTROLS */}
            {drawerTab === 'inspector' && (
              <div className="space-y-3">
                {!selectedAsset && (
                  <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4 text-[11px] text-slate-400 leading-relaxed">
                    Click any active Tower, Chamber, Crossing, Landmark, or Note on the globe to inspect, edit its details, or reposition its exact GPS placement.
                  </div>
                )}

                {selectedNode && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="font-mono font-bold text-sm text-white">
                          {selectedNode.id}
                        </div>
                        <div className="text-[10.5px] text-slate-400">
                          Sheet {4 + selectedNode.sheetGroup} · Chainage{' '}
                          {selectedNode.cumulativeMeters.toLocaleString()}m
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onJumpToStripSheet(selectedNode.sheetGroup)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-400 hover:underline"
                      >
                        CAD Sheet
                        <ExternalLink className="w-3 h-3" />
                      </button>
                    </div>

                    <label className="block space-y-1">
                      <span className="text-[10.5px] text-slate-400">Road / Corridor Name</span>
                      <input
                        type="text"
                        value={selectedNode.roadName}
                        onChange={(e) => {
                          const val = e.target.value;
                          onUpdatePackage({
                            ...pkg,
                            nodes: pkg.nodes.map((n) =>
                              n.id === selectedNode.id ? { ...n, roadName: val } : n
                            ),
                            updatedAt: new Date().toISOString(),
                          });
                        }}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                    </label>

                    <label className="flex items-center justify-between rounded-md border border-slate-800 bg-slate-900/60 px-2.5 py-2 cursor-pointer">
                      <span className="text-[11px] font-medium text-slate-200">
                        Joint Closure Box (Splice Chamber)
                      </span>
                      <input
                        type="checkbox"
                        checked={selectedNode.isJointBox}
                        onChange={(e) => {
                          const isJoint = e.target.checked;
                          onUpdatePackage(
                            {
                              ...pkg,
                              nodes: pkg.nodes.map((n) =>
                                n.id === selectedNode.id
                                  ? {
                                      ...n,
                                      isJointBox: isJoint,
                                      jointCode: isJoint ? n.jointCode || 'JO' : undefined,
                                      nodeType: isJoint
                                        ? 'JOINT_BOX'
                                        : pkg.meta.nodePrefix === 'MH'
                                          ? 'MANHOLE'
                                          : 'HANDHOLE',
                                    }
                                  : n
                              ),
                              updatedAt: new Date().toISOString(),
                            },
                            `${selectedNode.id} updated to ${isJoint ? 'Joint Box' : 'Standard Chamber'}.`
                          );
                        }}
                        className="h-4 w-4 rounded text-amber-500"
                      />
                    </label>

                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-mono text-slate-400">Latitude</span>
                        <input
                          type="number"
                          step="0.00001"
                          value={selectedNode.lat}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              handleRelocateAsset(
                                { kind: 'node', id: selectedNode.id },
                                v,
                                selectedNode.lon
                              );
                            }
                          }}
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-mono text-slate-400">Longitude</span>
                        <input
                          type="number"
                          step="0.00001"
                          value={selectedNode.lon}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              handleRelocateAsset(
                                { kind: 'node', id: selectedNode.id },
                                selectedNode.lat,
                                v
                              );
                            }
                          }}
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white"
                        />
                      </label>
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setActiveTool('move-asset')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-1.5 text-[11px]"
                      >
                        <Move className="w-3.5 h-3.5" />
                        Click Globe to Move
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePackage(
                            {
                              ...pkg,
                              nodes: pkg.nodes.filter((n) => n.id !== selectedNode.id),
                              updatedAt: new Date().toISOString(),
                            },
                            `Removed chamber ${selectedNode.id}.`
                          );
                          setSelectedAsset(null);
                        }}
                        className="p-1.5 rounded-md border border-rose-800/70 text-rose-400 hover:bg-rose-950/60"
                        title="Remove chamber"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {selectedSite && (
                  <div className="space-y-3">
                    <div>
                      <div className="font-mono font-bold text-sm text-orange-300">
                        Tower {selectedSite.siteId}
                      </div>
                      <div className="text-[10.5px] text-slate-400">
                        Role: {selectedSite.role} · Port {selectedSite.port}
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10px] font-mono text-slate-400">Latitude</span>
                        <input
                          type="number"
                          step="0.00001"
                          value={selectedSite.lat}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              handleRelocateAsset(
                                { kind: 'site', id: selectedSite.siteId },
                                v,
                                selectedSite.lon
                              );
                            }
                          }}
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10px] font-mono text-slate-400">Longitude</span>
                        <input
                          type="number"
                          step="0.00001"
                          value={selectedSite.lon}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            if (Number.isFinite(v)) {
                              handleRelocateAsset(
                                { kind: 'site', id: selectedSite.siteId },
                                selectedSite.lat,
                                v
                              );
                            }
                          }}
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-white"
                        />
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveTool('move-asset')}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-1.5 text-[11px]"
                    >
                      <Move className="w-3.5 h-3.5" />
                      Click Globe to Reposition Tower
                    </button>
                  </div>
                )}

                {selectedCrossing && (
                  <div className="space-y-3">
                    <div className="font-semibold text-sm text-rose-300">
                      Crossing · Near {selectedCrossing.afterNodeId}
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[10.5px] text-slate-400">Crossing Label</span>
                      <input
                        type="text"
                        value={selectedCrossing.roadCrossingLabel || ''}
                        onChange={(e) => {
                          const val = e.target.value;
                          onUpdatePackage({
                            ...pkg,
                            crossings: pkg.crossings.map((c) =>
                              c.id === selectedCrossing.id ? { ...c, roadCrossingLabel: val } : c
                            ),
                            updatedAt: new Date().toISOString(),
                          });
                        }}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="block space-y-1">
                        <span className="text-[10.5px] text-slate-400">Type</span>
                        <select
                          value={selectedCrossing.crossingKind || 'ROAD_CROSSING'}
                          onChange={(e) => {
                            const val = e.target.value as CrossingKind;
                            onUpdatePackage({
                              ...pkg,
                              crossings: pkg.crossings.map((c) =>
                                c.id === selectedCrossing.id ? { ...c, crossingKind: val } : c
                              ),
                              updatedAt: new Date().toISOString(),
                            });
                          }}
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-white"
                        >
                          {CROSSING_KINDS.map((k) => (
                            <option key={k.value} value={k.value}>
                              {k.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[10.5px] text-slate-400">Bore / Span (m)</span>
                        <input
                          type="number"
                          min={1}
                          value={selectedCrossing.boreLengthMeters}
                          onChange={(e) => {
                            const v = Math.max(1, Number(e.target.value) || 1);
                            onUpdatePackage({
                              ...pkg,
                              crossings: pkg.crossings.map((c) =>
                                c.id === selectedCrossing.id ? { ...c, boreLengthMeters: v } : c
                              ),
                              updatedAt: new Date().toISOString(),
                            });
                          }}
                          className="w-full rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 font-mono text-xs text-white"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTool('move-asset')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-1.5 text-[11px]"
                      >
                        <Move className="w-3.5 h-3.5" />
                        Move on Globe
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePackage(
                            {
                              ...pkg,
                              crossings: pkg.crossings.filter((c) => c.id !== selectedCrossing.id),
                              updatedAt: new Date().toISOString(),
                            },
                            'Deleted crossing marker.'
                          );
                          setSelectedAsset(null);
                        }}
                        className="p-1.5 rounded-md border border-rose-800/70 text-rose-400 hover:bg-rose-950/60"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {selectedLandmark && (
                  <div className="space-y-3">
                    <div className="font-semibold text-sm text-purple-300">
                      Landmark · Near {selectedLandmark.nearNodeId}
                    </div>
                    <label className="block space-y-1">
                      <span className="text-[10.5px] text-slate-400">Landmark Name</span>
                      <input
                        type="text"
                        value={selectedLandmark.name}
                        onChange={(e) => {
                          const val = e.target.value;
                          onUpdatePackage({
                            ...pkg,
                            landmarks: pkg.landmarks.map((l) =>
                              l.id === selectedLandmark.id ? { ...l, name: val } : l
                            ),
                            updatedAt: new Date().toISOString(),
                          });
                        }}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[10.5px] text-slate-400">Category</span>
                      <select
                        value={selectedLandmark.category}
                        onChange={(e) => {
                          const val = e.target.value as LandmarkCategory;
                          onUpdatePackage({
                            ...pkg,
                            landmarks: pkg.landmarks.map((l) =>
                              l.id === selectedLandmark.id ? { ...l, category: val } : l
                            ),
                            updatedAt: new Date().toISOString(),
                          });
                        }}
                        className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                      >
                        {LANDMARK_CATEGORIES.map((c) => (
                          <option key={c.value} value={c.value}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setActiveTool('move-asset')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-1.5 text-[11px]"
                      >
                        <Move className="w-3.5 h-3.5" />
                        Move on Globe
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdatePackage(
                            {
                              ...pkg,
                              landmarks: pkg.landmarks.filter((l) => l.id !== selectedLandmark.id),
                              updatedAt: new Date().toISOString(),
                            },
                            `Deleted landmark "${selectedLandmark.name}".`
                          );
                          setSelectedAsset(null);
                        }}
                        className="p-1.5 rounded-md border border-rose-800/70 text-rose-400 hover:bg-rose-950/60"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}

                {selectedNote && (
                  <div className="space-y-3">
                    <div className="font-semibold text-sm text-amber-300">Edit Field Note</div>
                    <input
                      type="text"
                      value={selectedNote.title}
                      onChange={(e) => {
                        const val = e.target.value;
                        onUpdatePackage({
                          ...pkg,
                          globeNotes: globeNotes.map((n) =>
                            n.id === selectedNote.id
                              ? { ...n, title: val, updatedAt: new Date().toISOString() }
                              : n
                          ),
                          updatedAt: new Date().toISOString(),
                        });
                      }}
                      className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                    />
                    <select
                      value={selectedNote.category}
                      onChange={(e) => {
                        const val = e.target.value as GlobeNoteCategory;
                        onUpdatePackage({
                          ...pkg,
                          globeNotes: globeNotes.map((n) =>
                            n.id === selectedNote.id
                              ? { ...n, category: val, updatedAt: new Date().toISOString() }
                              : n
                          ),
                          updatedAt: new Date().toISOString(),
                        });
                      }}
                      className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white"
                    >
                      {NOTE_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <textarea
                      rows={4}
                      value={selectedNote.body}
                      onChange={(e) => {
                        const val = e.target.value;
                        onUpdatePackage({
                          ...pkg,
                          globeNotes: globeNotes.map((n) =>
                            n.id === selectedNote.id
                              ? { ...n, body: val, updatedAt: new Date().toISOString() }
                              : n
                          ),
                          updatedAt: new Date().toISOString(),
                        });
                      }}
                      className="w-full rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-white resize-none"
                    />
                    <button
                      type="button"
                      onClick={() => setActiveTool('move-asset')}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-sky-500 hover:bg-sky-400 text-slate-950 font-semibold py-1.5 text-[11px]"
                    >
                      <Move className="w-3.5 h-3.5" />
                      Click Globe to Move Pin
                    </button>
                  </div>
                )}

                {selectedKmzFeature && (
                  <div className="space-y-3">
                    <div>
                      <div className="text-[10px] font-mono uppercase tracking-wider text-amber-400">
                        {selectedKmzFeature.featureType} · {selectedKmzFeature.fileName}
                      </div>
                      <div className="font-semibold text-sm text-white mt-0.5">
                        {selectedKmzFeature.name}
                      </div>
                      <div className="text-[10.5px] text-slate-400 mt-0.5">
                        Folder: {selectedKmzFeature.folderPath}
                      </div>
                    </div>
                    {selectedKmzFeature.lengthMeters !== undefined &&
                      selectedKmzFeature.lengthMeters > 0 && (
                        <div className="rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 font-mono text-[11px] text-amber-300">
                          Route Length: {(selectedKmzFeature.lengthMeters / 1000).toFixed(2)} km (
                          {selectedKmzFeature.lengthMeters.toLocaleString()} m)
                        </div>
                      )}
                    {selectedKmzFeature.description && (
                      <div className="rounded-md border border-slate-800 bg-slate-900/70 p-2.5 text-[11px] text-slate-300 leading-relaxed whitespace-pre-wrap">
                        {selectedKmzFeature.description}
                      </div>
                    )}
                    <div className="font-mono text-[10.5px] text-slate-400 tabular-nums">
                      {selectedKmzFeature.lat.toFixed(6)}°, {selectedKmzFeature.lon.toFixed(6)}°
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingNoteCoord({
                          lat: selectedKmzFeature.lat,
                          lon: selectedKmzFeature.lon,
                        });
                        setNoteTitleDraft(selectedKmzFeature.name);
                        setNoteBodyDraft(selectedKmzFeature.description || '');
                        setDrawerTab('notes');
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-amber-400 hover:bg-amber-300 text-black font-semibold py-1.5 text-[11px]"
                    >
                      <NotebookPen className="w-3.5 h-3.5" />
                      Pin Field Note at KMZ Location
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* DRAWER TAB 3: LOADED KMZ / KML FILES & DESIGNED FIBER NETWORKS */}
            {drawerTab === 'networks' && (
              <div className="space-y-4">
                {/* Section A: Direct KMZ / KML Overlays */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                      <FolderKanban className="w-3.5 h-3.5" />
                      KMZ / KML Files on Map ({allKmzOverlays.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => kmzInputRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-md bg-amber-400/15 hover:bg-amber-400/25 border border-amber-400/40 px-2 py-1 text-[10.5px] font-semibold text-amber-300"
                    >
                      <FileUp className="w-3 h-3" />
                      Add KMZ
                    </button>
                  </div>

                  {kmzLoadError && (
                    <div className="rounded-md border border-rose-800 bg-rose-950/40 px-2.5 py-1.5 text-[11px] text-rose-300">
                      {kmzLoadError}
                    </div>
                  )}

                  {allKmzOverlays.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-slate-700 bg-slate-900/50 p-3 text-[11px] text-slate-400 leading-relaxed">
                      Drag &amp; drop any <strong className="text-slate-200">.kmz</strong> or{' '}
                      <strong className="text-slate-200">.kml</strong> file onto the globe, or click{' '}
                      <strong className="text-amber-300">Load KMZ / KML</strong> above. Files
                      uploaded in the KMZ Wizard also appear here automatically.
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {allKmzOverlays.map((kmz) => {
                        const isHidden = Boolean(hiddenKmzNames[kmz.fileName]);
                        return (
                          <div
                            key={kmz.fileName}
                            className={`rounded-lg border p-2.5 space-y-2 transition-colors ${
                              isHidden
                                ? 'border-slate-800 bg-slate-900/40 opacity-60'
                                : 'border-amber-500/50 bg-amber-950/20'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => flyToKmzOverlay(kmz)}
                                className="text-left min-w-0 flex-1 group"
                                title="Fly to KMZ route on globe"
                              >
                                <div className="font-semibold text-amber-200 group-hover:text-white truncate">
                                  {kmz.fileName}
                                </div>
                                <div className="font-mono text-[10px] text-slate-400 mt-0.5 tabular-nums">
                                  {(kmz.totalLengthMeters / 1000).toFixed(2)} km ·{' '}
                                  {kmz.polylines.length} routes · {kmz.placemarks.length} pins
                                </div>
                              </button>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setHiddenKmzNames((prev) => ({
                                      ...prev,
                                      [kmz.fileName]: !prev[kmz.fileName],
                                    }))
                                  }
                                  className="p-1 text-slate-400 hover:text-white rounded"
                                  title={isHidden ? 'Show KMZ on globe' : 'Hide KMZ on globe'}
                                >
                                  {isHidden ? (
                                    <EyeOff className="w-3.5 h-3.5" />
                                  ) : (
                                    <Eye className="w-3.5 h-3.5 text-amber-300" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (onRemoveKmzOverlay) onRemoveKmzOverlay(kmz.fileName);
                                    setLocalKmzOverlays((prev) =>
                                      prev.filter((k) => k.fileName !== kmz.fileName)
                                    );
                                  }}
                                  className="p-1 text-slate-500 hover:text-rose-400 rounded"
                                  title="Remove KMZ from globe"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => flyToKmzOverlay(kmz)}
                                className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-slate-700 bg-slate-900 hover:bg-slate-800 px-2 py-1 text-[10.5px] font-medium text-slate-200"
                              >
                                <Navigation className="w-3 h-3 text-amber-300" />
                                Fly to KMZ
                              </button>
                              {onBuildProjectFromKmz && (
                                <button
                                  type="button"
                                  onClick={() => onBuildProjectFromKmz(kmz)}
                                  className="flex-1 inline-flex items-center justify-center gap-1 rounded-md bg-sky-500 hover:bg-sky-400 px-2 py-1 text-[10.5px] font-semibold text-black"
                                  title="Build full CAD sheets, BoQ & Cable Calculator project from this KMZ"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  Build Project
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Section B: Active & Already-Designed Fiber Networks */}
                <div className="space-y-2 pt-2 border-t border-slate-800">
                  <div className="text-[10.5px] font-bold uppercase tracking-wider text-slate-400">
                    Active &amp; Designed Networks ({designedNetworks.length})
                  </div>
                  {designedNetworks.map((net) => (
                    <button
                      key={net.id}
                      type="button"
                      onClick={() => flyToNetwork(net)}
                      className={`w-full text-left rounded-lg border p-2.5 transition-colors ${
                        net.isActive
                          ? 'border-cyan-500/60 bg-cyan-950/35 hover:bg-cyan-950/55'
                          : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-slate-100 truncate">{net.label}</span>
                        <span
                          className={`font-mono text-[10px] shrink-0 ${
                            net.isActive ? 'text-cyan-300' : 'text-emerald-400'
                          }`}
                        >
                          {(net.totalMeters / 1000).toFixed(1)} km
                        </span>
                      </div>
                      <div className="mt-1 font-mono text-[10px] text-slate-400">
                        {net.towers.length} towers · {net.polylines.length}{' '}
                        {net.polylines.length === 1 ? 'leg' : 'legs'} · {net.region}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* MINIMAL GOOGLE-EARTH STYLE BOTTOM STATUS STRIP */}
      <div className="absolute bottom-2.5 left-3 right-3 z-10 pointer-events-none flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums text-slate-200">
        <div className="pointer-events-auto rounded-lg bg-black/80 backdrop-blur-md border border-neutral-800 px-2.5 py-1 flex items-center gap-3 text-[10.5px]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-cyan-400 rounded-full" />
            Active Fiber
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-amber-400 rounded-full" />
            KMZ Overlay
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-0.5 bg-emerald-400 rounded-full" />
            Designed Fiber
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-orange-500" />
            Towers
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-yellow-400" />
            Notes
          </span>
        </div>

        <div className="rounded-lg bg-black/80 backdrop-blur-md border border-neutral-800 px-3 py-1 flex items-center gap-3 text-slate-300">
          <span>
            {cameraHud.lat.toFixed(5)}°, {cameraHud.lon.toFixed(5)}°
          </span>
          <span className="text-slate-600">|</span>
          <span>Eye alt {formatEyeAlt(cameraHud.eyeAltKm)}</span>
          <span className="text-slate-600 hidden sm:inline">|</span>
          <span className="hidden sm:inline text-slate-400">Zoom {cameraHud.zoom.toFixed(1)}</span>
        </div>
      </div>
    </div>
  );
};
