import React, { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { EngineeringPackage } from '../types/engineering';
import { getPackageRoutePolylines } from '../lib/utmGeometry';
import { Layers, Maximize2 } from 'lucide-react';

interface SatelliteHldMapProps {
  pkg: EngineeringPackage;
  onJumpToStripSheet: (stripGroup: number) => void;
}

export const SatelliteHldMap: React.FC<SatelliteHldMapProps> = ({
  pkg,
  onJumpToStripSheet,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const [basemap, setBasemap] = useState<'satellite' | 'street'>('satellite');
  const tileLayerRef = useRef<L.TileLayer | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [5.555, 6.945],
      zoom: 12,
      zoomControl: true,
    });

    mapRef.current = map;
    layerGroupRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  // Swap basemap tiles cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const url =
      basemap === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

    const attribution =
      basemap === 'satellite'
        ? 'Imagery © Esri, Maxar, Earthstar Geographics'
        : '© OpenStreetMap contributors';

    tileLayerRef.current = L.tileLayer(url, {
      maxZoom: 19,
      attribution,
    }).addTo(map);
  }, [basemap]);

  // Render route polyline, sites, handholes, and joint boxes
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const routePolylines = getPackageRoutePolylines(pkg);
    routePolylines.forEach((pts) => {
      if (pts.length >= 2) {
        L.polyline(pts, {
          color: '#facc15',
          weight: 4.5,
          opacity: 0.95,
        }).addTo(group);
      }
    });

    // Handholes & Joint Boxes
    pkg.nodes.forEach((node) => {
      const marker = L.circleMarker([node.lat, node.lon], {
        radius: node.isJointBox ? 7 : 5,
        fillColor: node.isJointBox ? '#f97316' : '#ffffff',
        color: '#0f172a',
        weight: 2,
        fillOpacity: 1,
      });

      const popupEl = document.createElement('div');
      popupEl.style.fontFamily = 'Public Sans, sans-serif';
      popupEl.style.fontSize = '12px';
      popupEl.style.minWidth = '185px';
      popupEl.innerHTML = `
        <div style="font-weight:700;color:#0f172a;margin-bottom:4px;">
          ${node.printedLabel || node.id}${node.jointCode ? ` · Joint ${node.jointCode}` : ''}
        </div>
        <div style="color:#475569;margin-bottom:2px;">${node.roadName}</div>
        <div style="font-family:JetBrains Mono,monospace;font-size:11px;color:#0f172a;margin-bottom:6px;">
          Interval: ${node.intervalMeters}m · Cum: ${node.cumulativeMeters.toLocaleString()}m<br/>
          ${node.lat.toFixed(6)}°N, ${node.lon.toFixed(6)}°E
        </div>
      `;

      const btn = document.createElement('button');
      btn.textContent = `Open Strip Sheet ${4 + node.sheetGroup}`;
      btn.style.cssText =
        'background:#1d4ed8;color:#ffffff;border:none;border-radius:4px;padding:5px 10px;font-size:11px;font-weight:600;cursor:pointer;width:100%;';
      btn.onclick = () => onJumpToStripSheet(node.sheetGroup);
      popupEl.appendChild(btn);

      marker.bindPopup(popupEl);
      marker.addTo(group);
    });

    // Cell Tower Sites
    pkg.sites.forEach((site) => {
      const siteMarker = L.circleMarker([site.lat, site.lon], {
        radius: 9,
        fillColor: '#dc2626',
        color: '#ffffff',
        weight: 2.5,
        fillOpacity: 1,
      });
      siteMarker.bindPopup(`
        <div style="font-family:Public Sans,sans-serif;font-size:12px;">
          <div style="font-weight:800;color:#dc2626;">${site.siteId} (Port ${site.port})</div>
          <div style="color:#334155;margin-top:2px;">${site.role} · ${pkg.meta.cableSpec}</div>
          <div style="font-family:JetBrains Mono,monospace;font-size:11px;margin-top:4px;">
            ${site.lat.toFixed(6)}°N, ${site.lon.toFixed(6)}°E
          </div>
        </div>
      `);
      siteMarker.addTo(group);
    });

    // Fit map bounds to all independent routes & sites
    const allCoords: Array<[number, number]> = [
      ...routePolylines.flat(),
      ...pkg.sites.map((s) => [s.lat, s.lon] as [number, number]),
    ];
    if (allCoords.length >= 2) {
      map.fitBounds(L.latLngBounds(allCoords), { padding: [48, 48] });
    }
  }, [pkg, onJumpToStripSheet]);

  const handleFitBounds = () => {
    const map = mapRef.current;
    const allCoords = getPackageRoutePolylines(pkg).flat();
    if (!map || allCoords.length < 2) return;
    map.fitBounds(L.latLngBounds(allCoords), { padding: [48, 48] });
  };

  const totalMeters =
    pkg.nodes[pkg.nodes.length - 1]?.cumulativeMeters ||
    pkg.routes.reduce((s, r) => s + r.lengthMeters, 0);

  return (
    <div className="relative w-full h-full flex flex-col bg-slate-900">
      {/* Compact Map Controls Strip */}
      <div className="flex items-center justify-between px-4 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-3 text-xs text-slate-600 min-w-0">
          <span className="font-semibold text-slate-900 truncate">
            HLD Corridor Map — {pkg.meta.fibreCode}
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">
            {(totalMeters / 1000).toFixed(2)} km
          </span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{pkg.sites.length} Sites</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums">{pkg.nodes.length} Handholes</span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center p-0.5 bg-slate-100 rounded-md border border-slate-200">
            <button
              type="button"
              onClick={() => setBasemap('satellite')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                basemap === 'satellite'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Satellite
            </button>
            <button
              type="button"
              onClick={() => setBasemap('street')}
              className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                basemap === 'street'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Street Map
            </button>
          </div>
          <button
            type="button"
            onClick={handleFitBounds}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            Fit Route
          </button>
        </div>
      </div>

      {/* Live Leaflet Map Container */}
      <div className="relative flex-1 min-h-0">
        <div ref={containerRef} className="w-full h-full z-0" />

        {/* Subtle Bottom-Left Map Legend */}
        <div className="absolute bottom-4 left-4 z-[400] bg-white/95 border border-slate-200 rounded-md px-3.5 py-2.5 text-xs text-slate-700 shadow-sm">
          <div className="flex items-center gap-1.5 font-semibold text-slate-900 mb-1.5">
            <Layers className="w-3.5 h-3.5 text-slate-500" />
            Click any manhole to open its CAD strip sheet
          </div>
          <div className="flex items-center gap-4">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
              Cell Tower Site
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-white border-2 border-slate-900 inline-block" />
              Handhole (HH)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-orange-500 border border-slate-900 inline-block" />
              Joint Box (JO)
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
