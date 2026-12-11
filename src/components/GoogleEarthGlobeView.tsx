/// <reference types="google.maps" />
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Compass,
  Eye,
  Globe2,
  Map as MapIcon,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { EngineeringPackage, RouteLandmark } from '../types/engineering';
import { haversineMeters } from '../lib/kmzParser';
import {
  getPackageRoutePolylines,
  inferLandmarkCategoryFromName,
  projectPointOntoRoute,
  projectPointOntoRoutes,
} from '../lib/utmGeometry';
import { SatelliteHldMap } from './SatelliteHldMap';

interface GoogleEarthGlobeViewProps {
  pkg: EngineeringPackage;
  onJumpToStripSheet: (stripGroup: number) => void;
  onAddSuggestedLandmarks: (suggestions: RouteLandmark[]) => void;
}

interface FocusPoint {
  label: string;
  sublabel: string;
  lat: number;
  lon: number;
  sheetGroup?: number;
  heading?: number;
}

const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

function checkWebGL2Available(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

function isQuotaError(err: unknown): boolean {
  const text = String(err instanceof Error ? err.message : err || '');
  return (
    text.includes('429') ||
    text.includes('RESOURCE_EXHAUSTED') ||
    text.includes('OVER_QUERY_LIMIT') ||
    text.includes('QuotaExceeded') ||
    text.includes('OverQuotaMapError')
  );
}

/** Generates a 3D parabolic neon telecom arc between two coordinates (airplane-route style). */
function buildParabolicArc3D(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
  steps = 44
): Array<{ lat: number; lng: number; altitude: number }> {
  const distM = haversineMeters(lat1, lng1, lat2, lng2);
  const peakAlt = Math.min(2600, Math.max(180, distM * 0.18));
  const pts: Array<{ lat: number; lng: number; altitude: number }> = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const lat = lat1 + (lat2 - lat1) * t;
    const lng = lng1 + (lng2 - lng1) * t;
    const altitude = Math.round(4 * peakAlt * t * (1 - t) + 18);
    pts.push({ lat, lng, altitude });
  }
  return pts;
}

/** Bearing in degrees from point A to point B for Street View / camera heading alignment. */
function computeBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(toRad(lat2));
  const x =
    Math.cos(toRad(lat1)) * Math.sin(toRad(lat2)) -
    Math.sin(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.cos(dLon);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Interpolates position along a polyline at progress t in [0, 1]. */
function interpolatePolyline(
  pts: Array<[number, number]>,
  t: number
): { lat: number; lng: number; heading: number } {
  if (pts.length === 0) return { lat: 5.55, lng: 6.95, heading: 0 };
  if (pts.length === 1) return { lat: pts[0][0], lng: pts[0][1], heading: 0 };
  const clamped = Math.max(0, Math.min(1, t));
  const segLengths: number[] = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = haversineMeters(pts[i - 1][0], pts[i - 1][1], pts[i][0], pts[i][1]);
    segLengths.push(d);
    total += d;
  }
  if (total <= 0) return { lat: pts[0][0], lng: pts[0][1], heading: 0 };
  const target = clamped * total;
  let acc = 0;
  for (let i = 0; i < segLengths.length; i++) {
    if (acc + segLengths[i] >= target || i === segLengths.length - 1) {
      const localT = segLengths[i] > 0 ? (target - acc) / segLengths[i] : 0;
      const a = pts[i];
      const b = pts[i + 1];
      return {
        lat: a[0] + (b[0] - a[0]) * localT,
        lng: a[1] + (b[1] - a[1]) * localT,
        heading: computeBearing(a[0], a[1], b[0], b[1]),
      };
    }
    acc += segLengths[i];
  }
  const last = pts[pts.length - 1];
  return { lat: last[0], lng: last[1], heading: 0 };
}

/** 2D Fallback & Satellite Map Overlay (Polylines + Glowing Neon Arcs + Animated Pulse) */
const Map2DVectorOverlay: React.FC<{
  pkg: EngineeringPackage;
  simActive: boolean;
  simSpeed: number;
  showNeonArcs: boolean;
}> = ({ pkg, simActive, simSpeed, showNeonArcs }) => {
  const map = useMap();
  const mapsLib = useMapsLibrary('maps');
  const coreLib = useMapsLibrary('core');
  const overlaysRef = useRef<google.maps.Polyline[]>([]);
  const animTimerRef = useRef<number | null>(null);
  const pulseLineRef = useRef<google.maps.Polyline | null>(null);

  const routePolylines = useMemo(() => getPackageRoutePolylines(pkg), [pkg]);
  const routeKey = `${pkg.id}:${routePolylines.length}:${pkg.polyline.length}:${pkg.sites.length}:${showNeonArcs}`;

  useEffect(() => {
    if (!map || !mapsLib || !coreLib) return;

    // Clean previous overlays
    overlaysRef.current.forEach((p) => {
      try {
        p.setMap(null);
      } catch {
        // ignore detached map cleanup error
      }
    });
    overlaysRef.current = [];
    if (pulseLineRef.current) {
      try {
        pulseLineRef.current.setMap(null);
      } catch {
        // ignore
      }
      pulseLineRef.current = null;
    }

    try {
      const LatLngBoundsCtor = coreLib.LatLngBounds || window.google?.maps?.LatLngBounds;
      const circleSymbolPath =
        (coreLib as unknown as { SymbolPath?: { CIRCLE?: number } }).SymbolPath?.CIRCLE ??
        window.google?.maps?.SymbolPath?.CIRCLE ??
        0;
      const arrowSymbolPath =
        (coreLib as unknown as { SymbolPath?: { FORWARD_CLOSED_ARROW?: number } }).SymbolPath
          ?.FORWARD_CLOSED_ARROW ??
        window.google?.maps?.SymbolPath?.FORWARD_CLOSED_ARROW ??
        1;

      if (routePolylines.length > 0 && LatLngBoundsCtor) {
        const bounds = new LatLngBoundsCtor();
        routePolylines.forEach((pts, rIdx) => {
          const path = pts.map(([lat, lng]) => ({ lat, lng }));
          path.forEach((pt) => bounds.extend(pt));

          // Outer neon cyan glow halo per independent route geometry
          const glowLine = new mapsLib.Polyline({
            path,
            geodesic: true,
            strokeColor: '#00F0FF',
            strokeOpacity: 0.42,
            strokeWeight: 9,
            map,
          });

          // Core optical fiber trace per independent route geometry
          const coreLine = new mapsLib.Polyline({
            path,
            geodesic: true,
            strokeColor: '#FDE047',
            strokeOpacity: 0.96,
            strokeWeight: 3.2,
            map,
          });

          overlaysRef.current.push(glowLine, coreLine);

          if (rIdx === 0) {
            const pulseSymbol: google.maps.Symbol = {
              path: circleSymbolPath as google.maps.SymbolPath,
              scale: 6.5,
              fillColor: '#00F0FF',
              fillOpacity: 1,
              strokeColor: '#FFFFFF',
              strokeWeight: 2,
            };

            const pulseLine = new mapsLib.Polyline({
              path,
              geodesic: true,
              strokeOpacity: 0,
              icons: [
                { icon: pulseSymbol, offset: '0%' },
                { icon: pulseSymbol, offset: '33%' },
                { icon: pulseSymbol, offset: '66%' },
              ],
              map,
            });
            pulseLineRef.current = pulseLine;
          }
        });

        map.fitBounds(bounds, 56);
      }

      // Elevated-style curved magenta telecom arcs between Tower Sites
      if (showNeonArcs && pkg.sites.length >= 2) {
        for (let i = 0; i < pkg.sites.length - 1; i++) {
          const a = pkg.sites[i];
          const b = pkg.sites[i + 1];
          const arcPath: Array<{ lat: number; lng: number }> = [];
          const dLat = b.lat - a.lat;
          const dLng = b.lon - a.lon;
          const curveScale = 0.16;
          for (let s = 0; s <= 32; s++) {
            const t = s / 32;
            const bulge = Math.sin(t * Math.PI) * curveScale;
            arcPath.push({
              lat: a.lat + dLat * t - dLng * bulge,
              lng: a.lon + dLng * t + dLat * bulge,
            });
          }

          const arcGlow = new mapsLib.Polyline({
            path: arcPath,
            geodesic: true,
            strokeColor: '#FF2BD6',
            strokeOpacity: 0.35,
            strokeWeight: 7,
            map,
          });
          const arcCore = new mapsLib.Polyline({
            path: arcPath,
            geodesic: true,
            strokeColor: '#FF66E8',
            strokeOpacity: 0.95,
            strokeWeight: 2.2,
            icons: [
              {
                icon: {
                  path: arrowSymbolPath as google.maps.SymbolPath,
                  scale: 3.4,
                  fillColor: '#FF2BD6',
                  fillOpacity: 1,
                  strokeColor: '#ffffff',
                  strokeWeight: 1,
                },
                offset: '50%',
              },
            ],
            map,
          });
          overlaysRef.current.push(arcGlow, arcCore);
        }
      }
    } catch {
      // Prevent any Google Maps JS API overlay error from escaping as an uncaught Script error
    }

    return () => {
      overlaysRef.current.forEach((p) => {
        try {
          p.setMap(null);
        } catch {
          // ignore
        }
      });
      overlaysRef.current = [];
      if (pulseLineRef.current) {
        try {
          pulseLineRef.current.setMap(null);
        } catch {
          // ignore
        }
        pulseLineRef.current = null;
      }
    };
  }, [map, mapsLib, coreLib, routeKey]);

  // Animate optical pulses smoothly without calling any billable APIs
  useEffect(() => {
    if (!simActive) {
      if (animTimerRef.current) window.clearInterval(animTimerRef.current);
      return;
    }
    let step = 0;
    animTimerRef.current = window.setInterval(() => {
      try {
        step = (step + 0.65 * simSpeed) % 100;
        const line = pulseLineRef.current;
        if (!line) return;
        const icons = line.get('icons');
        if (Array.isArray(icons) && icons.length >= 3) {
          icons[0].offset = `${step.toFixed(1)}%`;
          icons[1].offset = `${((step + 33.3) % 100).toFixed(1)}%`;
          icons[2].offset = `${((step + 66.6) % 100).toFixed(1)}%`;
          line.set('icons', icons);
        }
      } catch {
        // Ignore transient Google Maps animation errors
      }
    }, 50);
    return () => {
      if (animTimerRef.current) window.clearInterval(animTimerRef.current);
    };
  }, [simActive, simSpeed]);

  return null;
};

/** Photorealistic 3D Google Earth Globe (<gmp-map-3d>) with Neon Telecom Arcs & Flyover */
const Photorealistic3DGlobe: React.FC<{
  pkg: EngineeringPackage;
  globeMode: 'HYBRID' | 'SATELLITE';
  showNeonArcs: boolean;
  simActive: boolean;
  simSpeed: number;
  flyoverTick: number;
  orbitTarget: FocusPoint | null;
  onSelectPoint: (pt: FocusPoint) => void;
  onWebGLFailure: () => void;
}> = ({
  pkg,
  globeMode,
  showNeonArcs,
  simActive,
  simSpeed,
  flyoverTick,
  orbitTarget,
  onSelectPoint,
  onWebGLFailure,
}) => {
  const maps3dLib = useMapsLibrary('maps3d') as unknown as Record<string, any> | null;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const map3dRef = useRef<any>(null);
  const pulseMarkerRef = useRef<any>(null);
  const arcPulseMarkersRef = useRef<any[]>([]);
  const onSelectRef = useRef(onSelectPoint);
  onSelectRef.current = onSelectPoint;

  const routePolylines = useMemo(() => getPackageRoutePolylines(pkg), [pkg]);
  const pkgKey = `${pkg.id}:${routePolylines.length}:${pkg.polyline.length}:${pkg.nodes.length}:${pkg.landmarks.length}:${showNeonArcs}:${globeMode}`;

  const centerCoord = useMemo(() => {
    const allPts = routePolylines.flat();
    if (allPts.length === 0) return { lat: 5.55, lng: 6.95, range: 9000 };
    const lats = allPts.map((p) => p[0]);
    const lngs = allPts.map((p) => p[1]);
    const minLat = Math.min(...lats);
    const maxLat = Math.max(...lats);
    const minLng = Math.min(...lngs);
    const maxLng = Math.max(...lngs);
    const spanM = Math.max(800, haversineMeters(minLat, minLng, maxLat, maxLng));
    return {
      lat: (minLat + maxLat) / 2,
      lng: (minLng + maxLng) / 2,
      range: Math.min(48000, Math.max(1600, Math.round(spanM * 1.45))),
    };
  }, [pkg.id, routePolylines]);

  // Mount <gmp-map-3d> imperatively (CF8: never pass complex objects via JSX attributes!)
  useEffect(() => {
    if (!maps3dLib || !containerRef.current) return;
    if (!checkWebGL2Available()) {
      onWebGLFailure();
      return;
    }

    const container = containerRef.current;
    container.innerHTML = '';

    let map3d: any;
    try {
      const Map3DElement = maps3dLib.Map3DElement;
      const Polyline3DElement = maps3dLib.Polyline3DElement;
      const Marker3DInteractiveElement =
        maps3dLib.Marker3DInteractiveElement || maps3dLib.Marker3DElement;

      if (!Map3DElement) {
        onWebGLFailure();
        return;
      }

      const clampMode = maps3dLib.AltitudeMode?.CLAMP_TO_GROUND ?? 'CLAMP_TO_GROUND';
      const relMode = maps3dLib.AltitudeMode?.RELATIVE_TO_GROUND ?? 'RELATIVE_TO_GROUND';
      const resolvedMapMode = maps3dLib.MapMode?.[globeMode] ?? globeMode;

      map3d = new Map3DElement({
        center: { lat: centerCoord.lat, lng: centerCoord.lng, altitude: 120 },
        range: centerCoord.range,
        tilt: 58,
        heading: 315,
        mode: resolvedMapMode,
        internalUsageAttributionIds: ATTRIBUTION_IDS,
      });

      map3d.style.width = '100%';
      map3d.style.height = '100%';
      map3d.style.display = 'block';

      map3d.addEventListener('gmp-error', () => {
        onWebGLFailure();
      });

      container.appendChild(map3d);
      map3dRef.current = map3d;

      // 1. Ground-clamped glowing cyan halo + yellow optical fiber trace per independent route
      if (Polyline3DElement && routePolylines.length > 0) {
        routePolylines.forEach((pts) => {
          const groundCoords = pts.map(([lat, lng]) => ({ lat, lng, altitude: 6 }));

          const neonHalo = new Polyline3DElement({
            path: groundCoords,
            strokeColor: 'rgba(0, 240, 255, 0.55)',
            outerColor: 'rgba(0, 240, 255, 0.28)',
            outerWidth: 0.45,
            strokeWidth: 11,
            altitudeMode: clampMode,
            drawsOccludedSegments: true,
          });
          map3d.append(neonHalo);

          const fiberCore = new Polyline3DElement({
            path: groundCoords,
            strokeColor: '#FDE047',
            strokeWidth: 4,
            altitudeMode: clampMode,
            drawsOccludedSegments: true,
          });
          map3d.append(fiberCore);
        });

        // 2. Elevated 3D Neon Telecom Arcs ("airplane route simulation for telecom")
        arcPulseMarkersRef.current = [];
        if (showNeonArcs && pkg.sites.length >= 2) {
          for (let i = 0; i < pkg.sites.length - 1; i++) {
            const a = pkg.sites[i];
            const b = pkg.sites[i + 1];
            const arcCoords = buildParabolicArc3D(a.lat, a.lon, b.lat, b.lon, 48);

            const arcBeamOuter = new Polyline3DElement({
              path: arcCoords,
              strokeColor: 'rgba(255, 43, 214, 0.42)',
              strokeWidth: 10,
              altitudeMode: relMode,
              drawsOccludedSegments: true,
            });
            map3d.append(arcBeamOuter);

            const arcBeamCore = new Polyline3DElement({
              path: arcCoords,
              strokeColor: '#00F0FF',
              strokeWidth: 4,
              altitudeMode: relMode,
              drawsOccludedSegments: true,
            });
            map3d.append(arcBeamCore);

            if (Marker3DInteractiveElement) {
              const packet = new Marker3DInteractiveElement({
                position: arcCoords[0],
                altitudeMode: relMode,
                label: `⚡ ${a.siteId}→${b.siteId}`,
              });
              map3d.append(packet);
              arcPulseMarkersRef.current.push({ marker: packet, coords: arcCoords });
            }
          }
        }
      }

      // 3. Interactive 3D Markers for Tower Sites, Handholes/Manholes, and Pinned Landmarks
      if (Marker3DInteractiveElement) {
        pkg.sites.forEach((site) => {
          const m = new Marker3DInteractiveElement({
            position: { lat: site.lat, lng: site.lon, altitude: 45 },
            altitudeMode: 'RELATIVE_TO_GROUND',
            extruded: true,
            label: `${site.siteId} (${site.role})`,
          });
          m.addEventListener('gmp-click', () => {
            onSelectRef.current({
              label: `${site.siteId} — ${site.role} Tower`,
              sublabel: `Port ${site.port} · ${site.lat.toFixed(6)}°N, ${site.lon.toFixed(6)}°E`,
              lat: site.lat,
              lon: site.lon,
            });
          });
          map3d.append(m);
        });

        // Add Manholes / Joint Boxes (sampled cleanly so dense corridors stay ultra-smooth)
        const stride = pkg.nodes.length > 40 ? 2 : 1;
        pkg.nodes.forEach((node, idx) => {
          if (!node.isJointBox && idx % stride !== 0) return;
          const m = new Marker3DInteractiveElement({
            position: { lat: node.lat, lng: node.lon, altitude: node.isJointBox ? 22 : 10 },
            altitudeMode: 'RELATIVE_TO_GROUND',
            extruded: node.isJointBox,
            label: node.isJointBox ? `${node.id} (${node.jointCode || 'JB'})` : node.id,
          });
          m.addEventListener('gmp-click', () => {
            const nextNode = pkg.nodes[Math.min(pkg.nodes.length - 1, idx + 1)];
            onSelectRef.current({
              label: `${node.id}${node.jointCode ? ` · ${node.jointCode}` : ''}`,
              sublabel: `Chainage ${node.cumulativeMeters.toLocaleString()}m · ${node.roadName}`,
              lat: node.lat,
              lon: node.lon,
              sheetGroup: node.sheetGroup,
              heading: nextNode ? computeBearing(node.lat, node.lon, nextNode.lat, nextNode.lon) : 0,
            });
          });
          map3d.append(m);
        });

        // Optical ground pulse marker traveling along the KMZ fiber corridor
        if (pkg.polyline.length >= 2) {
          const groundPulse = new Marker3DInteractiveElement({
            position: { lat: pkg.polyline[0][0], lng: pkg.polyline[0][1], altitude: 18 },
            altitudeMode: 'RELATIVE_TO_GROUND',
            label: '96F Optical Pulse',
          });
          map3d.append(groundPulse);
          pulseMarkerRef.current = groundPulse;
        }
      }

      // Click anywhere on 3D globe to inspect Street View at that coordinate
      map3d.addEventListener('gmp-click', (ev: any) => {
        const pos = ev?.position;
        if (pos && Number.isFinite(pos.lat) && Number.isFinite(pos.lng)) {
          onSelectRef.current({
            label: 'Corridor Inspection Point',
            sublabel: `${Number(pos.lat).toFixed(6)}°N, ${Number(pos.lng).toFixed(6)}°E`,
            lat: Number(pos.lat),
            lon: Number(pos.lng),
          });
        }
      });
    } catch {
      onWebGLFailure();
    }

    return () => {
      map3dRef.current = null;
      pulseMarkerRef.current = null;
      arcPulseMarkersRef.current = [];
      if (container) container.innerHTML = '';
    };
  }, [maps3dLib, pkgKey, centerCoord.lat, centerCoord.lng, centerCoord.range]);

  // Animate 3D optical signal packets along both ground route & elevated neon arcs
  useEffect(() => {
    if (!simActive || pkg.polyline.length < 2) return;
    let progress = 0;
    const timer = window.setInterval(() => {
      try {
        if (!map3dRef.current?.isConnected) return;
        progress = (progress + 0.008 * simSpeed) % 1;
        const groundPos = interpolatePolyline(pkg.polyline, progress);
        if (pulseMarkerRef.current?.isConnected) {
          pulseMarkerRef.current.position = {
            lat: groundPos.lat,
            lng: groundPos.lng,
            altitude: 18,
          };
        }
        arcPulseMarkersRef.current.forEach((item, idx) => {
          if (!item?.marker?.isConnected) return;
          const localP = (progress + idx * 0.25) % 1;
          const coordIdx = Math.min(
            item.coords.length - 1,
            Math.floor(localP * (item.coords.length - 1))
          );
          item.marker.position = item.coords[coordIdx];
        });
      } catch {
        // Ignore transient 3D custom element animation errors
      }
    }, 65);

    return () => window.clearInterval(timer);
  }, [simActive, simSpeed, pkg.id, pkg.polyline.length]);

  // Trigger 3D camera flyover along the fiber route
  useEffect(() => {
    if (flyoverTick === 0 || !map3dRef.current || pkg.polyline.length < 2) return;
    const map3d = map3dRef.current;
    const end = pkg.polyline[pkg.polyline.length - 1];
    const start = pkg.polyline[0];
    const heading = computeBearing(start[0], start[1], end[0], end[1]);
    try {
      map3d.flyCameraTo?.({
        endCamera: {
          center: { lat: end[0], lng: end[1], altitude: 180 },
          tilt: 64,
          heading,
          range: 1800,
        },
        durationMillis: 7000,
      });
    } catch {
      // Ignore camera animation interruption
    }
  }, [flyoverTick]);

  // Orbit around focused site/node
  useEffect(() => {
    if (!orbitTarget || !map3dRef.current) return;
    const map3d = map3dRef.current;
    try {
      map3d.flyCameraTo?.({
        endCamera: {
          center: { lat: orbitTarget.lat, lng: orbitTarget.lon, altitude: 65 },
          tilt: 62,
          heading: orbitTarget.heading ?? 320,
          range: 750,
        },
        durationMillis: 1400,
      });
    } catch {
      // Ignore camera interruption
    }
  }, [orbitTarget?.lat, orbitTarget?.lon]);

  return <div ref={containerRef} className="w-full h-full relative" />;
};

/** Live Google Street View Panorama Drawer synced to any clicked Site, Manhole, or Route Point */
const StreetViewDrawer: React.FC<{
  focus: FocusPoint;
  onClose: () => void;
  onJumpToStripSheet: (stripGroup: number) => void;
}> = ({ focus, onClose, onJumpToStripSheet }) => {
  const streetViewLib = useMapsLibrary('streetView');
  const panoContainerRef = useRef<HTMLDivElement | null>(null);
  const panoInstanceRef = useRef<google.maps.StreetViewPanorama | null>(null);
  const [svStatus, setSvStatus] = useState<'loading' | 'ok' | 'unavailable'>('loading');
  const [panoInfo, setPanoInfo] = useState<string>('');

  const focusKey = `${focus.lat.toFixed(6)},${focus.lon.toFixed(6)}`;

  useEffect(() => {
    if (!streetViewLib || !panoContainerRef.current) return;
    let cancelled = false;
    setSvStatus('loading');
    setPanoInfo('');

    try {
      const svService = new streetViewLib.StreetViewService();
      const outdoorSource =
        (streetViewLib as unknown as { StreetViewSource?: { OUTDOOR?: google.maps.StreetViewSource } })
          .StreetViewSource?.OUTDOOR ??
        window.google?.maps?.StreetViewSource?.OUTDOOR ??
        ('outdoor' as google.maps.StreetViewSource);

      svService.getPanorama(
        {
          location: { lat: focus.lat, lng: focus.lon },
          radius: 180,
          source: outdoorSource,
        },
        (data, status) => {
          if (cancelled) return;
          try {
            const statusText = String(status || '');
            if (statusText === 'OVER_QUERY_LIMIT') {
              window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
              setSvStatus('unavailable');
              return;
            }
            if (statusText === 'OK' && data?.location?.pano && panoContainerRef.current) {
              setSvStatus('ok');
              setPanoInfo(
                data.location.description ||
                  (data.imageDate ? `Captured ${data.imageDate}` : 'Street View Panorama')
              );
              if (!panoInstanceRef.current) {
                panoInstanceRef.current = new streetViewLib.StreetViewPanorama(
                  panoContainerRef.current,
                  {
                    pano: data.location.pano,
                    pov: { heading: focus.heading ?? 0, pitch: 0 },
                    zoom: 1,
                    addressControl: true,
                    fullscreenControl: false,
                    motionTracking: false,
                  }
                );
              } else {
                panoInstanceRef.current.setPano(data.location.pano);
                panoInstanceRef.current.setPov({ heading: focus.heading ?? 0, pitch: 0 });
              }
            } else {
              // Normal empty result in rural Nigeria — NEVER trigger quota banner!
              setSvStatus('unavailable');
            }
          } catch {
            setSvStatus('unavailable');
          }
        }
      );
    } catch {
      setSvStatus('unavailable');
    }

    return () => {
      cancelled = true;
    };
  }, [streetViewLib, focusKey, focus.heading]);

  return (
    <div className="w-[380px] shrink-0 bg-slate-950 border-l border-slate-800 flex flex-col h-full text-slate-100">
      <div className="px-3.5 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5 text-xs font-bold text-cyan-300 truncate">
            <Eye className="w-3.5 h-3.5 shrink-0" />
            <span>Street View · {focus.label}</span>
          </div>
          <div className="text-[11px] text-slate-400 truncate mt-0.5 font-mono">
            {focus.sublabel}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          aria-label="Close Street View"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="flex-1 relative bg-slate-900 min-h-0">
        <div
          ref={panoContainerRef}
          className={`w-full h-full ${svStatus === 'ok' ? 'block' : 'hidden'}`}
        />
        {svStatus === 'loading' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center text-xs text-slate-400">
            <div className="w-6 h-6 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin mb-3" />
            Querying nearest Google Street View panorama within 180 m…
          </div>
        )}
        {svStatus === 'unavailable' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
            <Compass className="w-8 h-8 text-slate-600 mb-3" />
            <div className="text-xs font-semibold text-slate-200">
              No Street View coverage at this coordinate
            </div>
            <p className="text-[11px] text-slate-400 mt-1.5 leading-relaxed">
              Google Street View has no outdoor road imagery within 180 m of{' '}
              <span className="font-mono text-slate-300">
                {focus.lat.toFixed(5)}°N, {focus.lon.toFixed(5)}°E
              </span>
              . Click an expressway node or inspect the 3D Photorealistic Globe.
            </p>
          </div>
        )}
      </div>

      <div className="px-3.5 py-2.5 border-t border-slate-800 bg-slate-950 flex items-center justify-between gap-2 text-[11px]">
        <span className="text-slate-400 truncate">{panoInfo || 'Outdoor Road Check'}</span>
        {focus.sheetGroup && (
          <button
            type="button"
            onClick={() => onJumpToStripSheet(focus.sheetGroup!)}
            className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white font-semibold rounded transition-colors whitespace-nowrap shrink-0"
          >
            Open Strip Sheet {4 + focus.sheetGroup}
          </button>
        )}
      </div>
    </div>
  );
};

/** Places API (New) Corridor Landmark Scanner (button-triggered only — never auto-runs or auto-confirms) */
const PlacesCorridorScannerButton: React.FC<{
  pkg: EngineeringPackage;
  onAddSuggestedLandmarks: (suggestions: RouteLandmark[]) => void;
  onScanMessage: (msg: string) => void;
}> = ({ pkg, onAddSuggestedLandmarks, onScanMessage }) => {
  const placesLib = useMapsLibrary('places');
  const [scanning, setScanning] = useState(false);

  const handleScanCorridor = useCallback(async () => {
    if (!placesLib || pkg.polyline.length < 2) {
      onScanMessage('Places library is still loading or route has no coordinates.');
      return;
    }

    setScanning(true);
    onScanMessage('Scanning Google Places (New) within 80 m along corridor…');

    try {
      // Sample up to 5 evenly spaced points along the active KMZ route (cost-conscious)
      const sampleCount = Math.min(5, Math.max(2, pkg.nodes.length));
      const sampleCoords: Array<{ lat: number; lng: number }> = [];
      for (let i = 0; i < sampleCount; i++) {
        const t = sampleCount === 1 ? 0.5 : i / (sampleCount - 1);
        const pt = interpolatePolyline(pkg.polyline, t);
        sampleCoords.push({ lat: pt.lat, lng: pt.lng });
      }

      const existingNames = new Set(
        pkg.landmarks.map((l) => l.name.trim().toLowerCase())
      );
      const found: RouteLandmark[] = [];
      const seenPlaceIds = new Set<string>();

      for (const center of sampleCoords) {
        const request = {
          fields: ['id', 'displayName', 'location', 'primaryType', 'types'],
          locationRestriction: {
            center,
            radius: 80, // Strict 80m corridor rule
          },
          includedTypes: [
            'church',
            'school',
            'gas_station',
            'supermarket',
            'bank',
            'local_government_office',
            'lodging',
            'bus_station',
            'hospital',
          ],
          maxResultCount: 6,
        };

        const response = await placesLib.Place.searchNearby(request);
        const places = response?.places || [];

        for (const p of places) {
          const name = (p.displayName || '').trim();
          const loc = p.location;
          if (!name || !loc) continue;
          const placeId = p.id || `${name}-${loc.lat()}`;
          if (seenPlaceIds.has(placeId) || existingNames.has(name.toLowerCase())) continue;

          const lat = loc.lat();
          const lon = loc.lng();
          const proj =
            pkg.routeGeometries && pkg.routeGeometries.length > 0
              ? projectPointOntoRoutes(lat, lon, pkg.routeGeometries)
              : (() => {
                  const p = projectPointOntoRoute(lat, lon, pkg.polyline);
                  return {
                    ...p,
                    cumulativeChainage: p.chainage,
                    routeGeometryId: undefined as string | undefined,
                  };
                })();
          if (proj.offsetMeters > 80) continue;

          // Match nearest HH node
          let bestNodeId = pkg.nodes[0]?.id || 'HH01';
          let bestDist = Infinity;
          for (const n of pkg.nodes) {
            const d = haversineMeters(lat, lon, n.lat, n.lon);
            if (d < bestDist) {
              bestDist = d;
              bestNodeId = n.id;
            }
          }

          seenPlaceIds.add(placeId);
          existingNames.add(name.toLowerCase());

          found.push({
            id: `lm-places-${Date.now()}-${found.length + 1}`,
            name,
            category: inferLandmarkCategoryFromName(name, p.types || []),
            nearNodeId: bestNodeId,
            side: proj.side,
            lat: Number(lat.toFixed(6)),
            lon: Number(lon.toFixed(6)),
            chainage: proj.cumulativeChainage,
            offsetMeters: proj.offsetMeters,
            routeGeometryId: proj.routeGeometryId,
            source: 'suggested', // Strictly marked "suggested", NEVER auto-confirmed!
            confirmed: false,
            placeId: p.id || undefined,
          });
        }
      }

      if (found.length === 0) {
        // Never invent anything — explicitly report no suggestions found!
        onScanMessage(
          'No suggestions found in Google Places within 80 m of this corridor. Pin landmarks in KMZ or add manually in CAD Edit Mode.'
        );
      } else {
        onAddSuggestedLandmarks(found);
        onScanMessage(
          `Found ${found.length} Google Places suggestion(s) (unconfirmed). Review & Confirm or Dismiss them in the left CAD Tools panel.`
        );
      }
    } catch (err) {
      if (isQuotaError(err)) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        onScanMessage('Google Maps Platform quota limit reached during Places scan.');
      } else {
        onScanMessage(
          'No suggestions returned from Google Places for this rural corridor. Pin landmarks in KMZ or add manually.'
        );
      }
    } finally {
      setScanning(false);
    }
  }, [placesLib, pkg, onAddSuggestedLandmarks, onScanMessage]);

  return (
    <button
      type="button"
      onClick={handleScanCorridor}
      disabled={scanning || !placesLib}
      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-amber-500/15 text-amber-200 border border-amber-500/40 rounded hover:bg-amber-500/25 disabled:opacity-50 transition-colors whitespace-nowrap"
    >
      <Search className="w-3.5 h-3.5" />
      {scanning ? 'Scanning 80m Corridor…' : 'Scan Places (80m)'}
    </button>
  );
};

export const GoogleEarthGlobeView: React.FC<GoogleEarthGlobeViewProps> = ({
  pkg,
  onJumpToStripSheet,
  onAddSuggestedLandmarks,
}) => {
  const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
  const [viewMode, setViewMode] = useState<'3d' | '2d'>(() =>
    checkWebGL2Available() ? '3d' : '2d'
  );
  const [globeStyle, setGlobeStyle] = useState<'HYBRID' | 'SATELLITE'>('HYBRID');
  const [showNeonArcs, setShowNeonArcs] = useState(true);
  const [simActive, setSimActive] = useState(true);
  const [simSpeed, setSimSpeed] = useState<1 | 2 | 4>(1);
  const [flyoverTick, setFlyoverTick] = useState(0);
  const [webglFallbackNote, setWebglFallbackNote] = useState(false);
  const [mapsLoadFailed, setMapsLoadFailed] = useState(false);
  const [scanNotice, setScanNotice] = useState<string | null>(null);

  const [focusPoint, setFocusPoint] = useState<FocusPoint | null>(() => {
    const firstSite = pkg.sites[0];
    if (!firstSite) return null;
    return {
      label: `${firstSite.siteId} — ${firstSite.role} Tower`,
      sublabel: `Port ${firstSite.port} · ${firstSite.lat.toFixed(6)}°N, ${firstSite.lon.toFixed(6)}°E`,
      lat: firstSite.lat,
      lon: firstSite.lon,
    };
  });

  const [showStreetView, setShowStreetView] = useState<boolean>(true);

  const defaultCenter = useMemo(() => {
    if (pkg.polyline.length === 0) return { lat: 5.55, lng: 6.95 };
    const mid = pkg.polyline[Math.floor(pkg.polyline.length / 2)];
    return { lat: mid[0], lng: mid[1] };
  }, [pkg.id, pkg.polyline]);

  const handleSelectPoint = useCallback((pt: FocusPoint) => {
    setFocusPoint(pt);
    setShowStreetView(true);
  }, []);

  if (!apiKey || mapsLoadFailed) {
    return (
      <div className="flex-1 flex flex-col h-full min-h-0">
        {mapsLoadFailed && (
          <div className="px-4 py-2 bg-amber-950 text-amber-100 border-b border-amber-800 text-xs flex items-center justify-between">
            <span>
              Google Maps Platform script could not be loaded in this session — switched to Satellite HLD Map fallback.
            </span>
            <button
              type="button"
              onClick={() => setMapsLoadFailed(false)}
              className="underline font-semibold ml-3"
            >
              Retry Google Maps
            </button>
          </div>
        )}
        <SatelliteHldMap pkg={pkg} onJumpToStripSheet={onJumpToStripSheet} />
      </div>
    );
  }

  return (
    <APIProvider
      apiKey={apiKey}
      version="beta"
      language="en"
      region="NG"
      libraries={['maps', 'marker', 'places']}
      onError={() => setMapsLoadFailed(true)}
    >
      <div className="flex-1 flex flex-col h-full min-h-0 bg-slate-950 text-slate-100">
        {/* TOP 3D GLOBE & TELECOM SIMULATION CONTROL BAR */}
        <div className="px-4 py-2.5 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2">
            {/* 3D Earth vs 2D Satellite Toggle */}
            <div className="inline-flex rounded-md border border-slate-700 overflow-hidden bg-slate-950">
              <button
                type="button"
                onClick={() => {
                  setWebglFallbackNote(false);
                  setViewMode('3d');
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                  viewMode === '3d'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <Globe2 className="w-3.5 h-3.5" />
                3D Earth Globe
              </button>
              <button
                type="button"
                onClick={() => setViewMode('2d')}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                  viewMode === '2d'
                    ? 'bg-cyan-600 text-white'
                    : 'text-slate-300 hover:bg-slate-800'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                2D Hybrid
              </button>
            </div>

            {viewMode === '3d' && (
              <button
                type="button"
                onClick={() =>
                  setGlobeStyle((s) => (s === 'HYBRID' ? 'SATELLITE' : 'HYBRID'))
                }
                className="px-2.5 py-1.5 text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 rounded border border-slate-700 transition-colors"
              >
                Labels: {globeStyle === 'HYBRID' ? 'On' : 'Off'}
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowNeonArcs((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded border transition-colors ${
                showNeonArcs
                  ? 'bg-fuchsia-600/20 text-fuchsia-200 border-fuchsia-500/50'
                  : 'bg-slate-800 text-slate-400 border-slate-700'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              Neon Telecom Arcs
            </button>

            <button
              type="button"
              onClick={() => setSimActive((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded border transition-colors ${
                simActive
                  ? 'bg-cyan-600/20 text-cyan-200 border-cyan-500/50'
                  : 'bg-slate-800 text-slate-300 border-slate-700'
              }`}
            >
              {simActive ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {simActive ? 'Simulating' : 'Paused'}
            </button>

            <button
              type="button"
              onClick={() => setSimSpeed((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))}
              className="px-2 py-1.5 text-[11px] font-mono font-bold bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded border border-slate-700"
              title="Cycle optical simulation speed"
            >
              {simSpeed}x
            </button>

            {viewMode === '3d' && (
              <button
                type="button"
                onClick={() => setFlyoverTick((t) => t + 1)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold bg-blue-600 hover:bg-blue-500 text-white rounded transition-colors"
              >
                <Navigation className="w-3.5 h-3.5" />
                Fly Route
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <PlacesCorridorScannerButton
              pkg={pkg}
              onAddSuggestedLandmarks={onAddSuggestedLandmarks}
              onScanMessage={setScanNotice}
            />

            <button
              type="button"
              onClick={() => setShowStreetView((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold rounded border transition-colors ${
                showStreetView
                  ? 'bg-emerald-600/25 text-emerald-200 border-emerald-500/50'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              Street View
            </button>
          </div>
        </div>

        {/* Optional Status Strip for Places Scan or WebGL Fallback */}
        {(scanNotice || webglFallbackNote) && (
          <div className="px-4 py-1.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between gap-3 text-[11px]">
            <span className="text-amber-200">
              {scanNotice ||
                'WebGL2 is unavailable in this browser context — showing 2D Google Hybrid Satellite with Neon Telecom Route Simulation.'}
            </span>
            <button
              type="button"
              onClick={() => {
                setScanNotice(null);
                setWebglFallbackNote(false);
              }}
              className="text-slate-400 hover:text-white"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* MAIN SPLIT VIEW: 3D GLOBE / 2D MAP + LIVE STREET VIEW DRAWER */}
        <div className="flex-1 flex min-h-0 overflow-hidden relative">
          <div className="flex-1 relative min-w-0 h-full">
            {viewMode === '3d' ? (
              <Photorealistic3DGlobe
                pkg={pkg}
                globeMode={globeStyle}
                showNeonArcs={showNeonArcs}
                simActive={simActive}
                simSpeed={simSpeed}
                flyoverTick={flyoverTick}
                orbitTarget={focusPoint}
                onSelectPoint={handleSelectPoint}
                onWebGLFailure={() => {
                  setWebglFallbackNote(true);
                  setViewMode('2d');
                }}
              />
            ) : (
              <GoogleMap
                style={{ width: '100%', height: '100%' }}
                defaultCenter={defaultCenter}
                defaultZoom={13}
                mapId="DEMO_MAP_ID"
                mapTypeId="hybrid"
                gestureHandling="greedy"
                internalUsageAttributionIds={ATTRIBUTION_IDS}
                onClick={(ev) => {
                  const ll = ev.detail.latLng;
                  if (ll) {
                    handleSelectPoint({
                      label: 'Corridor Point',
                      sublabel: `${ll.lat.toFixed(6)}°N, ${ll.lng.toFixed(6)}°E`,
                      lat: ll.lat,
                      lon: ll.lng,
                    });
                  }
                }}
              >
                <Map2DVectorOverlay
                  pkg={pkg}
                  simActive={simActive}
                  simSpeed={simSpeed}
                  showNeonArcs={showNeonArcs}
                />

                {/* Tower Sites (AdvancedMarker) */}
                {pkg.sites.map((site) => (
                  <AdvancedMarker
                    key={site.siteId}
                    position={{ lat: site.lat, lng: site.lon }}
                    title={`${site.siteId} (${site.role})`}
                    onClick={() =>
                      handleSelectPoint({
                        label: `${site.siteId} — ${site.role} Tower`,
                        sublabel: `Port ${site.port} · ${site.lat.toFixed(6)}°N, ${site.lon.toFixed(6)}°E`,
                        lat: site.lat,
                        lon: site.lon,
                      })
                    }
                  >
                    <div className="px-2 py-0.5 rounded bg-rose-600 text-white text-[10px] font-bold font-mono border border-white shadow-md">
                      {site.siteId}
                    </div>
                  </AdvancedMarker>
                ))}

                {/* Manholes & Joint Boxes */}
                {pkg.nodes.map((node, idx) => (
                  <AdvancedMarker
                    key={node.id}
                    position={{ lat: node.lat, lng: node.lon }}
                    title={`${node.id} (${node.cumulativeMeters}m)`}
                    onClick={() => {
                      const nextN = pkg.nodes[Math.min(pkg.nodes.length - 1, idx + 1)];
                      handleSelectPoint({
                        label: `${node.id}${node.jointCode ? ` · ${node.jointCode}` : ''}`,
                        sublabel: `Chainage ${node.cumulativeMeters.toLocaleString()}m · ${node.roadName}`,
                        lat: node.lat,
                        lon: node.lon,
                        sheetGroup: node.sheetGroup,
                        heading: nextN
                          ? computeBearing(node.lat, node.lon, nextN.lat, nextN.lon)
                          : 0,
                      });
                    }}
                  >
                    <div
                      className={`w-3.5 h-3.5 rounded-sm border border-white shadow ${
                        node.isJointBox ? 'bg-amber-400' : 'bg-cyan-400'
                      }`}
                    />
                  </AdvancedMarker>
                ))}

                {/* Pinned & Suggested Landmarks */}
                {pkg.landmarks
                  .filter((l) => typeof l.lat === 'number' && typeof l.lon === 'number')
                  .map((lm) => (
                    <AdvancedMarker
                      key={lm.id}
                      position={{ lat: lm.lat!, lng: lm.lon! }}
                      title={`${lm.name} (${lm.source || 'pinned'})`}
                      onClick={() =>
                        handleSelectPoint({
                          label: lm.name,
                          sublabel: `${lm.source === 'suggested' ? 'Google Places Suggestion' : 'Pinned Landmark'} · ${lm.offsetMeters ?? 0}m ${lm.side}`,
                          lat: lm.lat!,
                          lon: lm.lon!,
                        })
                      }
                    >
                      <div
                        className={`px-1.5 py-0.5 rounded text-[9px] font-semibold shadow border ${
                          lm.source === 'suggested' && !lm.confirmed
                            ? 'bg-amber-950/90 text-amber-200 border-amber-400 border-dashed'
                            : 'bg-emerald-900/90 text-emerald-100 border-emerald-300'
                        }`}
                      >
                        {lm.name}
                      </div>
                    </AdvancedMarker>
                  ))}
              </GoogleMap>
            )}

            {/* Quick Site Fly-To Bar (Bottom-Left Floating Overlay) */}
            <div className="absolute bottom-3 left-3 z-10 flex items-center gap-1.5 bg-slate-950/85 backdrop-blur-sm border border-slate-700/80 rounded-md px-2.5 py-1.5 shadow-lg">
              <Radio className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                Jump:
              </span>
              {pkg.sites.map((s) => (
                <button
                  key={`fly-${s.siteId}`}
                  type="button"
                  onClick={() =>
                    handleSelectPoint({
                      label: `${s.siteId} — ${s.role} Tower`,
                      sublabel: `Port ${s.port} · ${s.lat.toFixed(6)}°N, ${s.lon.toFixed(6)}°E`,
                      lat: s.lat,
                      lon: s.lon,
                    })
                  }
                  className="px-2 py-0.5 text-[11px] font-mono font-semibold text-cyan-200 bg-slate-800 hover:bg-cyan-700 hover:text-white rounded transition-colors"
                >
                  {s.siteId}
                </button>
              ))}
              {viewMode === '3d' && (
                <button
                  type="button"
                  onClick={() => setFlyoverTick((t) => t + 1)}
                  className="p-1 text-slate-300 hover:text-cyan-300 rounded"
                  title="Replay 3D corridor flyover"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {showStreetView && focusPoint && (
            <StreetViewDrawer
              focus={focusPoint}
              onClose={() => setShowStreetView(false)}
              onJumpToStripSheet={onJumpToStripSheet}
            />
          )}
        </div>
      </div>
    </APIProvider>
  );
};
