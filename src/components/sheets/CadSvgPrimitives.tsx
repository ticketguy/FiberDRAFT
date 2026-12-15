import React from 'react';
import { Pt2D } from '../../lib/utmGeometry';

export interface CadPatternIds {
  bldgHatch: string;
  soilDots: string;
  trenchFill: string;
  concretePat: string;
  waterLines: string;
}

export function getCadPatternIds(prefix: string): CadPatternIds {
  const safe = prefix.replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    bldgHatch: `${safe}-bldgHatch`,
    soilDots: `${safe}-soilDots`,
    trenchFill: `${safe}-trenchFill`,
    concretePat: `${safe}-concretePat`,
    waterLines: `${safe}-waterLines`,
  };
}

/**
 * Reusable scoped SVG <defs> for OSP engineering drafting sheets.
 * Every pattern ID is scoped per SVG instance so multi-page .print-deck rendering
 * never experiences duplicate SVG ID collisions.
 */
export const CadDraftingDefs: React.FC<{ idPrefix: string }> = ({ idPrefix }) => {
  const ids = getCadPatternIds(idPrefix);
  return (
    <defs>
      {/* 45° Architectural Building Hatch */}
      <pattern
        id={ids.bldgHatch}
        width="6"
        height="6"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(45)"
      >
        <rect width="6" height="6" fill="#f8fafc" />
        <line x1="0" y1="0" x2="0" y2="6" stroke="#94a3b8" strokeWidth="1.2" />
      </pattern>

      {/* Geotechnical Soil Stipple */}
      <pattern id={ids.soilDots} width="10" height="10" patternUnits="userSpaceOnUse">
        <rect width="10" height="10" fill="#f8fafc" />
        <circle cx="2" cy="2.5" r="0.85" fill="#475569" />
        <circle cx="7.5" cy="2" r="0.7" fill="#64748b" />
        <circle cx="4.8" cy="6.8" r="0.95" fill="#334155" />
        <circle cx="8.8" cy="8.2" r="0.65" fill="#475569" />
      </pattern>

      {/* Compacted Trench Backfill Stipple */}
      <pattern id={ids.trenchFill} width="8" height="8" patternUnits="userSpaceOnUse">
        <rect width="8" height="8" fill="#1e293b" />
        <circle cx="2" cy="2" r="0.9" fill="#94a3b8" />
        <circle cx="6" cy="4.8" r="0.8" fill="#cbd5e1" />
        <circle cx="3" cy="7" r="0.75" fill="#64748b" />
      </pattern>

      {/* Concrete / Asphalt Deck Hatch */}
      <pattern
        id={ids.concretePat}
        width="8"
        height="8"
        patternUnits="userSpaceOnUse"
        patternTransform="rotate(-45)"
      >
        <rect width="8" height="8" fill="#e2e8f0" />
        <line x1="0" y1="0" x2="0" y2="8" stroke="#64748b" strokeWidth="1.1" />
        <circle cx="4" cy="4" r="0.7" fill="#475569" />
      </pattern>

      {/* Water Ripples (Pond / Lake / River / Drain) */}
      <pattern id={ids.waterLines} width="12" height="6" patternUnits="userSpaceOnUse">
        <rect width="12" height="6" fill="#e0f2fe" />
        <path d="M 0 3 Q 3 1.5 6 3 T 12 3" fill="none" stroke="#38bdf8" strokeWidth="0.9" />
      </pattern>
    </defs>
  );
};

/**
 * Red Telecom Lattice Cell Tower with RF Signal Arcs (used on Overview, Strip Maps, Legend)
 */
export const RedTowerGlyph: React.FC<{
  x?: number;
  y?: number;
  scale?: number;
}> = ({ x = 0, y = 0, scale = 1 }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke="#dc2626" strokeLinecap="round" strokeLinejoin="round">
    {/* RF Transmission Arcs */}
    <path d="M -8 -28 A 9 9 0 0 1 -8 -18" strokeWidth={1.3} opacity={0.85} />
    <path d="M -12 -31 A 13 13 0 0 1 -12 -15" strokeWidth={1.1} opacity={0.6} />
    <path d="M 8 -28 A 9 9 0 0 0 8 -18" strokeWidth={1.3} opacity={0.85} />
    <path d="M 12 -31 A 13 13 0 0 0 12 -15" strokeWidth={1.1} opacity={0.6} />
    {/* Mast Spire */}
    <line x1={0} y1={-28} x2={0} y2={-21} strokeWidth={2} />
    <circle cx={0} cy={-23} r={2.6} fill="#dc2626" stroke="none" />
    {/* Lattice Body */}
    <polygon points="0,-21 -12,18 12,18" strokeWidth={2} fill="#ffffff" fillOpacity={0.85} />
    <line x1={-4.5} y1={-7} x2={4.5} y2={-7} strokeWidth={1.4} />
    <line x1={-7.5} y1={3} x2={7.5} y2={3} strokeWidth={1.4} />
    <line x1={-10} y1={12} x2={10} y2={12} strokeWidth={1.4} />
    {/* X Cross-Bracing */}
    <line x1={-4.5} y1={-7} x2={7.5} y2={3} strokeWidth={1.1} />
    <line x1={4.5} y1={-7} x2={-7.5} y2={3} strokeWidth={1.1} />
    <line x1={-7.5} y1={3} x2={10} y2={12} strokeWidth={1.1} />
    <line x1={7.5} y1={3} x2={-10} y2={12} strokeWidth={1.1} />
    {/* Base Plinth */}
    <line x1={-15} y1={18} x2={15} y2={18} strokeWidth={2.2} />
  </g>
);

/**
 * Architectural Black Lattice Cell Tower (used on Straight-Line Diagram)
 */
export const BlackTowerGlyph: React.FC<{
  x?: number;
  y?: number;
  scale?: number;
  accent?: string;
}> = ({ x = 0, y = 0, scale = 1, accent = '#0f172a' }) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`} fill="none" stroke={accent} strokeLinecap="round" strokeLinejoin="round">
    <line x1={0} y1={-36} x2={0} y2={-26} strokeWidth={2} />
    <circle cx={0} cy={-36} r={2.4} fill="#dc2626" stroke="none" />
    <path d="M -7 -39 A 8 8 0 0 0 -7 -30" stroke="#dc2626" strokeWidth={1.2} />
    <path d="M 7 -39 A 8 8 0 0 1 7 -30" stroke="#dc2626" strokeWidth={1.2} />
    <polygon points="0,-26 -15,18 15,18" fill="#ffffff" strokeWidth={2} />
    <line x1={-5.5} y1={-10} x2={5.5} y2={-10} strokeWidth={1.4} />
    <line x1={-9.5} y1={2} x2={9.5} y2={2} strokeWidth={1.4} />
    <line x1={-12.5} y1={11} x2={12.5} y2={11} strokeWidth={1.4} />
    <line x1={-5.5} y1={-10} x2={9.5} y2={2} strokeWidth={1.1} />
    <line x1={5.5} y1={-10} x2={-9.5} y2={2} strokeWidth={1.1} />
    <line x1={-9.5} y1={2} x2={12.5} y2={11} strokeWidth={1.1} />
    <line x1={9.5} y1={2} x2={-12.5} y2={11} strokeWidth={1.1} />
    <line x1={-18} y1={18} x2={18} y2={18} strokeWidth={2.2} />
  </g>
);

/**
 * Crisp CAD Grass Tuft (subtle rural corridor vegetation)
 */
export const GrassTuftGlyph: React.FC<{ x: number; y: number; scale?: number }> = ({
  x,
  y,
  scale = 1,
}) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`} stroke="#16a34a" strokeWidth={1.3} fill="none" strokeLinecap="round" opacity={0.7}>
    <path d="M -8 4 L -11 -4 M -4 4 L -5 -6 M 0 4 L 0 -7 M 4 4 L 5 -6 M 8 4 L 11 -4" />
    <line x1={-12} y1={5} x2={12} y2={5} strokeWidth={1} opacity={0.6} />
  </g>
);

/**
 * Crisp CAD Tree Symbol (canopy + trunk)
 */
export const GreenTreeGlyph: React.FC<{ x: number; y: number; scale?: number }> = ({
  x,
  y,
  scale = 1,
}) => (
  <g transform={`translate(${x}, ${y}) scale(${scale})`} opacity={0.85}>
    <ellipse cx={2} cy={12} rx={8} ry={2.5} fill="#cbd5e1" opacity={0.65} />
    <line x1={0} y1={2} x2={0} y2={12} stroke="#78350f" strokeWidth={2.4} strokeLinecap="round" />
    <circle cx={-5} cy={-1} r={6.5} fill="#22c55e" stroke="#14532d" strokeWidth={1} />
    <circle cx={5} cy={-1} r={6} fill="#16a34a" stroke="#14532d" strokeWidth={1} />
    <circle cx={0} cy={-6} r={7} fill="#4ade80" stroke="#14532d" strokeWidth={1} />
  </g>
);

/**
 * Rotated Hatched Building Footprint (architectural corridor context)
 */
export const HatchedBuildingGlyph: React.FC<{
  x: number;
  y: number;
  w?: number;
  h?: number;
  angleDeg?: number;
  hatchPatternId: string;
}> = ({ x, y, w = 36, h = 22, angleDeg = 0, hatchPatternId }) => (
  <g transform={`translate(${x}, ${y}) rotate(${angleDeg})`}>
    <rect
      x={-w / 2}
      y={-h / 2}
      width={w}
      height={h}
      fill={`url(#${hatchPatternId})`}
      stroke="#475569"
      strokeWidth={1.15}
      rx={1}
    />
  </g>
);

/**
 * Double-Lined CAD Road Renderer (single carriageway or dual carriageway highway)
 */
export const DoubleLinedRoadSvg: React.FC<{
  points: Pt2D[];
  width?: number;
  isHighway?: boolean;
  isUserEdit?: boolean;
}> = ({ points, width = 26, isHighway = false, isUserEdit = false }) => {
  if (points.length < 2) return null;
  const ptsStr = points.map((p) => `${p.x},${p.y}`).join(' ');
  const casingColor = isUserEdit ? '#0284c7' : '#1e293b';
  const totalWidth = isHighway ? Math.max(width, 36) : width;

  return (
    <g strokeLinecap="round" strokeLinejoin="round" fill="none">
      {/* Outer dark road casing */}
      <polyline points={ptsStr} stroke={casingColor} strokeWidth={totalWidth + 3.2} />
      {/* Crisp white asphalt deck fill */}
      <polyline points={ptsStr} stroke="#ffffff" strokeWidth={totalWidth} />
      {/* Highway median or standard dashed centerline */}
      {isHighway ? (
        <>
          <polyline points={ptsStr} stroke="#cbd5e1" strokeWidth={4.5} />
          <polyline
            points={ptsStr}
            stroke="#0284c7"
            strokeWidth={1.2}
            strokeDasharray="10 6"
          />
        </>
      ) : (
        <polyline
          points={ptsStr}
          stroke={isUserEdit ? '#38bdf8' : '#64748b'}
          strokeWidth={1.15}
          strokeDasharray="10 7"
        />
      )}
    </g>
  );
};

/**
 * Crisp Circular Handhole / Joint Box Callout Bubble with Filled Pointer Wedge
 */
export const CalloutBubbleSvg: React.FC<{
  bx: number;
  by: number;
  ax: number;
  ay: number;
  label: string;
  intervalMeters: number;
  cumulativeMeters: number;
  lat: number;
  lon: number;
  isJoint: boolean;
  hasDuplicateWarn?: boolean;
  isSelected?: boolean;
  radius?: number;
}> = ({
  bx,
  by,
  ax,
  ay,
  label,
  intervalMeters,
  cumulativeMeters,
  lat,
  lon,
  isJoint,
  hasDuplicateWarn = false,
  isSelected = false,
  radius = 60,
}) => {
  const strokeColor = hasDuplicateWarn ? '#dc2626' : isJoint ? '#d97706' : '#2563eb';
  const textColor = hasDuplicateWarn ? '#b91c1c' : isJoint ? '#92400e' : '#1e3a8a';
  const bgFill = hasDuplicateWarn ? '#fef2f2' : isJoint ? '#fffbeb' : '#ffffff';

  const ang = Math.atan2(ay - by, ax - bx);
  const spread = 0.25;
  const wx1 = bx + Math.cos(ang + spread) * (radius - 2);
  const wy1 = by + Math.sin(ang + spread) * (radius - 2);
  const wx2 = bx + Math.cos(ang - spread) * (radius - 2);
  const wy2 = by + Math.sin(ang - spread) * (radius - 2);

  return (
    <g>
      {/* Filled crisp pointer wedge connecting bubble to manhole square */}
      <polygon
        points={`${ax},${ay} ${wx1},${wy1} ${wx2},${wy2}`}
        fill={bgFill}
        stroke={strokeColor}
        strokeWidth={1.35}
        strokeLinejoin="round"
      />

      {/* Callout Circle */}
      <g transform={`translate(${bx}, ${by})`}>
        {isSelected && (
          <circle
            cx={0}
            cy={0}
            r={radius + 6}
            fill="none"
            stroke="#7c3aed"
            strokeWidth={2.2}
            strokeDasharray="5 3"
          />
        )}
        <circle
          cx={0}
          cy={0}
          r={radius}
          fill={bgFill}
          stroke={strokeColor}
          strokeWidth={isJoint ? 2.4 : 2}
        />
        {isJoint && (
          <circle
            cx={0}
            cy={0}
            r={radius - 3.5}
            fill="none"
            stroke="#f59e0b"
            strokeWidth={0.9}
            strokeDasharray="4 2"
          />
        )}

        {/* Internal Grid Dividers */}
        <line x1={-(radius - 4)} y1={-18} x2={radius - 4} y2={-18} stroke={strokeColor} strokeWidth={1.05} />
        <line x1={-(radius - 1)} y1={6} x2={radius - 1} y2={6} stroke={strokeColor} strokeWidth={1.05} />
        <line x1={0} y1={-18} x2={0} y2={6} stroke={strokeColor} strokeWidth={1.05} />

        {/* Node ID */}
        <text
          x={0}
          y={-27}
          textAnchor="middle"
          fontSize={13}
          fontWeight={800}
          fill={textColor}
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          {label}
        </text>

        {/* Interval & Cumulative Chainage */}
        <text
          x={-28}
          y={-2.5}
          textAnchor="middle"
          fontSize={10.5}
          fontWeight={700}
          fill={textColor}
          fontFamily="JetBrains Mono, monospace"
        >
          {intervalMeters}m
        </text>
        <text
          x={28}
          y={-2.5}
          textAnchor="middle"
          fontSize={10.5}
          fontWeight={700}
          fill={textColor}
          fontFamily="JetBrains Mono, monospace"
        >
          {cumulativeMeters.toLocaleString()}m
        </text>

        {/* 6-Decimal WGS84 GPS Coordinates */}
        <text
          x={0}
          y={22}
          textAnchor="middle"
          fontSize={10}
          fontWeight={700}
          fill={textColor}
          fontFamily="JetBrains Mono, monospace"
        >
          {lat.toFixed(6)}°N
        </text>
        <text
          x={0}
          y={37}
          textAnchor="middle"
          fontSize={10}
          fontWeight={700}
          fill={textColor}
          fontFamily="JetBrains Mono, monospace"
        >
          {lon.toFixed(6)}°E
        </text>
      </g>
    </g>
  );
};

/**
 * Orange Dotted-Leader Joint Box Badge (JO1, JO2... + Serial)
 */
export const JointBoxBadgeSvg: React.FC<{
  ax: number;
  ay: number;
  joX: number;
  joY: number;
  jointCode: string;
  jointSerial?: string;
}> = ({ ax, ay, joX, joY, jointCode, jointSerial }) => (
  <g>
    <line
      x1={ax}
      y1={ay}
      x2={joX}
      y2={joY}
      stroke="#ea580c"
      strokeWidth={1.35}
      strokeDasharray="3 2"
    />
    <rect
      x={joX - 20}
      y={joY - 11}
      width={40}
      height={22}
      rx={6}
      fill="#fff7ed"
      stroke="#ea580c"
      strokeWidth={1.6}
    />
    <text
      x={joX}
      y={joY + 3.5}
      textAnchor="middle"
      fontSize={10}
      fontWeight={800}
      fill="#c2410c"
      fontFamily="JetBrains Mono, monospace"
    >
      {jointCode}
    </text>
    {jointSerial && (
      <g transform={`translate(${joX}, ${joY + 18})`}>
        <rect x={-16} y={-7} width={32} height={13} rx={2} fill="#ffffff" opacity={0.92} />
        <text
          x={0}
          y={2.5}
          textAnchor="middle"
          fontSize={8.5}
          fontWeight={700}
          fill="#475569"
          fontFamily="JetBrains Mono, monospace"
        >
          {jointSerial}
        </text>
      </g>
    )}
  </g>
);

/**
 * Site Compound Box (Dashed crimson perimeter, ODF equipment box, Red Tower, Site Code + Chainage + GPS)
 */
export const SiteCompoundSvg: React.FC<{
  x: number;
  y: number;
  ax: number;
  ay: number;
  label: string;
  chainage: number;
  lat: number;
  lon: number;
  isSelected?: boolean;
}> = ({ x, y, ax, ay, label, chainage, lat, lon, isSelected = false }) => {
  const chainageTag = `K0 + ${chainage.toLocaleString()}m`;
  return (
    <g>
      {/* Red Fiber Lead-In Entry to ODF */}
      <polyline
        points={`${ax},${ay} ${ax},${y + 14} ${x - 42},${y + 14}`}
        fill="none"
        stroke="#dc2626"
        strokeWidth={3.4}
        strokeLinejoin="round"
      />
      <circle cx={ax} cy={ay} r={3.5} fill="#dc2626" />

      {isSelected && (
        <rect
          x={x - 52}
          y={y - 34}
          width={244}
          height={92}
          fill="none"
          stroke="#7c3aed"
          strokeWidth={2}
          strokeDasharray="4 2"
          rx={4}
        />
      )}

      {/* Dashed Crimson Site Compound Perimeter */}
      <rect
        x={x - 46}
        y={y - 28}
        width={122}
        height={78}
        rx={3}
        fill="#fff5f5"
        fillOpacity={0.65}
        stroke="#dc2626"
        strokeWidth={1.4}
        strokeDasharray="5 3"
      />

      {/* ODF Rack Box */}
      <rect
        x={x - 38}
        y={y - 6}
        width={38}
        height={32}
        rx={2}
        fill="#ffffff"
        stroke="#0f172a"
        strokeWidth={1.4}
      />
      <text
        x={x - 19}
        y={y + 14}
        textAnchor="middle"
        fontSize={10.5}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="JetBrains Mono, monospace"
      >
        ODF
      </text>

      {/* Red Telecom Lattice Tower */}
      <RedTowerGlyph x={x + 42} y={y + 22} scale={1.15} />

      {/* White Halo Backdrop for Site Typography */}
      <rect
        x={x + 80}
        y={y - 26}
        width={112}
        height={72}
        rx={3}
        fill="#ffffff"
        fillOpacity={0.92}
        stroke="#fecaca"
        strokeWidth={0.9}
      />
      <text
        x={x + 86}
        y={y - 9}
        fontSize={13.5}
        fontWeight={800}
        fill="#dc2626"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {label}
      </text>
      <text
        x={x + 86}
        y={y + 7}
        fontSize={10}
        fontWeight={700}
        fill="#0f172a"
        fontFamily="JetBrains Mono, monospace"
      >
        {chainageTag}
      </text>
      <text
        x={x + 86}
        y={y + 22}
        fontSize={10}
        fontWeight={700}
        fill="#b91c1c"
        fontFamily="JetBrains Mono, monospace"
      >
        {lat.toFixed(6)}°N
      </text>
      <text
        x={x + 86}
        y={y + 37}
        fontSize={10}
        fontWeight={700}
        fill="#b91c1c"
        fontFamily="JetBrains Mono, monospace"
      >
        {lon.toFixed(6)}°E
      </text>
    </g>
  );
};
