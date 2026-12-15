import React from 'react';
import { ProjectMeta } from '../../types/engineering';

interface TitleBlockProps {
  meta: ProjectMeta;
  sheetNumber: number;
  totalSheets: number;
}

function makeMonogram(name: string, fallback: string): string {
  const words = (name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return fallback;
  if (words.length === 1) return words[0].slice(0, 4).toUpperCase();
  return words
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/**
 * Standard Engineering Title Block supporting:
 * 1) CUSTOM: Dynamic per-project Client + Partner/Contractor title block (zero hardcoded presets)
 * 2) MTN_BAYOBAB: Historical reference blueprint layout (MTN + Bayobab, X/N)
 * 3) BAYOBAB_ICHIEM: Historical reference blueprint layout (Bayobab + ICHIEM, PAGE X OF N)
 */
export const TitleBlockSvg: React.FC<TitleBlockProps> = ({
  meta,
  sheetNumber,
  totalSheets,
}) => {
  const style = meta.titleBlockStyle || 'CUSTOM';
  const isCustom = style === 'CUSTOM';
  const isIciem = style === 'BAYOBAB_ICHIEM';
  const stageText =
    meta.stage === 'AS-BUILT'
      ? 'AS-BUILT DESIGN'
      : meta.stage === 'LLD'
        ? 'LLD DESIGN'
        : 'HLD DESIGN';

  const yearMatch = meta.dateLabel.match(/20\d{2}/);
  const yr = yearMatch ? yearMatch[0] : String(new Date().getFullYear());
  const shortTitle = isCustom
    ? `${(meta.projectTitle || 'OSP FIBER PROJECT').slice(0, 28)} · ${meta.stage}`
    : isIciem
      ? `${yr} BAYOBAB FTTS ${stageText}`
      : `${yr} MTN-BYB FTTS ${stageText}`;

  const leftHeader = isCustom
    ? (meta.clientName || meta.projectTitle || 'OSP FIBER PROJECT').toUpperCase().slice(0, 22)
    : isIciem
      ? 'BAYOBAB NIGERIA'
      : meta.clientName || '—';
  const midHeader = isCustom
    ? (meta.partnerName || meta.contractorName || meta.region || 'OSP ENGINEERING').toUpperCase().slice(0, 22)
    : isIciem
      ? 'ICHIEM NIGERIA LIMITED'
      : meta.partnerName || '—';

  const pageLabel =
    isIciem || isCustom
      ? `PAGE ${sheetNumber} OF ${totalSheets}`
      : `${sheetNumber}/${totalSheets}`;

  const clientMonogram = makeMonogram(meta.clientName, 'CL');
  const partnerMonogram = makeMonogram(meta.partnerName || meta.contractorName, 'ENG');

  return (
    <g transform="translate(650, 804)">
      {/* Outer Frame */}
      <rect
        x={0}
        y={0}
        width={720}
        height={156}
        fill="#ffffff"
        stroke="#0f172a"
        strokeWidth={2}
      />

      {/* Column Dividers */}
      <line x1={202} y1={0} x2={202} y2={156} stroke="#0f172a" strokeWidth={1.6} />
      <line x1={404} y1={0} x2={404} y2={156} stroke="#0f172a" strokeWidth={1.6} />

      {/* Top Header Band */}
      <line x1={0} y1={32} x2={720} y2={32} stroke="#0f172a" strokeWidth={1.4} />
      <text
        x={101}
        y={21}
        textAnchor="middle"
        fontSize={11}
        fontWeight={700}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {leftHeader}
      </text>
      <text
        x={303}
        y={21}
        textAnchor="middle"
        fontSize={10.5}
        fontWeight={700}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {midHeader}
      </text>
      <text
        x={562}
        y={21}
        textAnchor="middle"
        fontSize={11.5}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {shortTitle}
      </text>

      {/* LEFT LOGO CELL */}
      {isCustom ? (
        <g>
          <rect x={1} y={33} width={108} height={122} fill="#0f172a" />
          <rect
            x={21}
            y={56}
            width={68}
            height={44}
            rx={6}
            fill="none"
            stroke="#38bdf8"
            strokeWidth={2}
          />
          <text
            x={55}
            y={84}
            textAnchor="middle"
            fontSize={16}
            fontWeight={800}
            fill="#f8fafc"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {clientMonogram}
          </text>
          <text
            x={55}
            y={124}
            textAnchor="middle"
            fontSize={8.5}
            fontWeight={700}
            fill="#94a3b8"
            fontFamily="Public Sans, sans-serif"
          >
            PROJECT OWNER
          </text>
        </g>
      ) : isIciem ? (
        <g>
          <rect x={1} y={33} width={108} height={122} fill="#335C67" />
          <g transform="translate(55, 78)" stroke="#7AD3C8" fill="none" strokeWidth={2}>
            <ellipse cx={0} cy={-16} rx={18} ry={4} />
            <ellipse cx={-10} cy={-23} rx={7} ry={2.5} />
            <ellipse cx={11} cy={-23} rx={6} ry={2.5} />
            <path d="M -4 -12 C -14 0, -14 20, 0 22 C 14 20, 14 0, 4 -12" />
          </g>
          <text
            x={55}
            y={124}
            textAnchor="middle"
            fontSize={14}
            fontWeight={700}
            fill="#7AD3C8"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            bayobab
          </text>
        </g>
      ) : (
        <g>
          <rect x={1} y={33} width={108} height={122} fill="#FACC15" />
          <ellipse
            cx={55}
            cy={94}
            rx={38}
            ry={20}
            fill="none"
            stroke="#0f172a"
            strokeWidth={2.8}
          />
          <text
            x={55}
            y={100}
            textAnchor="middle"
            fontSize={17}
            fontWeight={800}
            fill="#0f172a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            MTN
          </text>
        </g>
      )}

      {/* Left Approval Sub-Cells */}
      <line x1={109} y1={32} x2={109} y2={156} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={109} y1={64} x2={202} y2={64} stroke="#0f172a" strokeWidth={1} />
      <line x1={109} y1={94} x2={202} y2={94} stroke="#0f172a" strokeWidth={1} />
      <line x1={109} y1={124} x2={202} y2={124} stroke="#0f172a" strokeWidth={1} />
      <text x={155} y={46} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0f172a">
        APPROVED
      </text>
      <text x={155} y={58} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0f172a">
        BY:
      </text>
      <text x={155} y={83} textAnchor="middle" fontSize={10} fill="#334155">
        {meta.approvedByClient}
      </text>
      <text x={155} y={113} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0f172a">
        DATE:
      </text>

      {/* MIDDLE LOGO CELL */}
      {isCustom ? (
        <g>
          <rect x={203} y={33} width={108} height={122} fill="#f8fafc" />
          <g transform="translate(257, 78)">
            <polygon
              points="0,-24 22,0 0,24 -22,0"
              fill="#1e293b"
              stroke="#2563eb"
              strokeWidth={2}
            />
            <text
              x={0}
              y={5}
              textAnchor="middle"
              fontSize={11}
              fontWeight={800}
              fill="#ffffff"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {partnerMonogram}
            </text>
          </g>
          <text
            x={257}
            y={122}
            textAnchor="middle"
            fontSize={9}
            fontWeight={800}
            fill="#0f172a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {(meta.contractorName || meta.partnerName || 'OSP CONTRACTOR').toUpperCase().slice(0, 15)}
          </text>
          <text
            x={257}
            y={136}
            textAnchor="middle"
            fontSize={8}
            fontWeight={600}
            fill="#64748b"
            fontFamily="Public Sans, sans-serif"
          >
            OSP ENGINEERING
          </text>
        </g>
      ) : isIciem ? (
        <g>
          <rect x={203} y={33} width={108} height={122} fill="#f8fafc" />
          {/* ICHIEM Geometric Telecom Emblem */}
          <g transform="translate(257, 78)">
            <polygon
              points="0,-24 22,0 0,24 -22,0"
              fill="#0f172a"
              stroke="#0284c7"
              strokeWidth={2}
            />
            <circle cx={0} cy={0} r={8} fill="#0284c7" />
            <circle cx={0} cy={0} r={3.5} fill="#ffffff" />
          </g>
          <text
            x={257}
            y={120}
            textAnchor="middle"
            fontSize={13}
            fontWeight={800}
            fill="#0f172a"
            fontFamily="Plus Jakarta Sans, sans-serif"
            letterSpacing="0.06em"
          >
            ICHIEM
          </text>
          <text
            x={257}
            y={135}
            textAnchor="middle"
            fontSize={8.5}
            fontWeight={700}
            fill="#475569"
            fontFamily="Public Sans, sans-serif"
          >
            NIGERIA LTD.
          </text>
        </g>
      ) : (
        <g>
          <rect x={203} y={33} width={108} height={122} fill="#335C67" />
          <g transform="translate(257, 78)" stroke="#7AD3C8" fill="none" strokeWidth={2}>
            <ellipse cx={0} cy={-16} rx={18} ry={4} />
            <ellipse cx={-10} cy={-23} rx={7} ry={2.5} />
            <ellipse cx={11} cy={-23} rx={6} ry={2.5} />
            <path d="M -4 -12 C -14 0, -14 20, 0 22 C 14 20, 14 0, 4 -12" />
          </g>
          <text
            x={257}
            y={124}
            textAnchor="middle"
            fontSize={14}
            fontWeight={700}
            fill="#7AD3C8"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            bayobab
          </text>
        </g>
      )}

      {/* Middle Approval / Review Sub-Cells */}
      <line x1={311} y1={32} x2={311} y2={156} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={311} y1={64} x2={404} y2={64} stroke="#0f172a" strokeWidth={1} />
      <line x1={311} y1={94} x2={404} y2={94} stroke="#0f172a" strokeWidth={1} />
      <line x1={311} y1={124} x2={404} y2={124} stroke="#0f172a" strokeWidth={1} />
      <text x={357} y={46} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0f172a">
        {isIciem || isCustom ? 'REVIEWED' : 'APPROVED'}
      </text>
      <text x={357} y={58} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0f172a">
        BY:
      </text>
      <text x={357} y={83} textAnchor="middle" fontSize={10} fill="#334155">
        {meta.approvedByPartner}
      </text>
      <text x={357} y={113} textAnchor="middle" fontSize={10} fontWeight={700} fill="#0f172a">
        DATE:
      </text>

      {/* Right Drafting Metadata Grid */}
      <line x1={404} y1={72} x2={720} y2={72} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={404} y1={112} x2={720} y2={112} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={496} y1={32} x2={496} y2={156} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={586} y1={32} x2={586} y2={112} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={636} y1={32} x2={636} y2={112} stroke="#0f172a" strokeWidth={1.2} />

      <text x={450} y={56} textAnchor="middle" fontSize={11} fontWeight={700} fill="#0f172a">
        DRAWN BY:
      </text>
      <text
        x={541}
        y={56}
        textAnchor="middle"
        fontSize={12}
        fontWeight={700}
        fill="#0f172a"
        fontFamily="JetBrains Mono, monospace"
      >
        {meta.drawnBy || (isIciem ? 'ICHIEM' : isCustom ? 'ENG' : 'EPATH')}
      </text>
      <text x={611} y={56} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0f172a">
        DATE
      </text>
      <text x={678} y={56} textAnchor="middle" fontSize={9.5} fill="#334155">
        {meta.dateLabel.slice(0, 12)}
      </text>

      <text x={450} y={96} textAnchor="middle" fontSize={11} fontWeight={700} fill="#0f172a">
        CHECKED BY:
      </text>
      <text
        x={541}
        y={96}
        textAnchor="middle"
        fontSize={11}
        fontWeight={600}
        fill="#334155"
        fontFamily="JetBrains Mono, monospace"
      >
        {meta.checkedBy || '—'}
      </text>
      <text x={611} y={96} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0f172a">
        DATE
      </text>

      <text x={450} y={132} textAnchor="middle" fontSize={11} fontWeight={700} fill="#0f172a">
        DRAWING
      </text>
      <text x={450} y={146} textAnchor="middle" fontSize={11} fontWeight={700} fill="#0f172a">
        NO.:
      </text>
      <text
        x={608}
        y={140}
        textAnchor="middle"
        fontSize={isIciem ? 14 : 16}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="JetBrains Mono, monospace"
      >
        {pageLabel}
      </text>
    </g>
  );
};

/**
 * Dynamically rotated North Compass Arrow (matching architectural CAD drafting standard)
 */
export const NorthCompassSvg: React.FC<{ x: number; y: number; rotationDeg?: number }> = ({
  x,
  y,
  rotationDeg = 0,
}) => (
  <g transform={`translate(${x}, ${y}) rotate(${rotationDeg})`}>
    <circle cx={0} cy={-2} r={24} fill="#ffffff" fillOpacity={0.85} stroke="#cbd5e1" strokeWidth={1} strokeDasharray="3 2" />
    <line x1={-28} y1={-2} x2={-20} y2={-2} stroke="#94a3b8" strokeWidth={1} />
    <line x1={20} y1={-2} x2={28} y2={-2} stroke="#94a3b8" strokeWidth={1} />
    <line x1={0} y1={22} x2={0} y2={28} stroke="#94a3b8" strokeWidth={1} />
    <text
      x={0}
      y={-31}
      textAnchor="middle"
      fontSize={13.5}
      fontWeight={800}
      fill="#be185d"
      fontFamily="Plus Jakarta Sans, sans-serif"
    >
      N
    </text>
    <polygon points="0,-24 -10,18 0,10" fill="#be185d" stroke="#831843" strokeWidth={0.8} />
    <polygon points="0,-24 10,18 0,10" fill="#f472b6" stroke="#831843" strokeWidth={0.8} />
    <circle cx={0} cy={10} r={2.2} fill="#ffffff" stroke="#831843" strokeWidth={0.8} />
  </g>
);

/**
 * Standard Trench Cross-Section Inset (R1: scoped pattern IDs for multi-page PDF printing)
 */
export const TrenchCrossSectionInset: React.FC<{
  x: number;
  y: number;
  depthMm?: number;
  widthMm?: number;
}> = ({ x, y, depthMm, widthMm }) => {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const hatchId = `soilHatch-${uid}`;
  const widthLabel = typeof widthMm === 'number' && widthMm > 0 ? String(widthMm) : 'TBC';
  const depthLabel = typeof depthMm === 'number' && depthMm > 0 ? `≥${depthMm}` : 'TBC';

  return (
    <g transform={`translate(${x}, ${y})`}>
      <defs>
        <pattern id={hatchId} width="8" height="8" patternUnits="userSpaceOnUse">
          <rect width="8" height="8" fill="#1e293b" />
          <circle cx="2" cy="2" r="0.9" fill="#94a3b8" />
          <circle cx="6" cy="5" r="0.8" fill="#cbd5e1" />
          <circle cx="3" cy="7" r="0.7" fill="#64748b" />
        </pattern>
      </defs>

      <line x1={32} y1={24} x2={176} y2={24} stroke="#0f172a" strokeWidth={1.6} />
      {[38, 48, 58, 150, 160, 170].map((gx) => (
        <line key={gx} x1={gx} y1={24} x2={gx - 5} y2={30} stroke="#0f172a" strokeWidth={1} />
      ))}

      <line x1={68} y1={14} x2={140} y2={14} stroke="#0f172a" strokeWidth={1} />
      <line x1={68} y1={9} x2={68} y2={21} stroke="#0f172a" strokeWidth={1} />
      <line x1={140} y1={9} x2={140} y2={21} stroke="#0f172a" strokeWidth={1} />
      <text x={104} y={11} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily="JetBrains Mono, monospace">
        {widthLabel}
      </text>

      <rect x={68} y={24} width={72} height={154} fill={`url(#${hatchId})`} stroke="#0f172a" strokeWidth={1.4} />

      <rect x={70} y={64} width={68} height={6} fill="#FACC15" stroke="#0f172a" strokeWidth={0.8} />
      <line x1={138} y1={67} x2={162} y2={58} stroke="#0f172a" strokeWidth={1} />
      <text x={165} y={61} fontSize={9.5} fontWeight={700} fill="#0f172a">
        Warning Tape
      </text>

      <line x1={140} y1={100} x2={162} y2={96} stroke="#0f172a" strokeWidth={1} />
      <text x={165} y={99} fontSize={9.5} fontWeight={600} fill="#0f172a">
        Extracted Materials
      </text>

      <circle cx={104} cy={166} r={9} fill="#ffffff" stroke="#0f172a" strokeWidth={1.6} />
      <circle cx={104} cy={166} r={3.5} fill="#dc2626" />

      <line x1={52} y1={24} x2={52} y2={178} stroke="#0f172a" strokeWidth={1} />
      <line x1={46} y1={67} x2={58} y2={67} stroke="#0f172a" strokeWidth={1} />
      <line x1={46} y1={178} x2={58} y2={178} stroke="#0f172a" strokeWidth={1} />
      <text
        x={44}
        y={48}
        textAnchor="middle"
        fontSize={9}
        fontWeight={700}
        transform="rotate(-90 44 48)"
        fontFamily="JetBrains Mono, monospace"
      >
        300
      </text>
      <text
        x={44}
        y={128}
        textAnchor="middle"
        fontSize={9}
        fontWeight={700}
        transform="rotate(-90 44 128)"
        fontFamily="JetBrains Mono, monospace"
      >
        {depthLabel}
      </text>

      <line x1={96} y1={162} x2={34} y2={156} stroke="#0f172a" strokeWidth={1} />
      <text x={8} y={158} fontSize={10} fontWeight={700} fill="#0f172a">
        HDPE
      </text>
      <line x1={101} y1={169} x2={34} y2={174} stroke="#0f172a" strokeWidth={1} />
      <text x={8} y={176} fontSize={10} fontWeight={700} fill="#dc2626">
        FOC
      </text>

      <line x1={68} y1={188} x2={140} y2={188} stroke="#0f172a" strokeWidth={1} />
      <text x={104} y={199} textAnchor="middle" fontSize={10} fontWeight={700} fontFamily="JetBrains Mono, monospace">
        {widthLabel}
      </text>
      <text x={104} y={213} textAnchor="middle" fontSize={10.5} fontWeight={800} fill="#0f172a">
        R1
      </text>
      <line x1={94} y1={216} x2={114} y2={216} stroke="#0f172a" strokeWidth={1.6} />
    </g>
  );
};

/**
 * Road Crossing by Thrust Boring Cross-Section Inset (Figure 1, scoped pattern IDs)
 */
export const ThrustBoringInset: React.FC<{ x: number; y: number }> = ({ x, y }) => {
  const uid = React.useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const gravelId = `roadGravel-${uid}`;

  return (
    <g transform={`translate(${x}, ${y})`}>
      <defs>
        <pattern id={gravelId} width="10" height="10" patternUnits="userSpaceOnUse">
          <rect width="10" height="10" fill="#f8fafc" />
          <circle cx="2" cy="3" r="0.9" fill="#475569" />
          <circle cx="7" cy="2" r="0.7" fill="#64748b" />
          <circle cx="5" cy="7" r="1" fill="#334155" />
          <circle cx="9" cy="8" r="0.7" fill="#475569" />
        </pattern>
      </defs>

      <rect x={82} y={18} width={118} height={15} fill={`url(#${gravelId})`} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={120} y1={18} x2={98} y2={8} stroke="#0f172a" strokeWidth={1} />
      <text x={42} y={11} fontSize={9.5} fontWeight={700} fill="#0f172a">
        Road Surface
      </text>

      <rect x={110} y={33} width={62} height={126} fill={`url(#${gravelId})`} stroke="#0f172a" strokeWidth={1.2} />
      <line x1={110} y1={62} x2={86} y2={58} stroke="#0f172a" strokeWidth={1} />
      <text x={64} y={61} fontSize={9.5} fontWeight={700} fill="#0f172a">
        Soil
      </text>

      <circle cx={141} cy={142} r={14} fill="#ffffff" stroke="#0f172a" strokeWidth={1.6} />
      <circle cx={136} cy={143} r={4.5} fill="#e2e8f0" stroke="#0f172a" strokeWidth={1.2} />
      <circle cx={146} cy={143} r={4.5} fill="#e2e8f0" stroke="#0f172a" strokeWidth={1.2} />
      <circle cx={141} cy={136} r={4.2} fill="#e2e8f0" stroke="#0f172a" strokeWidth={1.2} />
      <circle cx={141} cy={136} r={1.6} fill="#dc2626" />

      <line x1={128} y1={138} x2={88} y2={92} stroke="#0f172a" strokeWidth={1} />
      <text x={14} y={95} fontSize={9.5} fontWeight={700} fill="#0f172a">
        Ø110mm Steel pipe
      </text>

      <line x1={133} y1={144} x2={90} y2={132} stroke="#0f172a" strokeWidth={1} />
      <text x={62} y={135} fontSize={9.5} fontWeight={700} fill="#0f172a">
        HDPE
      </text>

      <line x1={137} y1={148} x2={90} y2={149} stroke="#0f172a" strokeWidth={1} />
      <text x={66} y={152} fontSize={9.5} fontWeight={700} fill="#dc2626">
        FOC
      </text>

      <line x1={206} y1={18} x2={206} y2={159} stroke="#0f172a" strokeWidth={1} />
      <line x1={200} y1={18} x2={212} y2={18} stroke="#0f172a" strokeWidth={1} />
      <line x1={200} y1={128} x2={212} y2={128} stroke="#0f172a" strokeWidth={1} />
      <line x1={200} y1={159} x2={212} y2={159} stroke="#0f172a" strokeWidth={1} />
      <text
        x={216}
        y={78}
        textAnchor="middle"
        fontSize={9}
        fontWeight={700}
        transform="rotate(-90 216 78)"
        fontFamily="JetBrains Mono, monospace"
      >
        1500
      </text>
      <text
        x={216}
        y={145}
        textAnchor="middle"
        fontSize={9}
        fontWeight={700}
        transform="rotate(-90 216 145)"
        fontFamily="JetBrains Mono, monospace"
      >
        110
      </text>

      <text x={141} y={172} textAnchor="middle" fontSize={9.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
        300
      </text>
      <text x={141} y={187} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0f172a">
        Cross Section of
      </text>
      <text x={141} y={199} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0f172a">
        Road by Thrust boring (Figure 1)
      </text>
    </g>
  );
};

/**
 * Highway Long-Haul Longitudinal Road-Crossing Profile (Umuahia & Kwale PDFs)
 * Shows Road Width X, HDPE pipe*2 X+2, Trench span X+4, 1500mm cover, and FOC sleeve.
 */
export const LongitudinalCrossingInset: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <g transform={`translate(${x}, ${y})`}>
    <rect x={0} y={0} width={286} height={192} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} />

    {/* Dimension Lines X / X+2 / X+4 */}
    <line x1={76} y1={24} x2={210} y2={24} stroke="#0f172a" strokeWidth={1} />
    <line x1={76} y1={18} x2={76} y2={30} stroke="#0f172a" strokeWidth={1} />
    <line x1={210} y1={18} x2={210} y2={30} stroke="#0f172a" strokeWidth={1} />
    <text x={143} y={20} textAnchor="middle" fontSize={9.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
      Road Width = X
    </text>

    <line x1={48} y1={42} x2={238} y2={42} stroke="#0f172a" strokeWidth={1} />
    <line x1={48} y1={36} x2={48} y2={48} stroke="#0f172a" strokeWidth={1} />
    <line x1={238} y1={36} x2={238} y2={48} stroke="#0f172a" strokeWidth={1} />
    <text x={143} y={38} textAnchor="middle" fontSize={9} fontWeight={700} fill="#1d4ed8" fontFamily="JetBrains Mono, monospace">
      HDPE pipe*2 = X + 2m
    </text>

    {/* Ground & Road Embankment Profile */}
    <path
      d="M 18 76 L 56 76 L 76 62 L 210 62 L 230 76 L 268 76"
      fill="none"
      stroke="#0f172a"
      strokeWidth={1.6}
    />
    <rect x={76} y={62} width={134} height={10} fill="#e2e8f0" stroke="#0f172a" strokeWidth={1} />
    <text x={143} y={70} textAnchor="middle" fontSize={8} fontWeight={700} fill="#0f172a">
      ASPHALT ROADWAY
    </text>

    {/* Longitudinal Sleeve Pipe & Red FOC */}
    <rect x={48} y={118} width={190} height={11} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.4} />
    <line x1={22} y1={123.5} x2={264} y2={123.5} stroke="#dc2626" strokeWidth={2.2} />
    <text x={143} y={114} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
      Ø110mm Sleeve + 2×Ø40mm HDPE + FOC
    </text>

    {/* Depth Dimension 1500mm */}
    <line x1={254} y1={62} x2={254} y2={124} stroke="#0f172a" strokeWidth={1} />
    <line x1={249} y1={62} x2={259} y2={62} stroke="#0f172a" strokeWidth={1} />
    <line x1={249} y1={124} x2={259} y2={124} stroke="#0f172a" strokeWidth={1} />
    <text
      x={267}
      y={96}
      textAnchor="middle"
      fontSize={8.5}
      fontWeight={700}
      transform="rotate(-90 267 96)"
      fontFamily="JetBrains Mono, monospace"
    >
      1500
    </text>

    {/* Bottom X+4 Span */}
    <line x1={28} y1={148} x2={258} y2={148} stroke="#0f172a" strokeWidth={1} />
    <line x1={28} y1={142} x2={28} y2={154} stroke="#0f172a" strokeWidth={1} />
    <line x1={258} y1={142} x2={258} y2={154} stroke="#0f172a" strokeWidth={1} />
    <text x={143} y={160} textAnchor="middle" fontSize={9} fontWeight={700} fontFamily="JetBrains Mono, monospace">
      Bore Pit Span = X + 4m
    </text>

    <text x={143} y={180} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#0f172a">
      Longitudinal Road Crossing Profile (HDPE*2)
    </text>
  </g>
);

/**
 * Section View of Pipe Occupation (OF. Cable) — observed in Kwale & Umuahia Long-Haul PDFs
 */
export const PipeOccupationInset: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <g transform={`translate(${x}, ${y})`}>
    <rect x={0} y={0} width={174} height={144} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} />
    {/* 2x2 Duct Bank Block */}
    <rect x={44} y={24} width={86} height={68} fill="#f1f5f9" stroke="#0f172a" strokeWidth={1.4} />
    <circle cx={68} cy={46} r={12} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
    <circle cx={68} cy={46} r={4.5} fill="#dc2626" />
    <circle cx={106} cy={46} r={12} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
    <circle cx={68} cy={74} r={12} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
    <circle cx={106} cy={74} r={12} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />

    <line x1={68} y1={42} x2={22} y2={20} stroke="#dc2626" strokeWidth={1} />
    <text x={8} y={17} fontSize={8.5} fontWeight={700} fill="#dc2626" fontFamily="JetBrains Mono, monospace">
      OF. Cable
    </text>

    <line x1={116} y1={74} x2={146} y2={84} stroke="#0f172a" strokeWidth={1} />
    <text x={136} y={96} fontSize={8} fontWeight={600} fill="#334155">
      Spare
    </text>

    <text x={87} y={114} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#0f172a">
      Section View of
    </text>
    <text x={87} y={128} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#0f172a">
      Pipe Occupation
    </text>
  </g>
);

/**
 * Drainage Crossing Detail Inset (observed in Oko Sheet 12 & Warri Jeddo PDFs)
 */
export const DrainageCrossingInset: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <g transform={`translate(${x}, ${y})`}>
    <rect x={0} y={0} width={186} height={192} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} />

    {/* Concrete U-Drain Channel */}
    <path
      d="M 24 44 L 56 44 L 56 108 L 130 108 L 130 44 L 162 44"
      fill="none"
      stroke="#0f172a"
      strokeWidth={2}
    />
    <rect x={56} y={76} width={74} height={32} fill="#e0f2fe" opacity={0.75} />
    <text x={93} y={95} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0369a1">
      DRAIN CHANNEL
    </text>

    {/* Concrete Encased 110mm GI Pipe Beneath Drain */}
    <rect x={44} y={114} width={98} height={24} fill="#cbd5e1" stroke="#0f172a" strokeWidth={1.2} />
    <rect x={22} y={121} width={142} height={10} fill="#ffffff" stroke="#0f172a" strokeWidth={1.4} />
    <line x1={18} y1={126} x2={168} y2={126} stroke="#dc2626" strokeWidth={2.2} />

    <text x={93} y={154} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
      Concrete Encasement
    </text>
    <text x={93} y={168} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#1d4ed8" fontFamily="JetBrains Mono, monospace">
      Ø110mm GI Pipe + FOC
    </text>
    <text x={93} y={183} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#0f172a">
      Drainage Crossing Detail
    </text>
  </g>
);

/**
 * Culvert Crossing (with 110mm GI PIPE) Detail Inset (observed in Oko Sheet 12 & Warri PDFs)
 */
export const CulvertCrossingInset: React.FC<{ x: number; y: number }> = ({ x, y }) => (
  <g transform={`translate(${x}, ${y})`}>
    <rect x={0} y={0} width={186} height={192} fill="#ffffff" stroke="#cbd5e1" strokeWidth={1} />

    {/* Road Slab Over Box Culvert */}
    <rect x={20} y={36} width={146} height={14} fill="#e2e8f0" stroke="#0f172a" strokeWidth={1.2} />
    <text x={93} y={46} textAnchor="middle" fontSize={8} fontWeight={700} fill="#0f172a">
      ROAD DECK SLAB
    </text>

    {/* Box Culvert Opening */}
    <rect x={54} y={50} width={78} height={62} fill="#f8fafc" stroke="#0f172a" strokeWidth={2} />
    <text x={93} y={84} textAnchor="middle" fontSize={9} fontWeight={700} fill="#475569">
      BOX CULVERT
    </text>

    {/* Clamped 110mm GI Pipe Carrying FOC Across Culvert */}
    <rect x={16} y={56} width={154} height={9} fill="#ffffff" stroke="#0f172a" strokeWidth={1.4} />
    <line x1={12} y1={60.5} x2={174} y2={60.5} stroke="#dc2626" strokeWidth={2.2} />

    <text x={93} y={136} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
      Steel Saddle Clamps @ 1.5m
    </text>
    <text x={93} y={152} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#1d4ed8" fontFamily="JetBrains Mono, monospace">
      110mm Galvanized Iron Pipe
    </text>
    <text x={93} y={172} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#0f172a">
      Culvert Crossing
    </text>
    <text x={93} y={184} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a">
      (with 110mm GI PIPE)
    </text>
  </g>
);
