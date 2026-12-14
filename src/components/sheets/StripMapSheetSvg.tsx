import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AssetSymbolKind,
  EngineeringPackage,
  LandmarkCategory,
  SceneObject,
} from '../../types/engineering';
import { buildSheetSceneGraph, Pt2D } from '../../lib/utmGeometry';
import {
  CulvertCrossingInset,
  DrainageCrossingInset,
  LongitudinalCrossingInset,
  NorthCompassSvg,
  PipeOccupationInset,
  ThrustBoringInset,
  TitleBlockSvg,
  TrenchCrossSectionInset,
} from './TitleBlockSvg';

export type CadToolMode = 'select' | 'correct' | 'add-landmark' | 'place-symbol' | 'draw-road';

export interface StripCanvasEditCallbacks {
  editMode: boolean;
  activeTool: CadToolMode;
  activeSymbolKind: AssetSymbolKind;
  selectedObjectId: string | null;
  draftRoadPoints: Pt2D[];
  onSelectObject: (obj: SceneObject | null) => void;
  onMoveObject: (stripGroup: number, objectId: string, x: number, y: number) => void;
  onCanvasPlaceObject: (
    stripGroup: number,
    x: number,
    y: number,
    tool: 'add-landmark' | 'place-symbol',
    symbolKind: AssetSymbolKind
  ) => void;
  onAddDraftRoadPoint: (pt: Pt2D) => void;
}

interface StripMapSheetProps {
  pkg: EngineeringPackage;
  stripGroupIndex: number;
  sheetNumber: number;
  totalSheets: number;
  matchIn?: string;
  matchOut?: string;
  editCallbacks?: StripCanvasEditCallbacks;
}

const LANDMARK_FILLS: Record<LandmarkCategory, { fill: string; text: string }> = {
  junction: { fill: '#1d4ed8', text: '#ffffff' },
  market: { fill: '#15803d', text: '#ffffff' },
  school: { fill: '#f59e0b', text: '#0f172a' },
  church: { fill: '#0284c7', text: '#ffffff' },
  station: { fill: '#facc15', text: '#0f172a' },
  government: { fill: '#7c3aed', text: '#ffffff' },
  hotel: { fill: '#0d9488', text: '#ffffff' },
  bank: { fill: '#0f766e', text: '#ffffff' },
  bus_stop: { fill: '#ea580c', text: '#ffffff' },
  farm: { fill: '#16a34a', text: '#ffffff' },
  commercial: { fill: '#f97316', text: '#0f172a' },
  building: { fill: '#e2e8f0', text: '#0f172a' },
};

function getNormalAt(pts: Pt2D[], idx: number): Pt2D {
  const prev = pts[Math.max(0, idx - 1)];
  const next = pts[Math.min(pts.length - 1, idx + 1)];
  const dx = next.x - prev.x;
  const dy = next.y - prev.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

function offsetPolyline(pts: Pt2D[], dist: number): Pt2D[] {
  return pts.map((p, i) => {
    const n = getNormalAt(pts, i);
    return {
      x: Math.round(p.x + n.x * dist),
      y: Math.round(p.y + n.y * dist),
    };
  });
}

function renderCustomSymbolGlyph(kind: AssetSymbolKind) {
  switch (kind) {
    case 'handhole':
      return (
        <g>
          <rect x={-11} y={-11} width={22} height={22} fill="#0f172a" stroke="#ffffff" strokeWidth={1.6} />
          <text x={0} y={4} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#ffffff" fontFamily="JetBrains Mono, monospace">
            HH
          </text>
        </g>
      );
    case 'joint-box':
      return (
        <g>
          <rect x={-12} y={-12} width={24} height={24} fill="#fef3c7" stroke="#d97706" strokeWidth={2} />
          <text x={0} y={4} textAnchor="middle" fontSize={9} fontWeight={800} fill="#92400e" fontFamily="JetBrains Mono, monospace">
            JB
          </text>
        </g>
      );
    case 'tower':
      return (
        <g stroke="#dc2626" strokeWidth={2} fill="none">
          <polygon points="0,-16 -10,12 10,12" />
          <line x1={-6} y1={2} x2={6} y2={2} />
          <circle cx={0} cy={-16} r={2.5} fill="#dc2626" />
        </g>
      );
    case 'culvert':
      return (
        <g stroke="#0369a1" strokeWidth={2} fill="none">
          <line x1={-14} y1={-8} x2={14} y2={-8} />
          <line x1={-14} y1={8} x2={14} y2={8} />
          <path d="M -18,-12 L -14,-8 L -14,8 L -18,12 M 18,-12 L 14,-8 L 14,8 L 18,12" />
        </g>
      );
    case 'thrustbore':
      return (
        <g stroke="#a21caf" strokeWidth={2.2} fill="none">
          <line x1={-16} y1={10} x2={16} y2={-10} strokeDasharray="4 2" />
          <circle cx={0} cy={0} r={5} fill="#fae8ff" stroke="#a21caf" strokeWidth={1.6} />
        </g>
      );
    default: {
      const cat: LandmarkCategory =
        kind === 'market' || kind === 'church' || kind === 'station' || kind === 'school'
          ? kind
          : 'commercial';
      const style = LANDMARK_FILLS[cat];
      return (
        <g>
          <rect x={-12} y={-10} width={24} height={20} rx={3} fill={style.fill} stroke="#0f172a" strokeWidth={1.2} />
          <circle cx={0} cy={0} r={3.5} fill={style.text} />
        </g>
      );
    }
  }
}

/**
 * Renders Sheets 5..(N-1): Deterministic UTM + Douglas-Peucker Left-to-Right Strip-Map CAD Sheets.
 * Supports full interactive Edit Mode (Select, Drag, Place Landmarks/Symbols, Redraw Roads)
 * with persistent `source: 'user-edit'` overrides that are never overwritten on regeneration.
 */
export const StripMapSheetSvg: React.FC<StripMapSheetProps> = ({
  pkg,
  stripGroupIndex,
  sheetNumber,
  totalSheets,
  matchIn,
  matchOut,
  editCallbacks,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState<{
    id: string;
    startSvgX: number;
    startSvgY: number;
    origX: number;
    origY: number;
    curX: number;
    curY: number;
  } | null>(null);

  const isHighway = pkg.meta.draftingStyle === 'HIGHWAY_LONGHAUL';
  const isIciem = pkg.meta.titleBlockStyle === 'BAYOBAB_ICHIEM';

  const scene = useMemo(
    () => buildSheetSceneGraph(pkg, stripGroupIndex, matchIn, matchOut),
    [pkg, stripGroupIndex, matchIn, matchOut]
  );

  const groupNodes = useMemo(
    () => pkg.nodes.filter((n) => n.sheetGroup === stripGroupIndex),
    [pkg.nodes, stripGroupIndex]
  );

  const hasDrainage = useMemo(
    () =>
      scene.objects.some(
        (o) => o.type === 'crossing' && o.meta?.crossingKind === 'DRAINAGE'
      ),
    [scene.objects]
  );
  const hasCulvert = useMemo(
    () =>
      scene.objects.some(
        (o) => o.type === 'crossing' && o.meta?.crossingKind === 'CULVERT'
      ),
    [scene.objects]
  );

  const editMode = Boolean(editCallbacks?.editMode);
  const activeTool = editCallbacks?.activeTool || 'select';
  const selectedId = editCallbacks?.selectedObjectId || null;

  const clientToSvgPoint = useCallback((clientX: number, clientY: number): Pt2D => {
    const svg = svgRef.current;
    if (!svg) return { x: 700, y: 400 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 700, y: 400 };
    const local = pt.matrixTransform(ctm.inverse());
    return {
      x: Math.round(Math.max(48, Math.min(1350, local.x))),
      y: Math.round(Math.max(48, Math.min(940, local.y))),
    };
  }, []);

  const handleObjectPointerDown = (
    e: React.PointerEvent,
    obj: SceneObject
  ) => {
    if (!editMode || (activeTool !== 'select' && activeTool !== 'correct') || !editCallbacks) return;
    e.stopPropagation();
    editCallbacks.onSelectObject(obj);
    if (activeTool === 'correct') return;
    const pt = clientToSvgPoint(e.clientX, e.clientY);
    setDragging({
      id: obj.id,
      startSvgX: pt.x,
      startSvgY: pt.y,
      origX: obj.x,
      origY: obj.y,
      curX: obj.x,
      curY: obj.y,
    });
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
  };

  const handleSvgPointerMove = (e: React.PointerEvent) => {
    if (!dragging) return;
    const pt = clientToSvgPoint(e.clientX, e.clientY);
    const nextX = Math.round(Math.max(60, Math.min(1340, dragging.origX + (pt.x - dragging.startSvgX))));
    const nextY = Math.round(Math.max(60, Math.min(920, dragging.origY + (pt.y - dragging.startSvgY))));
    setDragging((prev) => (prev ? { ...prev, curX: nextX, curY: nextY } : null));
  };

  const handleSvgPointerUp = () => {
    if (!dragging || !editCallbacks) return;
    const { id, curX, curY, origX, origY } = dragging;
    setDragging(null);
    if (curX !== origX || curY !== origY) {
      editCallbacks.onMoveObject(stripGroupIndex, id, curX, curY);
    }
  };

  const handleBackgroundClick = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!editMode || !editCallbacks) return;
    const pt = clientToSvgPoint(e.clientX, e.clientY);
    if (activeTool === 'select') {
      editCallbacks.onSelectObject(null);
    } else if (activeTool === 'add-landmark' || activeTool === 'place-symbol') {
      editCallbacks.onCanvasPlaceObject(
        stripGroupIndex,
        pt.x,
        pt.y,
        activeTool,
        editCallbacks.activeSymbolKind
      );
    } else if (activeTool === 'draw-road') {
      editCallbacks.onAddDraftRoadPoint(pt);
    }
  };

  const toPointsStr = (pts: Pt2D[]) => pts.map((p) => `${p.x},${p.y}`).join(' ');

  // Parallel road corridor offset cleanly below the left-to-right fiber line
  const roadNear = offsetPolyline(scene.corridorPoints, 16);
  const roadMid = offsetPolyline(scene.corridorPoints, isHighway ? 34 : 30);
  const roadFar = offsetPolyline(scene.corridorPoints, isHighway ? 52 : 44);

  // Label road along road line ONCE per sheet, and repeat whenever road name changes along nodes!
  const roadLabels = useMemo(() => {
    const labels: Array<{ name: string; x: number; y: number; angle: number }> = [];
    const nodeObjs = scene.objects.filter(
      (o) => o.type === 'handhole' || o.type === 'joint-box'
    );
    let lastRoad = '';
    nodeObjs.forEach((nObj, idx) => {
      const rName = String(nObj.meta?.roadName || '').trim();
      if (!rName || rName === lastRoad) return;
      lastRoad = rName;
      const ax = nObj.anchorX ?? nObj.x;
      const ay = nObj.anchorY ?? nObj.y;
      const nextAnchor = nodeObjs[idx + 1];
      const bx = nextAnchor ? nextAnchor.anchorX ?? nextAnchor.x : scene.exitPt.x;
      const by = nextAnchor ? nextAnchor.anchorY ?? nextAnchor.y : scene.exitPt.y;
      let ang = (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
      if (ang < -90 || ang > 90) ang += 180;
      labels.push({
        name: rName,
        x: Math.round((ax + bx) / 2),
        y: Math.round((ay + by) / 2) + (isHighway ? 38 : 34),
        angle: Math.round(ang),
      });
    });
    if (labels.length === 0) {
      const midIdx = Math.floor(roadMid.length / 2);
      const midPt = roadMid[midIdx] || { x: 700, y: 420 };
      labels.push({
        name: groupNodes[0]?.roadName || 'Main Corridor',
        x: midPt.x,
        y: midPt.y + 4,
        angle: 0,
      });
    }
    return labels;
  }, [scene.objects, scene.exitPt, roadMid, groupNodes, isHighway]);

  const count = Math.max(groupNodes.length, 1);

  const getObjCoords = (obj: SceneObject): Pt2D =>
    dragging && dragging.id === obj.id
      ? { x: dragging.curX, y: dragging.curY }
      : { x: obj.x, y: obj.y };

  const cursorClass = !editMode
    ? 'cursor-default'
    : activeTool === 'select'
      ? 'cursor-move'
      : activeTool === 'correct'
        ? 'cursor-crosshair'
        : 'cursor-crosshair';

  return (
    <svg
      ref={svgRef}
      viewBox="0 0 1400 990"
      className={`w-full h-full bg-white block select-none ${cursorClass}`}
      xmlns="http://www.w3.org/2000/svg"
      onPointerMove={handleSvgPointerMove}
      onPointerUp={handleSvgPointerUp}
      onClick={handleBackgroundClick}
    >
      <defs>
        <pattern
          id="buildingHatch"
          width="6"
          height="6"
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <rect width="6" height="6" fill="#f1f5f9" />
          <line x1="0" y1="0" x2="0" y2="6" stroke="#64748b" strokeWidth="1.4" />
        </pattern>
      </defs>

      {/* Outer CAD Drawing Border */}
      <rect x={22} y={22} width={1356} height={946} fill="#ffffff" stroke="#0f172a" strokeWidth={2.4} />
      <rect x={29} y={29} width={1342} height={932} fill="none" stroke="#0f172a" strokeWidth={1} />

      {/* Subtle Edit Mode Grid Overlay */}
      {editMode && (
        <g opacity={0.18} pointerEvents="none">
          {Array.from({ length: 26 }, (_, i) => (
            <line key={`gx-${i}`} x1={60 + i * 50} y1={35} x2={60 + i * 50} y2={955} stroke="#0284c7" strokeWidth={0.5} />
          ))}
          {Array.from({ length: 18 }, (_, i) => (
            <line key={`gy-${i}`} x1={35} y1={60 + i * 50} x2={1365} y2={60 + i * 50} stroke="#0284c7" strokeWidth={0.5} />
          ))}
        </g>
      )}

      {/* Top-Left Sheet Engineering Metadata Header */}
      <text
        x={48}
        y={54}
        fontSize={11.5}
        fontWeight={700}
        fill="#334155"
        fontFamily="JetBrains Mono, monospace"
      >
        {pkg.meta.fibreCode} · STRIP {stripGroupIndex} ({groupNodes[0]?.id || 'HH01'}–
        {groupNodes[count - 1]?.id || 'HH01'}) · UTM Z{scene.utmZone}N ·{' '}
        {scene.simplifiedVertexCount} VERTICES · {pkg.meta.cableSpec}
      </text>

      {/* Explicit Gap Warning when no landmark exists within 300m of route (Rule 1: Flag gaps, never invent!) */}
      {scene.landmarkGapWarning && (
        <g transform="translate(48, 66)">
          <rect x={0} y={0} width={456} height={24} rx={3} fill="#fffbeb" stroke="#d97706" strokeWidth={1.1} />
          <text x={10} y={15.5} fontSize={10} fontWeight={700} fill="#92400e" fontFamily="JetBrains Mono, monospace">
            GAP FLAG: No confirmed landmark within 300m on this sheet — pin in KMZ or add in Edit Mode
          </text>
        </g>
      )}

      {/* Dynamically Oriented North Compass Arrow (matches left-to-right sheet rotation!) */}
      <NorthCompassSvg x={1312} y={96} rotationDeg={scene.northRotationDeg} />

      {/* Highway Pipe Occupation Inset */}
      {isHighway && <PipeOccupationInset x={1178} y={142} />}

      {/* User-Traced KMZ "Roads" & Custom User-Edited Roads Clipped to ~100m Corridor */}
      {scene.tracedRoads.map((road) => (
        <g key={road.id}>
          <polyline
            points={toPointsStr(road.points)}
            fill="none"
            stroke={road.source === 'user-edit' ? '#0284c7' : '#475569'}
            strokeWidth={14}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={0.16}
          />
          <polyline
            points={toPointsStr(road.points)}
            fill="none"
            stroke={road.source === 'user-edit' ? '#0284c7' : '#334155'}
            strokeWidth={1.6}
            strokeDasharray={road.source === 'user-edit' ? '6 4' : '10 5'}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <text
            x={road.labelPos.x}
            y={road.labelPos.y}
            textAnchor="middle"
            fontSize={11}
            fontWeight={700}
            fill={road.source === 'user-edit' ? '#0369a1' : '#1e293b'}
            fontFamily="Public Sans, sans-serif"
            transform={`rotate(${road.labelAngle}, ${road.labelPos.x}, ${road.labelPos.y})`}
          >
            {road.name}
          </text>
        </g>
      ))}

      {/* Active Draft Road Being Drawn in Edit Mode */}
      {editMode && editCallbacks && editCallbacks.draftRoadPoints.length > 0 && (
        <g pointerEvents="none">
          <polyline
            points={toPointsStr(editCallbacks.draftRoadPoints)}
            fill="none"
            stroke="#0284c7"
            strokeWidth={3}
            strokeDasharray="6 4"
          />
          {editCallbacks.draftRoadPoints.map((p, idx) => (
            <circle key={`dr-${idx}`} cx={p.x} cy={p.y} r={4.5} fill="#0284c7" stroke="#ffffff" strokeWidth={1.5} />
          ))}
        </g>
      )}

      {/* Primary Road Corridor Surface & Parallel Edges */}
      <polyline
        points={toPointsStr(roadNear)}
        fill="none"
        stroke="#0f172a"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <polyline
        points={toPointsStr(roadMid)}
        fill="none"
        stroke={isHighway ? '#0284c7' : '#64748b'}
        strokeWidth={isHighway ? 1.4 : 1.05}
        strokeDasharray="11 7"
        strokeLinejoin="round"
      />
      <polyline
        points={toPointsStr(roadFar)}
        fill="none"
        stroke="#0f172a"
        strokeWidth={1.5}
        strokeLinejoin="round"
      />

      {/* Road Name Labels along corridor (once per sheet, repeated on road change) */}
      {roadLabels.map((rl, idx) => (
        <text
          key={`rlabel-${idx}`}
          x={rl.x}
          y={rl.y}
          textAnchor="middle"
          fontSize={12.5}
          fontWeight={700}
          fill="#1e293b"
          fontFamily="Public Sans, sans-serif"
          transform={`rotate(${rl.angle}, ${rl.x}, ${rl.y})`}
        >
          {rl.name}
        </text>
      ))}

      {/* 1m Road-Edge Offset Ticks (Highway Long-Haul standard) */}
      {isHighway &&
        scene.objects
          .filter((o) => o.type === 'handhole' || o.type === 'joint-box')
          .map((nObj, idx) => {
            const ax = nObj.anchorX ?? nObj.x;
            const ay = nObj.anchorY ?? nObj.y;
            const n = getNormalAt(
              scene.corridorPoints,
              Math.min(idx + 1, scene.corridorPoints.length - 1)
            );
            const x2 = ax + n.x * 16;
            const y2 = ay + n.y * 16;
            return (
              <g key={`offset-${nObj.id}`}>
                <line x1={ax} y1={ay} x2={x2} y2={y2} stroke="#0f172a" strokeWidth={1} />
                <text
                  x={(ax + x2) / 2 + 8}
                  y={(ay + y2) / 2 - 4}
                  fontSize={8.5}
                  fontWeight={700}
                  fill="#0f172a"
                  fontFamily="JetBrains Mono, monospace"
                >
                  1m
                </text>
              </g>
            );
          })}

      {/* Bold Red UTM-Simplified Fiber Optic Route Line (Left-to-Right) */}
      <polyline
        points={toPointsStr(scene.corridorPoints)}
        fill="none"
        stroke="#DC2626"
        strokeWidth={4.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Perpendicular Matchline Entry (A, B, C...) */}
      {matchIn && (
        <g transform={`translate(${scene.entryPt.x}, ${scene.entryPt.y})`}>
          <g transform={`rotate(${scene.entryAngleDeg + 90})`}>
            <line x1={-64} y1={0} x2={64} y2={0} stroke="#0f172a" strokeWidth={2} />
            <polygon points="-64,0 -50,-5.5 -50,5.5" fill="#0f172a" />
            <polygon points="64,0 50,-5.5 50,5.5" fill="#0f172a" />
            <rect x={-14} y={-10} width={28} height={20} fill="#ffffff" />
            <text x={0} y={4.5} textAnchor="middle" fontSize={13} fontWeight={800} fill="#0f172a">
              {matchIn}
            </text>
          </g>
          {isIciem && (
            <text
              x={0}
              y={-46}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={700}
              fill="#1e3a8a"
              fontFamily="JetBrains Mono, monospace"
            >
              From Page {sheetNumber - 1}
            </text>
          )}
        </g>
      )}

      {/* Perpendicular Matchline Exit (A, B, C...) */}
      {matchOut && (
        <g transform={`translate(${scene.exitPt.x}, ${scene.exitPt.y})`}>
          <g transform={`rotate(${scene.exitAngleDeg + 90})`}>
            <line x1={-64} y1={0} x2={64} y2={0} stroke="#0f172a" strokeWidth={2} />
            <polygon points="-64,0 -50,-5.5 -50,5.5" fill="#0f172a" />
            <polygon points="64,0 50,-5.5 50,5.5" fill="#0f172a" />
            <rect x={-14} y={-10} width={28} height={20} fill="#ffffff" />
            <text x={0} y={4.5} textAnchor="middle" fontSize={13} fontWeight={800} fill="#0f172a">
              {matchOut}
            </text>
          </g>
          {isIciem && (
            <text
              x={0}
              y={-46}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={700}
              fill="#1e3a8a"
              fontFamily="JetBrains Mono, monospace"
            >
              To Page {sheetNumber + 1}
            </text>
          )}
        </g>
      )}

      {/* SCENE OBJECTS: Crossings */}
      {scene.objects
        .filter((o) => o.type === 'crossing')
        .map((obj) => {
          const pos = getObjCoords(obj);
          const ax = obj.anchorX ?? pos.x;
          const ay = obj.anchorY ?? pos.y;
          const kind = String(obj.meta?.crossingKind || 'THRUSTBORING');
          const boreLen = Number(obj.meta?.boreLengthMeters || 10);
          const pvcSpec = String(obj.meta?.pvcSpec || 'Ø110mm PVC 12m');
          const hdpeSpec = obj.meta?.hdpeSpec ? String(obj.meta.hdpeSpec) : '';
          const isCulvertOrDrain = kind === 'CULVERT' || kind === 'DRAINAGE';
          const accent = isCulvertOrDrain ? '#0369a1' : '#a21caf';
          const heading =
            kind === 'CULVERT'
              ? `Culvert Crossing, ${boreLen}m`
              : kind === 'DRAINAGE'
                ? `Drainage Crossing, ${boreLen}m`
                : kind === 'ROAD_CROSSING'
                  ? `Road Crossing, ${boreLen}m`
                  : `Thrustboring, ${boreLen}m`;
          const isSelected = editMode && selectedId === obj.id;

          return (
            <g
              key={obj.id}
              onPointerDown={(e) => handleObjectPointerDown(e, obj)}
              className={[
                'cad-scene-object',
                editMode ? 'cad-scene-object-editable' : '',
                editMode && selectedId === obj.id ? 'cad-scene-object-selected' : '',
                activeTool === 'correct' && editMode ? 'cad-scene-object-correction-target' : '',
                editMode && activeTool === 'select' ? 'cursor-move' : editMode && activeTool === 'correct' ? 'cursor-crosshair' : '',
              ].filter(Boolean).join(' ')}
            >
              <line
                x1={ax - 18}
                y1={ay + 20}
                x2={ax + 16}
                y2={ay - 14}
                stroke={accent}
                strokeWidth={2.5}
                strokeDasharray="4 2"
              />
              <line x1={ax} y1={ay} x2={pos.x} y2={pos.y} stroke={accent} strokeWidth={1.1} />
              <g transform={`translate(${pos.x}, ${pos.y})`}>
                {isSelected && (
                  <rect x={-4} y={-18} width={158} height={48} fill="none" stroke="#7c3aed" strokeWidth={1.6} strokeDasharray="4 2" rx={3} />
                )}
                <text x={4} y={-4} fontSize={10.5} fontWeight={700} fill={accent} fontFamily="Public Sans, sans-serif">
                  {heading}
                </text>
                <text x={4} y={10} fontSize={10} fontWeight={700} fill={accent} fontFamily="JetBrains Mono, monospace">
                  {pvcSpec}
                </text>
                {hdpeSpec && (
                  <text x={4} y={23} fontSize={9.5} fontWeight={600} fill={accent} fontFamily="JetBrains Mono, monospace">
                    {hdpeSpec}
                  </text>
                )}
              </g>
            </g>
          );
        })}

      {/* SCENE OBJECTS: Navigation-Cue Landmarks (TRUE left/right side + short leader line to road edge) */}
      {scene.objects
        .filter((o) => o.type === 'landmark')
        .map((obj) => {
          const pos = getObjCoords(obj);
          const ax = obj.anchorX ?? pos.x;
          const ay = obj.anchorY ?? pos.y;
          const cat = obj.category || 'commercial';
          const style = LANDMARK_FILLS[cat] || LANDMARK_FILLS.commercial;
          const isSuggestedUnconfirmed = obj.source === 'suggested' && obj.confirmed === false;
          const isUserEdit = obj.source === 'user-edit';
          const isSelected = editMode && selectedId === obj.id;

          const shortLabel = obj.label.length > 26 ? `${obj.label.slice(0, 25)}…` : obj.label;
          const displayText = isSuggestedUnconfirmed ? `? ${shortLabel}` : shortLabel;
          const w = Math.max(102, displayText.length * 6.4 + 18);

          return (
            <g
              key={obj.id}
              onPointerDown={(e) => handleObjectPointerDown(e, obj)}
              className={[
                'cad-scene-object',
                editMode ? 'cad-scene-object-editable' : '',
                editMode && selectedId === obj.id ? 'cad-scene-object-selected' : '',
                activeTool === 'correct' && editMode ? 'cad-scene-object-correction-target' : '',
                editMode && activeTool === 'select' ? 'cursor-move' : editMode && activeTool === 'correct' ? 'cursor-crosshair' : '',
              ].filter(Boolean).join(' ')}
            >
              {/* Short leader line from landmark callout to road edge anchor */}
              <line
                x1={ax}
                y1={ay}
                x2={pos.x}
                y2={pos.y}
                stroke={isSuggestedUnconfirmed ? '#d97706' : '#475569'}
                strokeWidth={1.1}
                strokeDasharray={isSuggestedUnconfirmed ? '3 2' : 'none'}
              />
              <circle
                cx={ax}
                cy={ay}
                r={2.8}
                fill={isSuggestedUnconfirmed ? '#d97706' : '#0f172a'}
              />

              <g transform={`translate(${pos.x}, ${pos.y})`}>
                {isSelected && (
                  <rect
                    x={-w / 2 - 5}
                    y={-19}
                    width={w + 10}
                    height={38}
                    fill="none"
                    stroke="#7c3aed"
                    strokeWidth={2}
                    strokeDasharray="4 2"
                    rx={4}
                  />
                )}
                <rect
                  x={-w / 2}
                  y={-14}
                  width={w}
                  height={28}
                  fill={isSuggestedUnconfirmed ? '#fffbeb' : style.fill}
                  stroke={
                    isSuggestedUnconfirmed
                      ? '#d97706'
                      : isUserEdit && editMode
                        ? '#0284c7'
                        : '#0f172a'
                  }
                  strokeWidth={isSuggestedUnconfirmed ? 1.5 : 1.15}
                  strokeDasharray={isSuggestedUnconfirmed ? '4 2' : 'none'}
                  rx={2}
                />
                <text
                  x={0}
                  y={4}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
                  fill={isSuggestedUnconfirmed ? '#92400e' : style.text}
                  fontFamily="Public Sans, sans-serif"
                >
                  {displayText}
                </text>
              </g>
            </g>
          );
        })}

      {/* SCENE OBJECTS: User-Placed Asset Library Symbols */}
      {scene.objects
        .filter((o) => o.type === 'symbol')
        .map((obj) => {
          const pos = getObjCoords(obj);
          const isSelected = editMode && selectedId === obj.id;
          return (
            <g
              key={obj.id}
              transform={`translate(${pos.x}, ${pos.y})`}
              onPointerDown={(e) => handleObjectPointerDown(e, obj)}
              className={[
                'cad-scene-object',
                editMode ? 'cad-scene-object-editable' : '',
                editMode && selectedId === obj.id ? 'cad-scene-object-selected' : '',
                activeTool === 'correct' && editMode ? 'cad-scene-object-correction-target' : '',
                editMode && activeTool === 'select' ? 'cursor-move' : editMode && activeTool === 'correct' ? 'cursor-crosshair' : '',
              ].filter(Boolean).join(' ')}
            >
              {isSelected && (
                <rect x={-26} y={-24} width={52} height={54} fill="none" stroke="#7c3aed" strokeWidth={1.8} strokeDasharray="4 2" rx={4} />
              )}
              {renderCustomSymbolGlyph(obj.symbolKind || 'handhole')}
              <text
                x={0}
                y={26}
                textAnchor="middle"
                fontSize={9.5}
                fontWeight={700}
                fill="#0f172a"
                fontFamily="Public Sans, sans-serif"
              >
                {obj.label}
              </text>
            </g>
          );
        })}

      {/* SCENE OBJECTS: Tower Sites */}
      {scene.objects
        .filter((o) => o.type === 'site')
        .map((obj) => {
          const pos = getObjCoords(obj);
          const ax = obj.anchorX ?? pos.x;
          const ay = obj.anchorY ?? pos.y;
          const lat = Number(obj.meta?.lat ?? 0);
          const lon = Number(obj.meta?.lon ?? 0);
          const isSelected = editMode && selectedId === obj.id;
          const chainageKmTag = `K0 + ${obj.chainage.toLocaleString()}m`;

          return (
            <g
              key={obj.id}
              onPointerDown={(e) => handleObjectPointerDown(e, obj)}
              className={[
                'cad-scene-object',
                editMode ? 'cad-scene-object-editable' : '',
                editMode && selectedId === obj.id ? 'cad-scene-object-selected' : '',
                activeTool === 'correct' && editMode ? 'cad-scene-object-correction-target' : '',
                editMode && activeTool === 'select' ? 'cursor-move' : editMode && activeTool === 'correct' ? 'cursor-crosshair' : '',
              ].filter(Boolean).join(' ')}
            >
              <polyline
                points={`${ax},${ay} ${ax},${pos.y + 14} ${pos.x - 44},${pos.y + 14}`}
                fill="none"
                stroke="#DC2626"
                strokeWidth={3.2}
                strokeLinejoin="round"
              />
              {isSelected && (
                <rect x={pos.x - 50} y={pos.y - 32} width={230} height={86} fill="none" stroke="#7c3aed" strokeWidth={2} strokeDasharray="4 2" rx={4} />
              )}
              <rect
                x={pos.x - 44}
                y={pos.y - 26}
                width={118}
                height={74}
                fill="#ffffff"
                stroke="#0f172a"
                strokeWidth={1.5}
              />
              <text x={pos.x - 34} y={pos.y + 4} fontSize={12} fontWeight={700} fill="#0f172a">
                ODF
              </text>
              <g transform={`translate(${pos.x + 34}, ${pos.y + 12})`} stroke="#DC2626" strokeWidth={2} fill="none">
                <polygon points="0,-28 -14,22 14,22" />
                <line x1={-9} y1={4} x2={9} y2={4} />
                <line x1={-5} y1={-10} x2={5} y2={-10} />
                <circle cx={0} cy={-28} r={3} fill="#DC2626" />
              </g>
              <text x={pos.x + 82} y={pos.y - 12} fontSize={13.5} fontWeight={800} fill="#DC2626" fontFamily="Plus Jakarta Sans, sans-serif">
                {obj.label}
              </text>
              <text x={pos.x + 82} y={pos.y + 4} fontSize={10.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
                {chainageKmTag}
              </text>
              <text x={pos.x + 82} y={pos.y + 19} fontSize={10.5} fontWeight={700} fill="#DC2626" fontFamily="JetBrains Mono, monospace">
                {lat.toFixed(6)}°N
              </text>
              <text x={pos.x + 82} y={pos.y + 34} fontSize={10.5} fontWeight={700} fill="#DC2626" fontFamily="JetBrains Mono, monospace">
                {lon.toFixed(6)}°E
              </text>
            </g>
          );
        })}

      {/* SCENE OBJECTS: Handholes / Joint Boxes + Draggable Callout Bubbles */}
      {scene.objects
        .filter((o) => o.type === 'handhole' || o.type === 'joint-box')
        .map((obj) => {
          const pos = getObjCoords(obj);
          const ax = obj.anchorX ?? pos.x;
          const ay = obj.anchorY ?? pos.y;
          const isJoint = obj.type === 'joint-box';
          const strokeColor = isJoint ? '#D97706' : '#4338CA';
          const bgFill = isJoint ? '#FFFBEB' : '#FFFFFF';
          const printedLabel = obj.meta?.printedLabel ? String(obj.meta.printedLabel) : undefined;
          const nodeId = String(obj.meta?.nodeId || obj.label);
          const hasDuplicateWarn = Boolean(printedLabel && printedLabel !== nodeId);
          const intervalMeters = Number(obj.meta?.intervalMeters ?? 0);
          const cumulativeMeters = Number(obj.meta?.cumulativeMeters ?? obj.chainage);
          const lat = Number(obj.meta?.lat ?? 0);
          const lon = Number(obj.meta?.lon ?? 0);
          const jointCode = obj.meta?.jointCode ? String(obj.meta.jointCode) : undefined;
          const jointSerial = obj.meta?.jointSerial ? String(obj.meta.jointSerial) : undefined;
          const isSelected = editMode && selectedId === obj.id;

          const ang = Math.atan2(ay - pos.y, ax - pos.x);
          const lx1 = pos.x + Math.cos(ang + 0.34) * 60;
          const ly1 = pos.y + Math.sin(ang + 0.34) * 60;
          const lx2 = pos.x + Math.cos(ang - 0.34) * 60;
          const ly2 = pos.y + Math.sin(ang - 0.34) * 60;
          const joX = ax - Math.cos(ang) * 52;
          const joY = ay - Math.sin(ang) * 52;

          return (
            <g
              key={obj.id}
              onPointerDown={(e) => handleObjectPointerDown(e, obj)}
              className={[
                'cad-scene-object',
                editMode ? 'cad-scene-object-editable' : '',
                editMode && selectedId === obj.id ? 'cad-scene-object-selected' : '',
                activeTool === 'correct' && editMode ? 'cad-scene-object-correction-target' : '',
                editMode && activeTool === 'select' ? 'cursor-move' : editMode && activeTool === 'correct' ? 'cursor-crosshair' : '',
              ].filter(Boolean).join(' ')}
            >
              <line x1={ax} y1={ay} x2={lx1} y2={ly1} stroke={strokeColor} strokeWidth={1.2} />
              <line x1={ax} y1={ay} x2={lx2} y2={ly2} stroke={strokeColor} strokeWidth={1.2} />

              <rect
                x={ax - 9.5}
                y={ay - 9.5}
                width={19}
                height={19}
                fill="#0f172a"
                stroke={isJoint ? '#f59e0b' : '#ffffff'}
                strokeWidth={1.6}
              />

              {isJoint && jointCode && (
                <g>
                  <line x1={ax} y1={ay} x2={joX} y2={joY} stroke="#0f172a" strokeWidth={1} strokeDasharray="3 2" />
                  <circle cx={joX} cy={joY} r={14.5} fill="#ffffff" stroke="#0f172a" strokeWidth={1.3} />
                  <text x={joX} y={joY + 4} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
                    {jointCode}
                  </text>
                  {jointSerial && (
                    <text x={joX} y={joY + 25} textAnchor="middle" fontSize={9} fontWeight={700} fill="#334155" fontFamily="JetBrains Mono, monospace">
                      {jointSerial}
                    </text>
                  )}
                </g>
              )}

              <g transform={`translate(${pos.x}, ${pos.y})`}>
                {isSelected && (
                  <circle cx={0} cy={0} r={68} fill="none" stroke="#7c3aed" strokeWidth={2.2} strokeDasharray="5 3" />
                )}
                <circle
                  cx={0}
                  cy={0}
                  r={62}
                  fill={hasDuplicateWarn ? '#fef2f2' : bgFill}
                  stroke={hasDuplicateWarn ? '#dc2626' : strokeColor}
                  strokeWidth={2}
                />
                <line x1={-58} y1={-19} x2={58} y2={-19} stroke={strokeColor} strokeWidth={1.1} />
                <line x1={-61} y1={6} x2={61} y2={6} stroke={strokeColor} strokeWidth={1.1} />
                <line x1={0} y1={-19} x2={0} y2={6} stroke={strokeColor} strokeWidth={1.1} />

                <text x={0} y={-28} textAnchor="middle" fontSize={13.5} fontWeight={800} fill={hasDuplicateWarn ? '#dc2626' : strokeColor} fontFamily="Plus Jakarta Sans, sans-serif">
                  {obj.label}
                </text>
                <text x={-28} y={-3} textAnchor="middle" fontSize={11} fontWeight={700} fill={strokeColor} fontFamily="JetBrains Mono, monospace">
                  {intervalMeters}m
                </text>
                <text x={29} y={-3} textAnchor="middle" fontSize={11} fontWeight={700} fill={strokeColor} fontFamily="JetBrains Mono, monospace">
                  {cumulativeMeters.toLocaleString()}m
                </text>
                <text x={0} y={24} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={strokeColor} fontFamily="JetBrains Mono, monospace">
                  {lat.toFixed(6)}°N
                </text>
                <text x={0} y={40} textAnchor="middle" fontSize={10.5} fontWeight={700} fill={strokeColor} fontFamily="JetBrains Mono, monospace">
                  {lon.toFixed(6)}°E
                </text>
              </g>
            </g>
          );
        })}

      {/* Bottom-Left Engineering Detail Insets */}
      <TrenchCrossSectionInset
        x={44}
        y={732}
        depthMm={pkg.meta.trenchDepthMm}
        widthMm={pkg.meta.trenchWidthMm}
      />

      {isHighway ? (
        <LongitudinalCrossingInset x={324} y={760} />
      ) : hasCulvert ? (
        <CulvertCrossingInset x={338} y={760} />
      ) : hasDrainage ? (
        <DrainageCrossingInset x={338} y={760} />
      ) : (
        <ThrustBoringInset x={324} y={744} />
      )}

      {/* Bottom-Right Engineering Title Block */}
      <TitleBlockSvg meta={pkg.meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </svg>
  );
};
