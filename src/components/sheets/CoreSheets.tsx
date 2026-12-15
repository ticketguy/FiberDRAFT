import React, { useId } from 'react';
import { EngineeringPackage } from '../../types/engineering';
import { getPackageRoutePolylines } from '../../lib/utmGeometry';
import {
  BlackTowerGlyph,
  CadDraftingDefs,
  getCadPatternIds,
  RedTowerGlyph,
} from './CadSvgPrimitives';
import { NorthCompassSvg, TitleBlockSvg } from './TitleBlockSvg';

interface BaseSheetProps {
  pkg: EngineeringPackage;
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

const SheetFrame: React.FC<{
  children: React.ReactNode;
  defsPrefix?: string;
}> = ({ children, defsPrefix }) => (
  <svg
    viewBox="0 0 1400 990"
    className="w-full h-full bg-white block select-none"
    xmlns="http://www.w3.org/2000/svg"
  >
    {defsPrefix && <CadDraftingDefs idPrefix={defsPrefix} />}
    {/* Double Engineering Drawing Border */}
    <rect x={22} y={22} width={1356} height={946} fill="#ffffff" stroke="#0f172a" strokeWidth={2.4} />
    <rect x={29} y={29} width={1342} height={932} fill="none" stroke="#0f172a" strokeWidth={1} />
    {children}
  </svg>
);

/**
 * SHEET 1 — Cover Sheet & Route Summary Table
 * Supports CUSTOM dynamic client/contractor headers alongside historical MTN_BAYOBAB and BAYOBAB_ICHIEM styles.
 */
export const CoverSheetSvg: React.FC<BaseSheetProps> = ({ pkg }) => {
  const { meta, routes, nodes } = pkg;
  const stageLabel =
    meta.stage === 'AS-BUILT'
      ? 'AS-BUILT DESIGN'
      : meta.stage === 'LLD'
        ? 'LLD DESIGN'
        : 'HLD DESIGN';
  const displayRegion = meta.headerRegionOverride || meta.region || 'REGION NOT SPECIFIED';
  const lengthHeader = routes[0]?.rawCoverOverrides?.lengthHeaderTypo || 'Route Length(m)';
  const style = meta.titleBlockStyle || 'CUSTOM';
  const isCustom = style === 'CUSTOM';
  const isIciem = style === 'BAYOBAB_ICHIEM';

  const totalRouteMeters =
    routes.reduce((sum, r) => sum + (r.lengthMeters || 0), 0) ||
    nodes[nodes.length - 1]?.cumulativeMeters ||
    0;
  const allRoutesHaveCable =
    routes.length > 0 && routes.every((r) => typeof r.cableLengthMeters === 'number' && r.cableLengthMeters > 0);
  const totalCableMeters = allRoutesHaveCable
    ? routes.reduce((sum, r) => sum + (r.cableLengthMeters || 0), 0)
    : undefined;
  const jointCount = nodes.filter((n) => n.isJointBox).length;

  const clientMonogram = makeMonogram(meta.clientName, 'CL');
  const partnerMonogram = makeMonogram(meta.partnerName || meta.contractorName, 'OSP');
  const visibleRoutes = routes.slice(0, 7);
  const rowHeight = visibleRoutes.length > 5 ? 36 : 42;

  return (
    <svg
      viewBox="0 0 1400 990"
      className="w-full h-full bg-white block select-none"
      xmlns="http://www.w3.org/2000/svg"
    >
      {/* Crisp Double Architectural Cover Frame */}
      <rect x={82} y={48} width={1236} height={894} fill="#ffffff" stroke="#0f172a" strokeWidth={2.2} />
      <rect x={90} y={56} width={1220} height={878} fill="none" stroke="#64748b" strokeWidth={1} />

      {/* Top Client / Partner Header Branding */}
      {isCustom ? (
        <g transform="translate(360, 106)">
          {/* Dynamic Client Emblem */}
          <rect x={0} y={8} width={78} height={68} rx={6} fill="#0f172a" />
          <rect x={9} y={17} width={60} height={50} rx={4} fill="none" stroke="#38bdf8" strokeWidth={1.8} />
          <text
            x={39}
            y={49}
            textAnchor="middle"
            fontSize={18}
            fontWeight={800}
            fill="#f8fafc"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {clientMonogram}
          </text>
          <text
            x={94}
            y={38}
            fontSize={22}
            fontWeight={800}
            fill="#0f172a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {(meta.clientName || 'PROJECT CLIENT').slice(0, 22)}
          </text>
          <text
            x={94}
            y={58}
            fontSize={11}
            fontWeight={700}
            fill="#475569"
            fontFamily="Public Sans, sans-serif"
            letterSpacing="0.06em"
          >
            NETWORK OWNER / CLIENT
          </text>

          <line x1={346} y1={10} x2={346} y2={76} stroke="#cbd5e1" strokeWidth={1.8} />

          {/* Dynamic Engineering / Contractor Emblem */}
          <g transform="translate(396, 42)">
            <polygon points="0,-24 22,0 0,24 -22,0" fill="#1e293b" stroke="#2563eb" strokeWidth={2} />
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
            x={434}
            y={38}
            fontSize={21}
            fontWeight={800}
            fill="#0f172a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {(meta.partnerName || meta.contractorName || 'OSP ENGINEERING').slice(0, 22)}
          </text>
          <text
            x={434}
            y={58}
            fontSize={11}
            fontWeight={700}
            fill="#475569"
            fontFamily="Public Sans, sans-serif"
            letterSpacing="0.06em"
          >
            DESIGN &amp; BUILD CONTRACTOR
          </text>
        </g>
      ) : isIciem ? (
        <g transform="translate(474, 108)">
          <g transform="translate(0, 4)">
            <g transform="translate(26, 36)" stroke="#0f172a" fill="none" strokeWidth={2.2}>
              <ellipse cx={0} cy={-18} rx={22} ry={4.5} />
              <ellipse cx={-12} cy={-27} rx={8} ry={3} />
              <ellipse cx={12} cy={-27} rx={8} ry={3} />
              <path d="M -5 -13 C -17 2, -16 26, 0 28 C 16 26, 17 2, 5 -13" />
            </g>
            <text
              x={64}
              y={52}
              fontSize={30}
              fontWeight={700}
              fill="#0f172a"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              bayobab
            </text>
            <text
              x={66}
              y={72}
              fontSize={11}
              fontWeight={600}
              fill="#475569"
              fontFamily="Public Sans, sans-serif"
            >
              An MTN Group Company
            </text>
          </g>
          <line x1={232} y1={8} x2={232} y2={84} stroke="#cbd5e1" strokeWidth={1.6} />
          <g transform="translate(260, 12)">
            <g transform="translate(22, 30)">
              <polygon points="0,-24 22,0 0,24 -22,0" fill="#0f172a" stroke="#0284c7" strokeWidth={2} />
              <circle cx={0} cy={0} r={8} fill="#0284c7" />
              <circle cx={0} cy={0} r={3.5} fill="#ffffff" />
            </g>
            <text
              x={56}
              y={34}
              fontSize={24}
              fontWeight={800}
              fill="#0f172a"
              fontFamily="Plus Jakarta Sans, sans-serif"
              letterSpacing="0.05em"
            >
              ICHIEM
            </text>
            <text
              x={56}
              y={54}
              fontSize={12}
              fontWeight={700}
              fill="#475569"
              fontFamily="Public Sans, sans-serif"
            >
              NIGERIA LIMITED
            </text>
          </g>
        </g>
      ) : (
        <g transform="translate(558, 108)">
          <rect x={0} y={0} width={86} height={86} fill="#FACC15" />
          <ellipse cx={43} cy={43} rx={30} ry={16} fill="none" stroke="#0f172a" strokeWidth={2.5} />
          <text
            x={43}
            y={49}
            textAnchor="middle"
            fontSize={14}
            fontWeight={800}
            fill="#0f172a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            MTN
          </text>

          <g transform="translate(110, 4)">
            <g transform="translate(26, 36)" stroke="#0f172a" fill="none" strokeWidth={2.2}>
              <ellipse cx={0} cy={-18} rx={22} ry={4.5} />
              <ellipse cx={-12} cy={-27} rx={8} ry={3} />
              <ellipse cx={12} cy={-27} rx={8} ry={3} />
              <path d="M -5 -13 C -17 2, -16 26, 0 28 C 16 26, 17 2, 5 -13" />
            </g>
            <text
              x={64}
              y={52}
              fontSize={30}
              fontWeight={700}
              fill="#0f172a"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              bayobab
            </text>
            <text
              x={66}
              y={72}
              fontSize={11}
              fontWeight={600}
              fill="#475569"
              fontFamily="Public Sans, sans-serif"
            >
              An MTN Group Company
            </text>
          </g>
        </g>
      )}

      {/* Main Cover Table Box */}
      <g transform="translate(150, 218)">
        {/* Title Banner */}
        <rect x={0} y={0} width={1100} height={96} fill="#ffffff" stroke="#0f172a" strokeWidth={1.8} />
        <text
          x={550}
          y={42}
          textAnchor="middle"
          fontSize={28}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          {meta.projectTitle || 'OSP FIBER PROJECT'} {stageLabel}
        </text>
        <text
          x={550}
          y={77}
          textAnchor="middle"
          fontSize={23}
          fontWeight={800}
          fill={meta.headerRegionOverride ? '#b91c1c' : '#1e3a8a'}
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          ({displayRegion})
        </text>

        {/* Fibre Name / Code Row */}
        <rect x={0} y={96} width={264} height={84} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.6} />
        <rect x={264} y={96} width={836} height={84} fill="#ffffff" stroke="#0f172a" strokeWidth={1.6} />
        <text
          x={132}
          y={132}
          textAnchor="middle"
          fontSize={22}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          Fibre Name /
        </text>
        <text
          x={132}
          y={162}
          textAnchor="middle"
          fontSize={22}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          Code:
        </text>
        <text
          x={682}
          y={152}
          textAnchor="middle"
          fontSize={meta.fibreCode.length > 26 ? 30 : 38}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
          letterSpacing="0.02em"
        >
          {meta.fibreCode || 'UNASSIGNED'}
        </text>

        {/* Route Table Header + Rows + Summary Total Bar */}
        <g transform="translate(0, 180)">
          {(() => {
            const cols = [
              { label: 'LEG', w: 72 },
              { label: 'Route ID', w: 112 },
              { label: 'Route Name', w: 132 },
              { label: 'A–End Site ID', w: 102 },
              { label: 'A–End Latitude', w: 118 },
              { label: 'A–End Longitude', w: 118 },
              { label: 'B–End Site ID', w: 102 },
              { label: 'B–End Latitude', w: 116 },
              { label: 'B–End Longitude', w: 116 },
              { label: lengthHeader, w: 112 },
            ];
            let cx = 0;
            const summaryY = 38 + Math.max(visibleRoutes.length, 1) * rowHeight;

            return (
              <>
                {cols.map((col, idx) => {
                  const x = cx;
                  cx += col.w;
                  return (
                    <g key={idx}>
                      <rect
                        x={x}
                        y={0}
                        width={col.w}
                        height={38}
                        fill="#0f172a"
                        stroke="#0f172a"
                        strokeWidth={1.3}
                      />
                      <text
                        x={x + col.w / 2}
                        y={23}
                        textAnchor="middle"
                        fontSize={10.5}
                        fontWeight={700}
                        fill="#f8fafc"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        {col.label}
                      </text>
                    </g>
                  );
                })}

                {visibleRoutes.length === 0 ? (
                  <g>
                    <rect x={0} y={38} width={1100} height={rowHeight} fill="#ffffff" stroke="#0f172a" strokeWidth={1.3} />
                    <text
                      x={550}
                      y={38 + rowHeight / 2 + 4}
                      textAnchor="middle"
                      fontSize={12}
                      fontWeight={600}
                      fill="#64748b"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      No route legs defined yet — import KMZ or add routes in Engineering Suite
                    </text>
                  </g>
                ) : (
                  visibleRoutes.map((route, rIdx) => {
                    const y = 38 + rIdx * rowHeight;
                    const aLat =
                      route.rawCoverOverrides?.aEndLatDisplay || `${route.aEndLat.toFixed(6)}° N`;
                    const aLon =
                      route.rawCoverOverrides?.aEndLonDisplay || `${route.aEndLon.toFixed(6)}° E`;
                    const bLat =
                      route.rawCoverOverrides?.bEndLatDisplay || `${route.bEndLat.toFixed(6)}° N`;
                    const bLon =
                      route.rawCoverOverrides?.bEndLonDisplay || `${route.bEndLon.toFixed(6)}° E`;

                    const values = [
                      `R${rIdx + 1}`,
                      route.routeId,
                      route.routeName,
                      route.aEndSiteId,
                      aLat,
                      aLon,
                      route.bEndSiteId,
                      bLat,
                      bLon,
                      `${route.lengthMeters.toLocaleString()}m`,
                    ];

                    let rx = 0;
                    return (
                      <g key={route.id}>
                        {cols.map((col, cIdx) => {
                          const x = rx;
                          rx += col.w;
                          const isMono = cIdx === 0 || cIdx >= 3;
                          const hasCoordWarning =
                            (cIdx === 4 && route.rawCoverOverrides?.aEndLatDisplay) ||
                            (cIdx === 5 && route.rawCoverOverrides?.aEndLonDisplay) ||
                            (cIdx === 7 && route.rawCoverOverrides?.bEndLatDisplay) ||
                            (cIdx === 8 && route.rawCoverOverrides?.bEndLonDisplay);
                          return (
                            <g key={cIdx}>
                              <rect
                                x={x}
                                y={y}
                                width={col.w}
                                height={rowHeight}
                                fill={
                                  hasCoordWarning
                                    ? '#fef2f2'
                                    : rIdx % 2 === 1
                                      ? '#f8fafc'
                                      : '#ffffff'
                                }
                                stroke="#0f172a"
                                strokeWidth={1.2}
                              />
                              <text
                                x={x + col.w / 2}
                                y={y + rowHeight / 2 + 4}
                                textAnchor="middle"
                                fontSize={isMono ? 10.8 : 11}
                                fontWeight={cIdx === 0 || cIdx === 3 || cIdx === 6 || cIdx === 9 ? 700 : 500}
                                fill={hasCoordWarning ? '#b91c1c' : '#0f172a'}
                                fontFamily={
                                  isMono
                                    ? 'JetBrains Mono, monospace'
                                    : 'Public Sans, sans-serif'
                                }
                              >
                                {values[cIdx].length > 18
                                  ? `${values[cIdx].slice(0, 17)}…`
                                  : values[cIdx]}
                              </text>
                            </g>
                          );
                        })}
                      </g>
                    );
                  })
                )}

                {/* TOTAL / ENGINEERING SUMMARY BAR */}
                <rect
                  x={0}
                  y={summaryY}
                  width={988}
                  height={40}
                  fill="#eff6ff"
                  stroke="#0f172a"
                  strokeWidth={1.5}
                />
                <rect
                  x={988}
                  y={summaryY}
                  width={112}
                  height={40}
                  fill="#dbeafe"
                  stroke="#0f172a"
                  strokeWidth={1.5}
                />
                <text
                  x={18}
                  y={summaryY + 24}
                  fontSize={11.5}
                  fontWeight={800}
                  fill="#0f172a"
                  fontFamily="JetBrains Mono, monospace"
                >
                  TOTAL SUMMARY · {routes.length} LEG{routes.length === 1 ? '' : 'S'} · {nodes.length} CHAMBERS ·{' '}
                  {jointCount} JOINT{jointCount === 1 ? '' : 'S'}
                  {meta.cableSpec ? ` · ${meta.cableSpec}` : ''}
                  {totalCableMeters ? ` · CABLE: ${totalCableMeters.toLocaleString()}m` : ''}
                </text>
                <text
                  x={1044}
                  y={summaryY + 24}
                  textAnchor="middle"
                  fontSize={12.5}
                  fontWeight={800}
                  fill="#1e3a8a"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {totalRouteMeters.toLocaleString()}m
                </text>
              </>
            );
          })()}
        </g>
      </g>

      {/* Contractor Branding & Date Footer */}
      <g transform="translate(700, 792)">
        <g transform="translate(-95, -28)">
          <text
            x={72}
            y={16}
            textAnchor="end"
            fontSize={20}
            fontWeight={800}
            fill="#1e3a8a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {(meta.contractorName || 'OSP').split(' ')[0]}
          </text>
          <text
            x={72}
            y={36}
            textAnchor="end"
            fontSize={15}
            fontWeight={700}
            fill="#1e3a8a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {(meta.contractorName || '').split(' ').slice(1).join(' ') || 'Engineering'}
          </text>
          <g transform="translate(100, 14)">
            <circle cx={0} cy={0} r={16} fill="none" stroke="#0d9488" strokeWidth={3} />
            <path d="M -12 0 L 12 0 M 0 -12 L 0 12" stroke="#0284c7" strokeWidth={2.6} />
            <circle cx={0} cy={0} r={5} fill="#0d9488" />
          </g>
        </g>

        <text
          x={0}
          y={72}
          textAnchor="middle"
          fontSize={28}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
          letterSpacing="0.04em"
        >
          {meta.dateLabel}
        </text>
      </g>
    </svg>
  );
};

/**
 * SHEET 2 — Complete 64-Symbol OSP Engineering Legend
 * Every single symbol 1–64 rendered with crisp CAD vector artwork and scoped pattern IDs.
 */
export const LegendSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const uid = useId();
  const defsPrefix = `legend-${sheetNumber}-${uid}`;
  const pat = getCadPatternIds(defsPrefix);

  const col1 = [
    'Building', 'Highway', 'Main Road', 'Path', 'Fence', 'Bridge', 'Crossover', 'Drainage',
    'River', 'Dam', 'Mountain or Hill', 'Downfold', 'Highland', 'Pond or Lake', 'Dry field', 'Paddy field',
  ];
  const col2 = [
    'Protection slope & bank', 'Forest', 'Tree', 'Orchard', 'Grass', 'Tomb', 'Well', 'Railway',
    'Tower', 'Electric Line', 'KM Pole', 'Water Pipe', 'Direct-buried OFC', 'Direct-buried Spec', 'Duct OFC', 'Existing FOC',
  ];
  const col3 = [
    'Existing Handhole', 'Suburban Handhole', 'Urban Handhole', 'Beeline Marker', 'Joint Marker',
    'Corner Marker', 'Reservation Marker', 'Pit Marker for Blow Fiber', 'Culvert', 'Rising Steel Pipe',
    'Electric pole', 'Wooden pole', 'Existing Concrete pole', 'New Concrete pole', 'Cable Duct In-Building', 'Wall Hole',
  ];
  const col4 = [
    'Wire Netting', 'Cable Connecting Cabinet', 'Data Equipment Site', 'Station',
    'Gravel Soil (GS)', 'Swamp Area (SA)', 'Rock Area (RA)',
  ];

  const sampleStdNode = pkg.nodes.find((n) => !n.isJointBox) || pkg.nodes[0];
  const sampleJbNode = pkg.nodes.find((n) => n.isJointBox);

  const renderSymbol = (index: number) => {
    switch (index) {
      case 1: // Building
        return (
          <rect
            x={-28}
            y={-11}
            width={56}
            height={22}
            fill={`url(#${pat.bldgHatch})`}
            stroke="#0f172a"
            strokeWidth={1.3}
          />
        );
      case 2: // Highway
        return (
          <g stroke="#0f172a" strokeWidth={1.3}>
            <line x1={-36} y1={-8} x2={36} y2={-8} />
            <line x1={-36} y1={-1.5} x2={36} y2={-1.5} stroke="#64748b" strokeWidth={1} strokeDasharray="6 4" />
            <line x1={-36} y1={1.5} x2={36} y2={1.5} stroke="#64748b" strokeWidth={1} strokeDasharray="6 4" />
            <line x1={-36} y1={8} x2={36} y2={8} />
          </g>
        );
      case 3: // Main Road
        return (
          <g stroke="#0f172a" strokeWidth={1.3}>
            <line x1={-36} y1={-5.5} x2={36} y2={-5.5} />
            <line x1={-36} y1={0} x2={36} y2={0} stroke="#64748b" strokeWidth={0.9} strokeDasharray="6 4" />
            <line x1={-36} y1={5.5} x2={36} y2={5.5} />
          </g>
        );
      case 4: // Path
        return <line x1={-36} y1={0} x2={36} y2={0} stroke="#0f172a" strokeWidth={1.2} strokeDasharray="5 3" />;
      case 5: // Fence
        return (
          <g stroke="#0f172a" strokeWidth={1.1}>
            <line x1={-34} y1={0} x2={34} y2={0} />
            {[-24, -8, 8, 24].map((fx) => (
              <g key={fx}>
                <line x1={fx - 3} y1={-4} x2={fx + 3} y2={4} />
                <line x1={fx + 3} y1={-4} x2={fx - 3} y2={4} />
              </g>
            ))}
          </g>
        );
      case 6: // Bridge
        return (
          <g stroke="#0f172a" strokeWidth={1.3} fill="none">
            <path d="M -28 -9 L -18 -4 L 18 -4 L 28 -9" />
            <path d="M -28 9 L -18 4 L 18 4 L 28 9" />
            <line x1={-12} y1={-4} x2={-12} y2={4} strokeWidth={1} />
            <line x1={12} y1={-4} x2={12} y2={4} strokeWidth={1} />
          </g>
        );
      case 7: // Crossover
        return (
          <g stroke="#0f172a" strokeWidth={1.2} fill="none">
            <line x1={-32} y1={-5} x2={32} y2={-5} />
            <line x1={-32} y1={5} x2={32} y2={5} />
            <line x1={-6} y1={-12} x2={-6} y2={-5} />
            <line x1={6} y1={-12} x2={6} y2={-5} />
            <line x1={-6} y1={5} x2={-6} y2={12} />
            <line x1={6} y1={5} x2={6} y2={12} />
          </g>
        );
      case 8: // Drainage
        return (
          <g stroke="#0284c7" strokeWidth={1.2} fill="none">
            <line x1={-34} y1={-4} x2={34} y2={-4} />
            <line x1={-34} y1={4} x2={34} y2={4} />
            <path d="M -18 0 L -8 0 M -11 -2.5 L -8 0 L -11 2.5" />
            <path d="M 8 0 L 18 0 M 15 -2.5 L 18 0 L 15 2.5" />
          </g>
        );
      case 9: // River
        return (
          <g stroke="#0284c7" strokeWidth={1.4} fill="none">
            <path d="M -34 -3 Q -12 -11 8 -3 T 34 -4" />
            <path d="M -34 5 Q -12 -3 8 5 T 34 4" />
          </g>
        );
      case 10: // Dam
        return (
          <g stroke="#0f172a" strokeWidth={1.2} fill="none">
            <line x1={-34} y1={-3} x2={34} y2={-3} strokeWidth={1.8} />
            {[-28, -20, -12, -4, 4, 12, 20, 28].map((dx) => (
              <line key={dx} x1={dx} y1={-3} x2={dx} y2={6} />
            ))}
          </g>
        );
      case 11: // Mountain or Hill
        return (
          <g stroke="#475569" strokeWidth={1.2} fill="none">
            <ellipse cx={0} cy={0} rx={26} ry={10} />
            <ellipse cx={0} cy={0} rx={14} ry={5} />
            <circle cx={0} cy={0} r={1.8} fill="#475569" />
          </g>
        );
      case 12: // Downfold
        return (
          <g stroke="#475569" strokeWidth={1.2} fill="none">
            <path d="M -28 -6 Q 0 12 28 -6" />
            <line x1={-16} y1={0} x2={-14} y2={-5} />
            <line x1={0} y1={3} x2={0} y2={-3} />
            <line x1={16} y1={0} x2={14} y2={-5} />
          </g>
        );
      case 13: // Highland
        return (
          <g stroke="#475569" strokeWidth={1.2} fill="none">
            <path d="M -28 6 Q 0 -12 28 6" />
            <line x1={-16} y1={0} x2={-18} y2={6} />
            <line x1={0} y1={-3} x2={0} y2={4} />
            <line x1={16} y1={0} x2={18} y2={6} />
          </g>
        );
      case 14: // Pond or Lake
        return (
          <ellipse
            cx={0}
            cy={0}
            rx={28}
            ry={11}
            fill={`url(#${pat.waterLines})`}
            stroke="#0284c7"
            strokeWidth={1.2}
          />
        );
      case 15: // Dry field
        return (
          <g stroke="#64748b" strokeWidth={1} fill="none">
            <rect x={-26} y={-9} width={52} height={18} strokeDasharray="3 2" />
            <line x1={-18} y1={-3} x2={18} y2={-3} strokeDasharray="4 4" />
            <line x1={-18} y1={3} x2={18} y2={3} strokeDasharray="4 4" />
          </g>
        );
      case 16: // Paddy field
        return (
          <g stroke="#15803d" strokeWidth={1.1} fill="none">
            <rect x={-26} y={-9} width={52} height={18} />
            {[-14, 0, 14].map((px) => (
              <path key={px} d={`M ${px - 4} 3 L ${px} -4 L ${px + 4} 3 M ${px} -4 L ${px} 4`} />
            ))}
          </g>
        );
      case 17: // Protection slope & bank
        return (
          <g stroke="#0f172a" strokeWidth={1.1}>
            <line x1={-32} y1={-5} x2={32} y2={-5} strokeWidth={1.5} />
            {[-26, -18, -10, -2, 6, 14, 22].map((sx, idx) => (
              <line key={sx} x1={sx} y1={-5} x2={sx} y2={idx % 2 === 0 ? 7 : 2} />
            ))}
          </g>
        );
      case 18: // Forest
        return (
          <g>
            {[-18, 0, 18].map((tx) => (
              <g key={tx} transform={`translate(${tx}, 0)`}>
                <circle cx={0} cy={-4} r={6} fill="#22c55e" stroke="#14532d" strokeWidth={1} />
                <line x1={0} y1={2} x2={0} y2={9} stroke="#78350f" strokeWidth={1.6} />
              </g>
            ))}
          </g>
        );
      case 19: // Tree
        return (
          <g>
            <circle cx={0} cy={-4} r={7.5} fill="#16a34a" stroke="#14532d" strokeWidth={1.1} />
            <line x1={0} y1={3.5} x2={0} y2={10} stroke="#78350f" strokeWidth={2} />
          </g>
        );
      case 20: // Orchard
        return (
          <g stroke="#15803d" strokeWidth={1.1} fill="none">
            {[-18, 0, 18].map((ox) => (
              <g key={ox}>
                <circle cx={ox} cy={-4} r={4} />
                <circle cx={ox} cy={6} r={4} />
              </g>
            ))}
          </g>
        );
      case 21: // Grass
        return (
          <g stroke="#16a34a" strokeWidth={1.2} fill="none">
            {[-16, 0, 16].map((gx) => (
              <path key={gx} d={`M ${gx - 4} 5 L ${gx - 6} -3 M ${gx} 5 L ${gx} -5 M ${gx + 4} 5 L ${gx + 6} -3`} />
            ))}
          </g>
        );
      case 22: // Tomb
        return (
          <g stroke="#0f172a" strokeWidth={1.3} fill="none">
            <path d="M -10 8 A 10 10 0 0 1 10 8 Z" />
            <line x1={0} y1={-9} x2={0} y2={-2} />
            <line x1={-4} y1={-6} x2={4} y2={-6} />
          </g>
        );
      case 23: // Well
        return (
          <g stroke="#0284c7" strokeWidth={1.4} fill="none">
            <circle cx={0} cy={0} r={8} fill="#e0f2fe" />
            <circle cx={0} cy={0} r={2.5} fill="#0284c7" />
          </g>
        );
      case 24: // Railway
        return (
          <g stroke="#0f172a" strokeWidth={1.3}>
            <line x1={-36} y1={-3} x2={36} y2={-3} />
            <line x1={-36} y1={3} x2={36} y2={3} />
            {[-28, -16, -4, 8, 20, 32].map((rx) => (
              <line key={rx} x1={rx} y1={-6} x2={rx} y2={6} strokeWidth={1.1} />
            ))}
          </g>
        );
      case 25: // Tower
        return <RedTowerGlyph x={0} y={2} scale={0.55} />;
      case 26: // Electric Line
        return (
          <g stroke="#0f172a" strokeWidth={1.2} fill="none">
            <line x1={-34} y1={0} x2={34} y2={0} />
            <path d="M -6 -6 L 2 0 L -2 0 L 6 6" stroke="#dc2626" strokeWidth={1.4} />
          </g>
        );
      case 27: // KM Pole
        return (
          <g>
            <rect x={-12} y={-8} width={24} height={16} rx={2} fill="#ffffff" stroke="#0f172a" strokeWidth={1.2} />
            <text x={0} y={3.5} textAnchor="middle" fontSize={8.5} fontWeight={800} fontFamily="JetBrains Mono, monospace">
              KM
            </text>
          </g>
        );
      case 28: // Water Pipe
        return (
          <g stroke="#0284c7" strokeWidth={1.4}>
            <line x1={-34} y1={0} x2={34} y2={0} />
            <rect x={-10} y={-5.5} width={20} height={11} fill="#ffffff" stroke="none" />
            <text x={0} y={3.5} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#0284c7">
              W
            </text>
          </g>
        );
      case 29: // Direct-buried OFC
        return (
          <g>
            <line x1={-36} y1={5} x2={36} y2={5} stroke="#dc2626" strokeWidth={3} />
            <text x={0} y={-2} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
              K0+500
            </text>
          </g>
        );
      case 30: // Direct-buried Spec
        return (
          <g>
            <line x1={-36} y1={5} x2={36} y2={5} stroke="#dc2626" strokeWidth={2.8} strokeDasharray="8 3" />
            <text x={0} y={-2} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#dc2626" fontFamily="JetBrains Mono, monospace">
              OFC SPEC
            </text>
          </g>
        );
      case 31: // Duct OFC
        return (
          <g>
            <line x1={-36} y1={5} x2={36} y2={5} stroke="#dc2626" strokeWidth={2.6} />
            <line x1={-36} y1={9} x2={36} y2={9} stroke="#0f172a" strokeWidth={1.2} />
            <text x={0} y={-2} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
              HDPE DUCT
            </text>
          </g>
        );
      case 32: // Existing FOC
        return (
          <g>
            <line x1={-36} y1={0} x2={36} y2={0} stroke="#0f172a" strokeWidth={1.6} strokeDasharray="6 3" />
            <rect x={-16} y={-6} width={32} height={12} fill="#ffffff" />
            <text x={0} y={3.5} textAnchor="middle" fontSize={9} fontWeight={800} fill="#0f172a">
              FOC
            </text>
          </g>
        );
      case 33: // Existing Handhole
      case 34: // Suburban Handhole
      case 35: // Urban Handhole
        return (
          <g>
            <line x1={-34} y1={0} x2={34} y2={0} stroke="#0f172a" strokeWidth={1.3} />
            <rect
              x={-13}
              y={-9}
              width={26}
              height={18}
              fill={index === 35 ? '#0f172a' : '#ffffff'}
              stroke="#0f172a"
              strokeWidth={1.5}
            />
            {index === 33 && <text x={0} y={4} textAnchor="middle" fontSize={10} fontWeight={800}>E</text>}
            {index === 34 && <line x1={0} y1={-7} x2={0} y2={7} stroke="#0f172a" strokeWidth={1.5} />}
            {index === 35 && <circle cx={0} cy={0} r={4} fill="none" stroke="#ffffff" strokeWidth={1.4} />}
          </g>
        );
      case 36:
      case 37:
      case 38:
      case 39:
      case 40:
        return (
          <g>
            <rect x={-9} y={-10} width={18} height={20} rx={2} fill="#ffffff" stroke="#0f172a" strokeWidth={1.3} />
            <text x={0} y={4} textAnchor="middle" fontSize={9.5} fontWeight={800} fontFamily="JetBrains Mono, monospace">
              {index === 36 ? 'B' : index === 37 ? 'J' : index === 38 ? 'C' : index === 39 ? 'R' : 'P'}
            </text>
          </g>
        );
      case 41: // Culvert
        return (
          <g stroke="#0369a1" strokeWidth={1.4} fill="none">
            <line x1={-16} y1={-6} x2={16} y2={-6} />
            <line x1={-16} y1={6} x2={16} y2={6} />
            <path d="M -22 -10 L -16 -6 L -16 6 L -22 10 M 22 -10 L 16 -6 L 16 6 L 22 10" />
          </g>
        );
      case 42: // Rising Steel Pipe
        return (
          <g stroke="#0f172a" strokeWidth={1.5} fill="none">
            <path d="M -18 8 L 0 8 L 0 -9" />
            <polygon points="0,-12 -4,-6 4,-6" fill="#0f172a" stroke="none" />
          </g>
        );
      case 43: // Electric pole
        return (
          <g stroke="#0f172a" strokeWidth={1.4} fill="none">
            <circle cx={0} cy={0} r={7} />
            <line x1={-7} y1={0} x2={7} y2={0} />
            <line x1={0} y1={-7} x2={0} y2={7} />
          </g>
        );
      case 44: // Wooden pole
        return <circle cx={0} cy={0} r={6.5} fill="#fef3c7" stroke="#92400e" strokeWidth={1.5} />;
      case 45: // Existing Concrete pole
        return (
          <g>
            <circle cx={0} cy={0} r={7} fill="#e2e8f0" stroke="#0f172a" strokeWidth={1.4} />
            <circle cx={0} cy={0} r={2.2} fill="#0f172a" />
          </g>
        );
      case 46: // New Concrete pole
        return <circle cx={0} cy={0} r={7} fill="#0f172a" stroke="#0f172a" strokeWidth={1.4} />;
      case 47: // Cable Duct In-Building
        return (
          <g stroke="#0f172a" strokeWidth={1.2} fill="none">
            <rect x={-20} y={-8} width={40} height={16} />
            <line x1={-20} y1={0} x2={20} y2={0} stroke="#dc2626" strokeWidth={1.8} strokeDasharray="5 2" />
          </g>
        );
      case 48: // Wall Hole
        return (
          <g stroke="#0f172a" strokeWidth={1.4} fill="none">
            <line x1={0} y1={-11} x2={0} y2={11} strokeWidth={2.4} />
            <circle cx={0} cy={0} r={4.5} fill="#ffffff" />
            <line x1={-18} y1={0} x2={18} y2={0} stroke="#dc2626" strokeWidth={1.4} />
          </g>
        );
      case 49: // Wire Netting
        return (
          <g stroke="#475569" strokeWidth={1} fill="none">
            <rect x={-26} y={-8} width={52} height={16} />
            <line x1={-26} y1={-8} x2={-10} y2={8} />
            <line x1={-10} y1={-8} x2={6} y2={8} />
            <line x1={6} y1={-8} x2={22} y2={8} />
            <line x1={-10} y1={-8} x2={-26} y2={8} />
            <line x1={6} y1={-8} x2={-10} y2={8} />
            <line x1={22} y1={-8} x2={6} y2={8} />
          </g>
        );
      case 50: // Cable Connecting Cabinet
        return (
          <g>
            <rect x={-16} y={-9} width={32} height={18} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.4} />
            <line x1={-16} y1={-9} x2={16} y2={9} stroke="#0f172a" strokeWidth={1.1} />
          </g>
        );
      case 51: // Data Equipment Site
        return (
          <g>
            <rect x={-18} y={-9} width={36} height={18} fill="#eff6ff" stroke="#1d4ed8" strokeWidth={1.4} />
            <text x={0} y={3.5} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#1d4ed8">
              ODF
            </text>
          </g>
        );
      case 52: // Station
        return (
          <g>
            <rect x={-22} y={-10} width={44} height={20} fill="#ffffff" stroke="#dc2626" strokeWidth={1.5} strokeDasharray="3 2" />
            <text x={0} y={3.5} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#dc2626">
              SITE
            </text>
          </g>
        );
      case 53: // Gravel Soil (GS)
        return (
          <g>
            <line x1={-36} y1={3} x2={36} y2={3} stroke="#dc2626" strokeWidth={2.5} />
            <text x={0} y={-3} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#dc2626">GS</text>
          </g>
        );
      case 54: // Swamp Area (SA)
        return (
          <g>
            <line x1={-36} y1={3} x2={36} y2={3} stroke="#ea580c" strokeWidth={2.5} />
            <text x={0} y={-3} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#ea580c">SA</text>
          </g>
        );
      case 55: // Rock Area (RA)
        return (
          <g>
            <line x1={-36} y1={3} x2={36} y2={3} stroke="#16a34a" strokeWidth={2.5} />
            <text x={0} y={-3} textAnchor="middle" fontSize={8.5} fontWeight={800} fill="#16a34a">RA</text>
          </g>
        );
      default:
        return <line x1={-26} y1={0} x2={26} y2={0} stroke="#0f172a" strokeWidth={1.2} />;
    }
  };

  const renderColumn = (items: string[], startIdx: number, xOffset: number) => (
    <g transform={`translate(${xOffset}, 48)`}>
      <rect x={0} y={0} width={38} height={36} fill="#0f172a" stroke="#0f172a" strokeWidth={1.2} />
      <rect x={38} y={0} width={144} height={36} fill="#0f172a" stroke="#0f172a" strokeWidth={1.2} />
      <rect x={182} y={0} width={126} height={36} fill="#0f172a" stroke="#0f172a" strokeWidth={1.2} />
      <text x={19} y={22} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">NO.</text>
      <text x={110} y={22} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">Name</text>
      <text x={245} y={22} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">Symbol</text>

      {items.map((label, i) => {
        const y = 36 + i * 43;
        const num = startIdx + i;
        return (
          <g key={num}>
            <rect x={0} y={y} width={38} height={43} fill={i % 2 === 1 ? '#f8fafc' : '#ffffff'} stroke="#0f172a" strokeWidth={1} />
            <rect x={38} y={y} width={144} height={43} fill={i % 2 === 1 ? '#f8fafc' : '#ffffff'} stroke="#0f172a" strokeWidth={1} />
            <rect x={182} y={y} width={126} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
            <text x={19} y={y + 26} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
              {num}
            </text>
            <text x={110} y={y + 26} textAnchor="middle" fontSize={10.2} fontWeight={600} fill="#0f172a">
              {label}
            </text>
            <g transform={`translate(245, ${y + 21.5})`}>{renderSymbol(num)}</g>
          </g>
        );
      })}
    </g>
  );

  return (
    <SheetFrame defsPrefix={defsPrefix}>
      {renderColumn(col1, 1, 84)}
      {renderColumn(col2, 17, 392)}
      {renderColumn(col3, 33, 700)}

      {/* Column 4: Soil types + Callout Bubble Legends + Compass */}
      <g transform="translate(1008, 48)">
        <rect x={0} y={0} width={38} height={36} fill="#0f172a" stroke="#0f172a" strokeWidth={1.2} />
        <rect x={38} y={0} width={144} height={36} fill="#0f172a" stroke="#0f172a" strokeWidth={1.2} />
        <rect x={182} y={0} width={126} height={36} fill="#0f172a" stroke="#0f172a" strokeWidth={1.2} />
        <text x={19} y={22} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">NO.</text>
        <text x={110} y={22} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">Name</text>
        <text x={245} y={22} textAnchor="middle" fontSize={11} fontWeight={700} fill="#f8fafc">Symbol</text>

        {col4.map((label, i) => {
          const y = 36 + i * 43;
          const num = 49 + i;
          return (
            <g key={num}>
              <rect x={0} y={y} width={38} height={43} fill={i % 2 === 1 ? '#f8fafc' : '#ffffff'} stroke="#0f172a" strokeWidth={1} />
              <rect x={38} y={y} width={144} height={43} fill={i % 2 === 1 ? '#f8fafc' : '#ffffff'} stroke="#0f172a" strokeWidth={1} />
              <rect x={182} y={y} width={126} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
              <text x={19} y={y + 26} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                {num}
              </text>
              <text x={110} y={y + 26} textAnchor="middle" fontSize={10.2} fontWeight={600}>
                {label}
              </text>
              <g transform={`translate(245, ${y + 21.5})`}>{renderSymbol(num)}</g>
            </g>
          );
        })}

        {/* Rows 56-59: Standard Manhole Callout Explanation */}
        <rect x={0} y={337} width={38} height={140} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={38} y={337} width={144} height={140} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={182} y={337} width={126} height={140} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <text x={19} y={366} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">56</text>
        <text x={19} y={396} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">57</text>
        <text x={19} y={426} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">58</text>
        <text x={19} y={456} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">59</text>
        <text x={110} y={366} textAnchor="middle" fontSize={10} fontWeight={700}>ID of Manhole</text>
        <text x={110} y={396} textAnchor="middle" fontSize={10} fontWeight={700}>Interval &amp; Cum. Dist.</text>
        <text x={110} y={426} textAnchor="middle" fontSize={10} fontWeight={700}>GPS Coordinates</text>
        <text x={110} y={456} textAnchor="middle" fontSize={10} fontWeight={700}>Standard HH Bubble</text>

        <g transform="translate(245, 405)">
          {/* Pointer wedge */}
          <polygon points="-44,44 -20,24 -6,34" fill="#ffffff" stroke="#2563eb" strokeWidth={1.3} />
          <rect x={-50} y={38} width={11} height={11} fill="#0f172a" stroke="#ffffff" strokeWidth={1} />
          <circle cx={0} cy={0} r={43} fill="#ffffff" stroke="#2563eb" strokeWidth={1.8} />
          <line x1={-39} y1={-12} x2={39} y2={-12} stroke="#2563eb" strokeWidth={1} />
          <line x1={-41} y1={4} x2={41} y2={4} stroke="#2563eb" strokeWidth={1} />
          <line x1={0} y1={-12} x2={0} y2={4} stroke="#2563eb" strokeWidth={1} />
          <text x={0} y={-20} textAnchor="middle" fontSize={10} fontWeight={800} fill="#1e3a8a">
            {sampleStdNode?.printedLabel || sampleStdNode?.id || 'HH01'}
          </text>
          <text x={-18} y={-1} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
            {sampleStdNode ? `${sampleStdNode.intervalMeters}m` : 'SPAN'}
          </text>
          <text x={18} y={-1} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
            {sampleStdNode ? `${sampleStdNode.cumulativeMeters}m` : 'CH'}
          </text>
          <text x={0} y={16} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
            {sampleStdNode ? `${sampleStdNode.lat.toFixed(6)}°N` : 'LAT°N'}
          </text>
          <text x={0} y={28} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
            {sampleStdNode ? `${sampleStdNode.lon.toFixed(6)}°E` : 'LON°E'}
          </text>
        </g>

        {/* Rows 60-62: Joint Box Manhole Callout */}
        <rect x={0} y={477} width={38} height={132} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={38} y={477} width={144} height={132} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={182} y={477} width={126} height={132} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <text x={19} y={546} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">61</text>
        <text x={110} y={536} textAnchor="middle" fontSize={10} fontWeight={700}>Symbol of Joint Box</text>
        <text x={110} y={552} textAnchor="middle" fontSize={10} fontWeight={700}>Manhole (JO)</text>

        <g transform="translate(245, 545)">
          <polygon points="-44,42 -20,24 -6,34" fill="#fffbeb" stroke="#d97706" strokeWidth={1.3} />
          <rect x={-50} y={36} width={11} height={11} fill="#0f172a" stroke="#f59e0b" strokeWidth={1.4} />
          <rect x={28} y={-48} width={28} height={16} rx={4} fill="#fff7ed" stroke="#ea580c" strokeWidth={1.2} />
          <text x={42} y={-37} textAnchor="middle" fontSize={8} fontWeight={800} fill="#c2410c" fontFamily="JetBrains Mono, monospace">
            {sampleJbNode?.jointCode || 'JO1'}
          </text>
          <circle cx={0} cy={0} r={43} fill="#fffbeb" stroke="#d97706" strokeWidth={2} />
          <circle cx={0} cy={0} r={39.5} fill="none" stroke="#f59e0b" strokeWidth={0.8} strokeDasharray="3 2" />
          <line x1={-39} y1={-12} x2={39} y2={-12} stroke="#d97706" strokeWidth={1} />
          <line x1={-41} y1={4} x2={41} y2={4} stroke="#d97706" strokeWidth={1} />
          <line x1={0} y1={-12} x2={0} y2={4} stroke="#d97706" strokeWidth={1} />
          <text x={0} y={-20} textAnchor="middle" fontSize={10} fontWeight={800} fill="#92400e">
            {sampleJbNode?.printedLabel || sampleJbNode?.id || 'HH-JB'}
          </text>
          <text x={-18} y={-1} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#92400e" fontFamily="JetBrains Mono, monospace">
            {sampleJbNode ? `${sampleJbNode.intervalMeters}m` : 'SPAN'}
          </text>
          <text x={18} y={-1} textAnchor="middle" fontSize={8.2} fontWeight={700} fill="#92400e" fontFamily="JetBrains Mono, monospace">
            {sampleJbNode ? `${sampleJbNode.cumulativeMeters}m` : 'CH'}
          </text>
          <text x={0} y={16} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#92400e" fontFamily="JetBrains Mono, monospace">
            {sampleJbNode ? `${sampleJbNode.lat.toFixed(6)}°N` : 'LAT°N'}
          </text>
          <text x={0} y={28} textAnchor="middle" fontSize={7.8} fontWeight={700} fill="#92400e" fontFamily="JetBrains Mono, monospace">
            {sampleJbNode ? `${sampleJbNode.lon.toFixed(6)}°E` : 'LON°E'}
          </text>
        </g>

        {/* Rows 63-64: Compass */}
        <rect x={0} y={609} width={38} height={115} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={38} y={609} width={144} height={115} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={182} y={609} width={126} height={115} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <text x={19} y={670} textAnchor="middle" fontSize={10.5} fontWeight={700} fontFamily="JetBrains Mono, monospace">64</text>
        <text x={110} y={670} textAnchor="middle" fontSize={11} fontWeight={700}>Compass</text>
        <NorthCompassSvg x={245} y={676} rotationDeg={0} />
      </g>

      <TitleBlockSvg meta={pkg.meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};

/**
 * SHEET 3 — Route Overview & Vector Corridor Map
 * Renders a crisp cartographic Vector Corridor Overview Map by default, or full-bleed
 * Satellite KMZ Overview with engineering overlays when meta.overviewImageUrl is provided.
 */
export const HldOverviewSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const { meta, sites, nodes, landmarks, tracedRoads, routes } = pkg;
  const routePolylines = getPackageRoutePolylines(pkg);

  const allPts: Array<[number, number]> = [
    ...routePolylines.flat(),
    ...sites.map((s) => [s.lat, s.lon] as [number, number]),
    ...nodes.map((n) => [n.lat, n.lon] as [number, number]),
  ];
  const lats = allPts.length > 0 ? allPts.map((p) => p[0]) : [5.55];
  const lons = allPts.length > 0 ? allPts.map((p) => p[1]) : [6.95];
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const latSpan = Math.max(maxLat - minLat, 0.008);
  const lonSpan = Math.max(maxLon - minLon, 0.008);
  const padLat = latSpan * 0.18;
  const padLon = lonSpan * 0.18;

  const mapX = 48;
  const mapY = 44;
  const mapW = 1304;
  const mapH = 740;

  const project = (lat: number, lon: number) => {
    const nx = (lon - (minLon - padLon)) / (lonSpan + 2 * padLon);
    const ny = 1 - (lat - (minLat - padLat)) / (latSpan + 2 * padLat);
    return {
      x: Math.round(mapX + nx * mapW),
      y: Math.round(mapY + ny * mapH),
    };
  };

  const totalMeters =
    routes.reduce((s, r) => s + r.lengthMeters, 0) ||
    nodes[nodes.length - 1]?.cumulativeMeters ||
    0;
  const totalKm = (totalMeters / 1000).toFixed(2);
  const jointCount = nodes.filter((n) => n.isJointBox).length;

  // Pick up to 10 spaced confirmed landmarks with valid coords for corridor context
  const mapLandmarks = landmarks
    .filter((lm) => typeof lm.lat === 'number' && typeof lm.lon === 'number' && lm.confirmed !== false)
    .slice(0, 10);

  return (
    <SheetFrame>
      {meta.overviewImageUrl ? (
        <g>
          {/* Full-Bleed Satellite KMZ Overview Image */}
          <image
            href={meta.overviewImageUrl}
            x={mapX}
            y={mapY}
            width={mapW}
            height={mapH}
            preserveAspectRatio="xMidYMid slice"
          />
          <rect
            x={mapX}
            y={mapY}
            width={mapW}
            height={mapH}
            fill="none"
            stroke="#0f172a"
            strokeWidth={1.8}
          />

          {/* Floating Title Banner */}
          <g transform="translate(64, 62)">
            <rect width={540} height={68} rx={4} fill="rgba(255,255,255,0.94)" stroke="#0f172a" strokeWidth={1.3} />
            <text x={16} y={28} fontSize={17} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
              {meta.projectTitle} — SATELLITE KMZ OVERVIEW
            </text>
            <text x={16} y={50} fontSize={12} fontWeight={700} fill="#334155" fontFamily="JetBrains Mono, monospace">
              {meta.fibreCode} · {totalKm} km · {sites.length} Sites · {nodes.length} Chambers
            </text>
          </g>

          {/* Top-Right Satellite Legend */}
          <g transform="translate(1134, 62)">
            <rect width={200} height={110} rx={4} fill="rgba(255,255,255,0.94)" stroke="#0f172a" strokeWidth={1.3} />
            <text x={14} y={24} fontSize={12} fontWeight={800} fill="#0f172a">MAP LEGEND</text>
            <line x1={14} y1={46} x2={42} y2={46} stroke="#dc2626" strokeWidth={4} />
            <text x={52} y={50} fontSize={11} fontWeight={700} fill="#0f172a">New Fiber Route</text>
            <line x1={14} y1={70} x2={42} y2={70} stroke="#facc15" strokeWidth={4} />
            <text x={52} y={74} fontSize={11} fontWeight={700} fill="#0f172a">KMZ Alignment</text>
            <circle cx={28} cy={92} r={5} fill="#dc2626" stroke="#0f172a" strokeWidth={1} />
            <text x={52} y={96} fontSize={11} fontWeight={700} fill="#0f172a">Network Site</text>
          </g>

          <g transform="translate(1296, 720)">
            <circle cx={0} cy={0} r={34} fill="rgba(255,255,255,0.9)" stroke="#0f172a" strokeWidth={1} />
            <NorthCompassSvg x={0} y={4} rotationDeg={0} />
          </g>
        </g>
      ) : (
        <g>
          {/* Crisp Light Cartographic Vector Corridor Map (Gold Standard Page 4 Style) */}
          <rect
            x={mapX}
            y={mapY}
            width={mapW}
            height={mapH}
            fill="#f4f7f2"
            stroke="#0f172a"
            strokeWidth={1.8}
          />

          {/* Subtle Lat/Lon Graticule Grid & Coordinate Ticks */}
          {[0.15, 0.32, 0.5, 0.68, 0.85].map((t) => {
            const gx = Math.round(mapX + mapW * t);
            const gy = Math.round(mapY + mapH * t);
            const lonVal = (minLon - padLon + t * (lonSpan + 2 * padLon)).toFixed(4);
            const latVal = (maxLat + padLat - t * (latSpan + 2 * padLat)).toFixed(4);
            return (
              <g key={t}>
                <line x1={gx} y1={mapY} x2={gx} y2={mapY + mapH} stroke="#cbd5e1" strokeWidth={0.85} strokeDasharray="4 4" />
                <line x1={mapX} y1={gy} x2={mapX + mapW} y2={gy} stroke="#cbd5e1" strokeWidth={0.85} strokeDasharray="4 4" />
                <rect x={gx - 34} y={mapY + 4} width={68} height={16} rx={2} fill="#f4f7f2" fillOpacity={0.88} />
                <text x={gx} y={mapY + 15} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#64748b" fontFamily="JetBrains Mono, monospace">
                  {lonVal}°E
                </text>
                <rect x={mapX + 4} y={gy - 11} width={68} height={16} rx={2} fill="#f4f7f2" fillOpacity={0.88} />
                <text x={mapX + 8} y={gy} fontSize={9.5} fontWeight={700} fill="#64748b" fontFamily="JetBrains Mono, monospace">
                  {latVal}°N
                </text>
              </g>
            );
          })}

          {/* Secondary / Traced Corridor Roads (Double-lined white roads with subtle casing) */}
          {(tracedRoads || []).map((road) => {
            if (road.points.length < 2) return null;
            const ptsStr = road.points
              .map(([la, lo]) => {
                const p = project(la, lo);
                return `${p.x},${p.y}`;
              })
              .join(' ');
            const mid = road.points[Math.floor(road.points.length / 2)];
            const midP = project(mid[0], mid[1]);
            return (
              <g key={`ov-road-${road.id}`}>
                <polyline points={ptsStr} fill="none" stroke="#94a3b8" strokeWidth={7} strokeLinecap="round" strokeLinejoin="round" />
                <polyline points={ptsStr} fill="none" stroke="#ffffff" strokeWidth={4.5} strokeLinecap="round" strokeLinejoin="round" />
                <text
                  x={midP.x}
                  y={midP.y - 7}
                  textAnchor="middle"
                  fontSize={9.5}
                  fontWeight={700}
                  fill="#475569"
                  stroke="#f4f7f2"
                  strokeWidth={3}
                  paintOrder="stroke"
                  fontFamily="Public Sans, sans-serif"
                >
                  {road.name}
                </text>
              </g>
            );
          })}

          {/* Independent Fiber Route Backbones — Yellow Corridor Halo + Bold Crimson Fiber Line */}
          {routePolylines.map((pts, routeIdx) => {
            if (pts.length < 2) return null;
            const ptsStr = pts
              .map(([lat, lon]) => {
                const pt = project(lat, lon);
                return `${pt.x},${pt.y}`;
              })
              .join(' ');
            return (
              <g key={`hld-route-${routeIdx}`}>
                <polyline
                  points={ptsStr}
                  fill="none"
                  stroke="#fde047"
                  strokeWidth={11}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  opacity={0.78}
                />
                <polyline
                  points={ptsStr}
                  fill="none"
                  stroke="#dc2626"
                  strokeWidth={4.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {/* Confirmed Town / Landmark Labels along Corridor */}
          {mapLandmarks.map((lm, idx) => {
            const p = project(lm.lat!, lm.lon!);
            const offsetY = idx % 2 === 0 ? -14 : 18;
            return (
              <g key={`ov-lm-${lm.id}`}>
                <circle cx={p.x} cy={p.y} r={3} fill="#0f766e" stroke="#ffffff" strokeWidth={1} />
                <text
                  x={p.x + 6}
                  y={p.y + offsetY}
                  fontSize={10}
                  fontWeight={700}
                  fill="#334155"
                  stroke="#f4f7f2"
                  strokeWidth={3.5}
                  paintOrder="stroke"
                  fontFamily="Public Sans, sans-serif"
                >
                  {lm.name.slice(0, 24)}
                </text>
              </g>
            );
          })}

          {/* Manhole & Joint Box Squares along Backbone */}
          {nodes.map((node, idx) => {
            const pt = project(node.lat, node.lon);
            const showLabel = nodes.length <= 22 || idx % 3 === 0 || node.isJointBox;
            return (
              <g key={node.id}>
                <rect
                  x={pt.x - 4.5}
                  y={pt.y - 4.5}
                  width={9}
                  height={9}
                  fill={node.isJointBox ? '#f97316' : '#0f172a'}
                  stroke="#ffffff"
                  strokeWidth={1.3}
                />
                {showLabel && (
                  <text
                    x={pt.x + 8}
                    y={pt.y - 6}
                    fontSize={9}
                    fontWeight={800}
                    fill={node.isJointBox ? '#c2410c' : '#1e293b'}
                    stroke="#f4f7f2"
                    strokeWidth={3}
                    paintOrder="stroke"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {node.isJointBox && node.jointCode ? `${node.id} (${node.jointCode})` : node.id}
                  </text>
                )}
              </g>
            );
          })}

          {/* Red Cell Tower Site Pins with START / MID / END Callout Cards */}
          {sites.map((site, idx) => {
            const pt = project(site.lat, site.lon);
            const roleTag =
              site.role === 'A-END'
                ? 'START'
                : site.role === 'B-END'
                  ? 'END'
                  : site.role === 'INTERMEDIATE'
                    ? 'MID'
                    : idx === 0
                      ? 'START'
                      : idx === sites.length - 1
                        ? 'END'
                        : 'MID';
            const placeLeft = pt.x > mapX + mapW - 190;
            const cardX = placeLeft ? -144 : 18;
            return (
              <g key={site.siteId} transform={`translate(${pt.x}, ${pt.y})`}>
                <RedTowerGlyph x={0} y={-4} scale={0.9} />
                <g transform={`translate(${cardX}, -22)`}>
                  <rect
                    x={0}
                    y={0}
                    width={126}
                    height={36}
                    rx={4}
                    fill="#ffffff"
                    stroke="#dc2626"
                    strokeWidth={1.5}
                  />
                  <rect
                    x={0}
                    y={0}
                    width={42}
                    height={16}
                    rx={2}
                    fill="#dc2626"
                  />
                  <text
                    x={21}
                    y={11.5}
                    textAnchor="middle"
                    fontSize={8.5}
                    fontWeight={800}
                    fill="#ffffff"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {roleTag}
                  </text>
                  <text
                    x={48}
                    y={12.5}
                    fontSize={11}
                    fontWeight={800}
                    fill="#0f172a"
                    fontFamily="Plus Jakarta Sans, sans-serif"
                  >
                    {site.siteId}
                  </text>
                  <text
                    x={6}
                    y={29}
                    fontSize={8.2}
                    fontWeight={600}
                    fill="#475569"
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {site.lat.toFixed(4)}°N, {site.lon.toFixed(4)}°E
                  </text>
                </g>
              </g>
            );
          })}

          {/* Top-Right Vector Corridor Legend Box */}
          <g transform="translate(1134, 62)">
            <rect width={200} height={154} rx={4} fill="rgba(255,255,255,0.96)" stroke="#0f172a" strokeWidth={1.4} />
            <rect width={200} height={26} rx={3} fill="#0f172a" />
            <text x={14} y={17} fontSize={11} fontWeight={800} fill="#f8fafc" letterSpacing="0.05em">
              CORRIDOR LEGEND
            </text>
            <g transform="translate(26, 48)"><RedTowerGlyph scale={0.42} /></g>
            <text x={48} y={50} fontSize={11.5} fontWeight={700} fill="#0f172a">Cell Tower / Site</text>
            <rect x={21} y={66} width={10} height={10} fill="#0f172a" stroke="#ffffff" strokeWidth={1} />
            <text x={48} y={75} fontSize={11.5} fontWeight={700} fill="#0f172a">Manhole / Handhole</text>
            <rect x={21} y={88} width={10} height={10} fill="#f97316" stroke="#0f172a" strokeWidth={1} />
            <text x={48} y={97} fontSize={11.5} fontWeight={700} fill="#0f172a">Joint Closure (JO)</text>
            <line x1={14} y1={118} x2={38} y2={118} stroke="#fde047" strokeWidth={8} strokeLinecap="round" />
            <line x1={14} y1={118} x2={38} y2={118} stroke="#dc2626" strokeWidth={3.5} strokeLinecap="round" />
            <text x={48} y={122} fontSize={11.5} fontWeight={700} fill="#0f172a">Fiber Backbone</text>
            <line x1={14} y1={140} x2={38} y2={140} stroke="#94a3b8" strokeWidth={5} />
            <line x1={14} y1={140} x2={38} y2={140} stroke="#ffffff" strokeWidth={3} />
            <text x={48} y={144} fontSize={11.5} fontWeight={700} fill="#0f172a">Corridor Road</text>
          </g>

          {/* Bottom-Left Vector Corridor Summary Banner */}
          <g transform="translate(64, 678)">
            <rect width={640} height={88} rx={4} fill="rgba(255,255,255,0.96)" stroke="#0f172a" strokeWidth={1.4} />
            <rect width={8} height={88} fill="#dc2626" />
            <text x={24} y={32} fontSize={18} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
              {meta.projectTitle} — VECTOR CORRIDOR OVERVIEW
            </text>
            <text x={24} y={54} fontSize={12.5} fontWeight={700} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
              {meta.fibreCode} · {meta.region || 'Region not specified'} · {routes.length} Route Leg{routes.length === 1 ? '' : 's'}
            </text>
            <text x={24} y={74} fontSize={11.5} fontWeight={600} fill="#475569" fontFamily="JetBrains Mono, monospace">
              Measured Route: {totalKm} km ({totalMeters.toLocaleString()}m) · {nodes.length} Chambers · {jointCount} Joint Boxes
              {meta.cableSpec ? ` · ${meta.cableSpec}` : ''}
            </text>
          </g>

          {/* Scale Bar & North Compass */}
          <g transform="translate(1042, 728)">
            <rect x={-16} y={-24} width={296} height={66} rx={4} fill="rgba(255,255,255,0.92)" stroke="#cbd5e1" strokeWidth={1} />
            {/* Alternating Graphic Scale Bar */}
            <rect x={0} y={8} width={45} height={7} fill="#0f172a" stroke="#0f172a" strokeWidth={1} />
            <rect x={45} y={8} width={45} height={7} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
            <rect x={90} y={8} width={45} height={7} fill="#0f172a" stroke="#0f172a" strokeWidth={1} />
            <rect x={135} y={8} width={45} height={7} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
            <text x={0} y={2} fontSize={9.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">0</text>
            <text x={90} y={2} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
              {(Number(totalKm) / 8).toFixed(2)} km
            </text>
            <text x={180} y={2} textAnchor="end" fontSize={9.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
              {(Number(totalKm) / 4).toFixed(2)} km
            </text>
            <text x={90} y={30} textAnchor="middle" fontSize={8.5} fontWeight={700} fill="#64748b" fontFamily="JetBrains Mono, monospace">
              APPROX. CORRIDOR SCALE
            </text>
            <NorthCompassSvg x={236} y={14} rotationDeg={0} />
          </g>
        </g>
      )}

      <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};

/**
 * SHEET 4 — Fibre Optics Cable Distribution Drawing
 * Supports both INLINE and STACKED_WITH_LENGTHS layouts without ever inventing unapproved cable multipliers.
 */
export const CableDistributionSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const { meta, sites, routes, nodes } = pkg;
  const isStacked = meta.distributionStyle === 'STACKED_WITH_LENGTHS';
  const allJointNodes = nodes.filter((n) => n.isJointBox);

  // Partition real joint boxes across legs accurately by cumulative distance / routeGeometryId
  const getLegJoints = (legIdx: number) => {
    const leg = routes[legIdx];
    if (!leg || allJointNodes.length === 0) return [];
    if (leg.routeGeometryId) {
      const byGeom = allJointNodes.filter((n) => n.routeGeometryId === leg.routeGeometryId);
      if (byGeom.length > 0) return byGeom;
    }
    let startM = 0;
    for (let i = 0; i < legIdx; i++) startM += routes[i].lengthMeters;
    const endM = startM + leg.lengthMeters;
    return allJointNodes.filter((n) => n.cumulativeMeters > startM && n.cumulativeMeters <= endM + 20);
  };

  if (isStacked && routes.length >= 1) {
    const legRows = routes.slice(0, 3);
    const startY = legRows.length === 1 ? 410 : legRows.length === 2 ? 318 : 272;
    const rowStep = legRows.length === 2 ? 230 : 172;
    const r = legRows.length === 3 ? 68 : 80;

    return (
      <SheetFrame>
        <text
          x={700}
          y={104}
          textAnchor="middle"
          fontSize={24}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          Fibre Optics Cable Distribution Drawing
        </text>
        <text
          x={700}
          y={148}
          textAnchor="middle"
          fontSize={28}
          fontWeight={800}
          fill="#1e3a8a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          {meta.fibreCode}
        </text>

        {legRows.map((leg, idx) => {
          const cy = startY + idx * rowStep;
          const xA = 264;
          const xB = 1136;
          const hasCalculatedCable =
            typeof leg.cableLengthMeters === 'number' && leg.cableLengthMeters > 0;
          const legJoints = getLegJoints(idx);
          const visibleJoints = legJoints.slice(0, 6);
          const legCableSpec = leg.cableType || meta.cableSpec;

          return (
            <g key={leg.id}>
              {/* Trunk Line */}
              <line x1={xA + r} y1={cy} x2={xB - r} y2={cy} stroke="#0f172a" strokeWidth={2.6} />

              {/* Route Length Above Line */}
              <text
                x={700}
                y={cy - 28}
                textAnchor="middle"
                fontSize={14.5}
                fontWeight={800}
                fill="#0f172a"
                fontFamily="JetBrains Mono, monospace"
              >
                Route: {leg.lengthMeters.toLocaleString()}m
                {hasCalculatedCable
                  ? `  /  Optical Cable: ${leg.cableLengthMeters!.toLocaleString()}m`
                  : ''}
              </text>

              {/* Spec & Joint Summary Below Line */}
              <text
                x={700}
                y={cy + 34}
                textAnchor="middle"
                fontSize={13.5}
                fontWeight={700}
                fill="#334155"
                fontFamily="JetBrains Mono, monospace"
              >
                {legCableSpec ? `${legCableSpec} · ` : ''}
                {leg.routeName}
                {legJoints.length > 0
                  ? ` · ${legJoints.length} Joint Closure${legJoints.length === 1 ? '' : 's'} (${legJoints[0].jointCode || 'JO1'}${legJoints.length > 1 ? `–${legJoints[legJoints.length - 1].jointCode || `JO${legJoints.length}`}` : ''})`
                  : ''}
              </text>

              {/* Actual Joint Closures Along Trunk */}
              {visibleJoints.map((jn, jIdx) => {
                const t = (jIdx + 1) / (visibleJoints.length + 1);
                const jx = xA + r + (xB - xA - 2 * r) * t;
                return (
                  <g key={`jo-${jn.id}`} transform={`translate(${jx}, ${cy})`}>
                    <circle cx={0} cy={0} r={10} fill="#fff7ed" stroke="#ea580c" strokeWidth={2} />
                    <circle cx={0} cy={0} r={3.2} fill="#ea580c" />
                    <text
                      x={0}
                      y={-15}
                      textAnchor="middle"
                      fontSize={9.5}
                      fontWeight={800}
                      fill="#c2410c"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {jn.jointCode || `JO${jIdx + 1}`}
                    </text>
                    {jn.jointSerial && (
                      <text
                        x={0}
                        y={20}
                        textAnchor="middle"
                        fontSize={8.5}
                        fontWeight={700}
                        fill="#64748b"
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {jn.jointSerial}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Left Site Circle */}
              <g transform={`translate(${xA}, ${cy})`}>
                <circle cx={0} cy={0} r={r} fill="#ffffff" stroke="#0f172a" strokeWidth={2} />
                <line x1={-r} y1={0} x2={r} y2={0} stroke="#0f172a" strokeWidth={1.5} />
                <text x={0} y={-24} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#64748b">
                  A-END SITE
                </text>
                <text x={0} y={-5} textAnchor="middle" fontSize={18} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
                  {leg.aEndSiteId}
                </text>
                <text x={0} y={29} textAnchor="middle" fontSize={14.5} fontWeight={800} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
                  PORT {String.fromCharCode(65 + idx)}
                </text>
              </g>

              {/* Right Site Circle */}
              <g transform={`translate(${xB}, ${cy})`}>
                <circle cx={0} cy={0} r={r} fill="#ffffff" stroke="#0f172a" strokeWidth={2} />
                <line x1={-r} y1={0} x2={r} y2={0} stroke="#0f172a" strokeWidth={1.5} />
                <text x={0} y={-24} textAnchor="middle" fontSize={9.5} fontWeight={700} fill="#64748b">
                  B-END SITE
                </text>
                <text x={0} y={-5} textAnchor="middle" fontSize={18} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
                  {leg.bEndSiteId}
                </text>
                <text x={0} y={29} textAnchor="middle" fontSize={14.5} fontWeight={800} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
                  PORT {String.fromCharCode(66 + idx)}
                </text>
              </g>
            </g>
          );
        })}

        {/* Bottom-Left Schematic Legend Box */}
        <g transform="translate(56, 804)">
          <rect x={0} y={0} width={560} height={156} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
          <rect x={0} y={0} width={560} height={30} fill="#0f172a" />
          <text x={16} y={19.5} fontSize={11.5} fontWeight={800} fill="#f8fafc" letterSpacing="0.05em">
            CABLE DISTRIBUTION LEGEND
          </text>

          {/* Mini site node circle key */}
          <g transform="translate(32, 58)">
            <circle cx={0} cy={0} r={14} fill="#ffffff" stroke="#0f172a" strokeWidth={1.4} />
            <line x1={-14} y1={0} x2={14} y2={0} stroke="#0f172a" strokeWidth={1} />
          </g>
          <text x={58} y={62} fontSize={11} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            Network Node / ODF Termination Site &amp; Port
          </text>

          <g transform="translate(32, 92)">
            <circle cx={0} cy={0} r={9} fill="#fff7ed" stroke="#ea580c" strokeWidth={1.8} />
            <circle cx={0} cy={0} r={3} fill="#ea580c" />
          </g>
          <text x={58} y={96} fontSize={11} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            JO# — Optical Splice Joint Closure ({allJointNodes.length} total in package)
          </text>

          <line x1={18} y1={122} x2={46} y2={122} stroke="#0f172a" strokeWidth={2.6} />
          <text x={58} y={126} fontSize={11} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            Fiber Cable Trunk ({meta.cableSpec || 'Cable spec pending'})
          </text>
          <text x={18} y={147} fontSize={10} fontWeight={600} fill="#475569" fontFamily="JetBrains Mono, monospace">
            Duct Spec: {meta.hdpeSpec || 'Not specified'} · Stage: {meta.stage}
          </text>
        </g>

        <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
      </SheetFrame>
    );
  }

  // INLINE style
  const displaySites = sites.slice(0, 6);
  const count = Math.max(displaySites.length, 2);
  const r = count >= 5 ? 74 : count === 4 ? 88 : 108;
  const startX = count >= 5 ? 150 : 210;
  const endX = count >= 5 ? 1250 : 1190;
  const stepX = count > 1 ? (endX - startX) / (count - 1) : 0;
  const cy = 420;

  return (
    <SheetFrame>
      <text
        x={700}
        y={132}
        textAnchor="middle"
        fontSize={26}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        Fibre Optics Cable Distribution Drawing
      </text>
      <text
        x={700}
        y={188}
        textAnchor="middle"
        fontSize={32}
        fontWeight={800}
        fill="#1e3a8a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {meta.fibreCode}
      </text>

      {displaySites.map((site, idx) => {
        if (idx === displaySites.length - 1) return null;
        const x1 = startX + idx * stepX + r;
        const x2 = startX + (idx + 1) * stepX - r;
        const midX = (x1 + x2) / 2;
        const leg = pkg.routes[idx];
        const legSpec = leg?.cableType || meta.cableSpec;
        const hasCalculatedCable =
          typeof leg?.cableLengthMeters === 'number' && leg.cableLengthMeters > 0;
        const legJoints = getLegJoints(idx);
        const visibleJoints = legJoints.slice(0, 4);

        return (
          <g key={`link-${site.siteId}`}>
            <line x1={x1} y1={cy} x2={x2} y2={cy} stroke="#0f172a" strokeWidth={2.6} />
            {leg && (
              <text
                x={midX}
                y={cy - 26}
                textAnchor="middle"
                fontSize={13.5}
                fontWeight={800}
                fill="#0f172a"
                fontFamily="JetBrains Mono, monospace"
              >
                Route: {leg.lengthMeters.toLocaleString()}m
                {hasCalculatedCable ? ` / Cable: ${leg.cableLengthMeters!.toLocaleString()}m` : ''}
              </text>
            )}
            {visibleJoints.map((jn, jIdx) => {
              const t = (jIdx + 1) / (visibleJoints.length + 1);
              const jx = x1 + (x2 - x1) * t;
              return (
                <g key={`in-jo-${jn.id}`} transform={`translate(${jx}, ${cy})`}>
                  <circle cx={0} cy={0} r={8.5} fill="#fff7ed" stroke="#ea580c" strokeWidth={1.8} />
                  <circle cx={0} cy={0} r={2.8} fill="#ea580c" />
                  <text x={0} y={-13} textAnchor="middle" fontSize={9} fontWeight={800} fill="#c2410c" fontFamily="JetBrains Mono, monospace">
                    {jn.jointCode || `JO${jIdx + 1}`}
                  </text>
                </g>
              );
            })}
            <text
              x={midX}
              y={cy + 34}
              textAnchor="middle"
              fontSize={15}
              fontWeight={800}
              fill="#1e3a8a"
              fontFamily="JetBrains Mono, monospace"
            >
              {legSpec || 'Cable spec pending'}
            </text>
          </g>
        );
      })}

      {displaySites.map((site, idx) => {
        const cx = startX + idx * stepX;
        const label = site.displayCode || site.siteId;
        const isLeft = idx === 0;
        const divOffset = Math.round(r * 0.38);
        const dividerX = isLeft ? cx - divOffset : cx + divOffset;
        const chordHalf = Math.sqrt(Math.max(0, r * r - divOffset * divOffset));
        const labelColX = isLeft ? cx - Math.round(r * 0.68) : cx + Math.round(r * 0.68);
        const valColX = isLeft ? cx + Math.round(r * 0.2) : cx - Math.round(r * 0.2);

        return (
          <g key={site.siteId}>
            <circle cx={cx} cy={cy} r={r} fill="#ffffff" stroke="#0f172a" strokeWidth={2} />
            <line x1={cx - r} y1={cy} x2={cx + r} y2={cy} stroke="#0f172a" strokeWidth={1.5} />
            <line
              x1={dividerX}
              y1={cy - chordHalf}
              x2={dividerX}
              y2={cy + chordHalf}
              stroke="#0f172a"
              strokeWidth={1.5}
            />

            <text x={labelColX} y={cy - 28} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#475569">
              SITE
            </text>
            <text x={labelColX} y={cy - 14} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#475569">
              NAME
            </text>
            <text x={labelColX} y={cy + 30} textAnchor="middle" fontSize={10.5} fontWeight={700} fill="#475569">
              PORT
            </text>

            <text
              x={valColX}
              y={cy - 18}
              textAnchor="middle"
              fontSize={count >= 5 ? 16 : 22}
              fontWeight={800}
              fill="#0f172a"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {label}
            </text>
            <text
              x={valColX}
              y={cy + 38}
              textAnchor="middle"
              fontSize={count >= 5 ? 18 : 24}
              fontWeight={800}
              fill="#1e3a8a"
              fontFamily="JetBrains Mono, monospace"
            >
              {site.port}
            </text>
            {site.role && (
              <text
                x={cx}
                y={cy + r + 24}
                textAnchor="middle"
                fontSize={10.5}
                fontWeight={700}
                fill="#475569"
                fontFamily="JetBrains Mono, monospace"
              >
                {site.role} SITE
              </text>
            )}
          </g>
        );
      })}

      {/* Bottom-Left Schematic Legend Box */}
      <g transform="translate(56, 804)">
        <rect x={0} y={0} width={560} height={156} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
        <rect x={0} y={0} width={560} height={30} fill="#0f172a" />
        <text x={16} y={19.5} fontSize={11.5} fontWeight={800} fill="#f8fafc" letterSpacing="0.05em">
          CABLE DISTRIBUTION LEGEND
        </text>
        <g transform="translate(32, 58)">
          <circle cx={0} cy={0} r={14} fill="#ffffff" stroke="#0f172a" strokeWidth={1.4} />
          <line x1={-14} y1={0} x2={14} y2={0} stroke="#0f172a" strokeWidth={1} />
        </g>
        <text x={58} y={62} fontSize={11} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
          Site ODF Termination &amp; Assigned Port
        </text>
        <g transform="translate(32, 92)">
          <circle cx={0} cy={0} r={9} fill="#fff7ed" stroke="#ea580c" strokeWidth={1.8} />
          <circle cx={0} cy={0} r={3} fill="#ea580c" />
        </g>
        <text x={58} y={96} fontSize={11} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
          JO# — Optical Splice Joint Closure ({allJointNodes.length} total)
        </text>
        <line x1={18} y1={122} x2={46} y2={122} stroke="#0f172a" strokeWidth={2.6} />
        <text x={58} y={126} fontSize={11} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
          Fiber Trunk ({meta.cableSpec || 'Cable spec pending'}) · {meta.hdpeSpec || 'Duct spec pending'}
        </text>
      </g>

      <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};

/**
 * FINAL SHEET (N/N) — Serpentine Straight-Line Diagram (SLD)
 * Displays architectural black lattice towers, solid MH squares, orange-framed Joint Boxes with JO badges,
 * exact span meters along edges, and a dynamic Route & Cable Engineering Summary box.
 */
export const StraightLineDiagramSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const { meta, nodes, sites, routes } = pkg;

  type SldItem =
    | { kind: 'site'; label: string; chainage?: number; spanFromPrev?: number }
    | { kind: 'mh'; label: string; isJoint: boolean; jointCode?: string; spanFromPrev: number };

  const items: SldItem[] = [];
  if (sites[0]) {
    items.push({ kind: 'site', label: sites[0].siteId, chainage: 0 });
  }
  const midSites = sites.slice(1, -1);
  const endSite = sites.length > 1 ? sites[sites.length - 1] : null;

  nodes.forEach((n) => {
    const rawId = n.printedLabel || n.id;
    const label = rawId.startsWith('HH') ? rawId.replace('HH', 'MH ') : rawId;
    items.push({
      kind: 'mh',
      label,
      isJoint: n.isJointBox,
      jointCode: n.jointCode,
      spanFromPrev: n.intervalMeters,
    });
    const matchingMid = midSites.find((s) => s.nearNodeId === n.id);
    if (matchingMid) {
      items.push({
        kind: 'site',
        label: matchingMid.siteId,
        chainage: n.cumulativeMeters,
        spanFromPrev: 0,
      });
    }
  });

  const totalMeters =
    nodes[nodes.length - 1]?.cumulativeMeters ||
    routes.reduce((s, r) => s + r.lengthMeters, 0);

  if (endSite) {
    items.push({
      kind: 'site',
      label: endSite.siteId,
      chainage: totalMeters,
      spanFromPrev: nodes.length === 0 ? totalMeters : 0,
    });
  }

  // Adaptive serpentine grid that NEVER collides with the bottom Title Block (y = 804)
  const targetRows = items.length <= 12 ? 2 : items.length <= 28 ? 3 : items.length <= 44 ? 4 : 5;
  const perRow = Math.max(4, Math.min(13, Math.ceil(items.length / targetRows)));
  const rows: SldItem[][] = [];
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(items.slice(i, i + perRow));
  }

  const leftMargin = 122;
  const rightMargin = 1278;
  const colStep = perRow > 1 ? (rightMargin - leftMargin) / (perRow - 1) : 0;
  const rowStartY = 162;
  const maxBottomY = 720;
  const rowGap =
    rows.length > 1
      ? Math.min(155, Math.max(96, Math.floor((maxBottomY - rowStartY) / (rows.length - 1))))
      : 0;

  const coords: Array<{ x: number; y: number; item: SldItem }> = [];
  rows.forEach((row, rIdx) => {
    const reversed = rIdx % 2 === 1;
    row.forEach((item, cIdx) => {
      const visualCol = reversed ? perRow - 1 - cIdx : cIdx;
      coords.push({
        x: Math.round(leftMargin + visualCol * colStep),
        y: Math.round(rowStartY + rIdx * rowGap),
        item,
      });
    });
  });

  const jointCount = nodes.filter((n) => n.isJointBox).length;
  const allRoutesHaveCable =
    routes.length > 0 && routes.every((r) => typeof r.cableLengthMeters === 'number' && r.cableLengthMeters > 0);
  const totalCableMeters = allRoutesHaveCable
    ? routes.reduce((s, r) => s + (r.cableLengthMeters || 0), 0)
    : undefined;

  return (
    <SheetFrame>
      <text
        x={700}
        y={68}
        textAnchor="middle"
        fontSize={21}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        STRAIGHT-LINE DIAGRAM (SLD) — {meta.fibreCode}
      </text>
      <text
        x={700}
        y={92}
        textAnchor="middle"
        fontSize={12}
        fontWeight={700}
        fill="#475569"
        fontFamily="JetBrains Mono, monospace"
      >
        Total Route: {totalMeters.toLocaleString()}m ({(totalMeters / 1000).toFixed(2)} km) · {nodes.length} Chambers ·{' '}
        {jointCount} Joint Boxes (JO){meta.cableSpec ? ` · ${meta.cableSpec}` : ''}
      </text>

      {nodes.length === 0 && (
        <g transform="translate(380, 340)">
          <rect width={640} height={54} rx={4} fill="#fffbeb" stroke="#d97706" strokeWidth={1.3} />
          <text x={320} y={24} textAnchor="middle" fontSize={12} fontWeight={800} fill="#92400e" fontFamily="Plus Jakarta Sans, sans-serif">
            End-to-End Site Skeleton (Chamber Sequence Pending Field / LLD Placement)
          </text>
          <text x={320} y={42} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#78350f" fontFamily="JetBrains Mono, monospace">
            Add or import reviewed chamber records to populate manhole spans and splice closures.
          </text>
        </g>
      )}

      {/* Orthogonal Serpentine Connector Path WITH Exact Span Meters */}
      {coords.map((pt, i) => {
        if (i === coords.length - 1) return null;
        const next = coords[i + 1];
        const span = next.item.spanFromPrev;
        const isVertical = Math.abs(next.x - pt.x) < 2;
        const midX = Math.round((pt.x + next.x) / 2);
        const midY = Math.round((pt.y + next.y) / 2);

        return (
          <g key={`edge-${i}`}>
            <line
              x1={pt.x}
              y1={pt.y}
              x2={next.x}
              y2={next.y}
              stroke="#0f172a"
              strokeWidth={2.2}
            />
            {span && span > 0 && (
              <g transform={`translate(${isVertical ? midX + 26 : midX}, ${isVertical ? midY + 4 : midY - 11})`}>
                <rect x={-22} y={-9} width={44} height={15} rx={3} fill="#ffffff" stroke="#e2e8f0" strokeWidth={0.8} />
                <text
                  x={0}
                  y={1.5}
                  textAnchor="middle"
                  fontSize={9.5}
                  fontWeight={800}
                  fill="#1e3a8a"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {span}m
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* Render Architectural Black Towers & Solid MH / Highlighted JB Squares */}
      {coords.map(({ x, y, item }, idx) => {
        if (item.kind === 'site') {
          return (
            <g key={`sld-site-${idx}`} transform={`translate(${x}, ${y})`}>
              <BlackTowerGlyph x={0} y={-2} scale={0.95} />
              <rect x={-34} y={20} width={68} height={18} rx={3} fill="#fef2f2" stroke="#dc2626" strokeWidth={1.1} />
              <text
                x={0}
                y={32.5}
                textAnchor="middle"
                fontSize={10.5}
                fontWeight={800}
                fill="#dc2626"
                fontFamily="JetBrains Mono, monospace"
              >
                {item.label}
              </text>
              {typeof item.chainage === 'number' && (
                <text
                  x={0}
                  y={49}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={700}
                  fill="#475569"
                  fontFamily="JetBrains Mono, monospace"
                >
                  K0+{item.chainage.toLocaleString()}m
                </text>
              )}
            </g>
          );
        }

        return (
          <g key={`sld-mh-${idx}`} transform={`translate(${x}, ${y})`}>
            {/* Solid Black MH Square OR Highlighted Orange-Framed JB Square */}
            <rect
              x={-13}
              y={-13}
              width={26}
              height={26}
              rx={2}
              fill={item.isJoint ? '#fff7ed' : '#0f172a'}
              stroke={item.isJoint ? '#ea580c' : '#0f172a'}
              strokeWidth={item.isJoint ? 2.4 : 1.6}
            />
            {item.isJoint && (
              <text
                x={0}
                y={4}
                textAnchor="middle"
                fontSize={10.5}
                fontWeight={800}
                fill="#c2410c"
                fontFamily="JetBrains Mono, monospace"
              >
                JB
              </text>
            )}
            <text
              x={0}
              y={27}
              textAnchor="middle"
              fontSize={9.5}
              fontWeight={700}
              fill="#0f172a"
              fontFamily="JetBrains Mono, monospace"
            >
              {item.label}
            </text>
            {item.jointCode && (
              <g transform="translate(0, -28)">
                <rect x={-20} y={-9} width={40} height={17} rx={5} fill="#fff7ed" stroke="#ea580c" strokeWidth={1.4} />
                <text
                  x={0}
                  y={2.5}
                  textAnchor="middle"
                  fontSize={9}
                  fontWeight={800}
                  fill="#c2410c"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {item.jointCode}
                </text>
              </g>
            )}
          </g>
        );
      })}

      {/* Bottom-Left ROUTE & CABLE ENGINEERING SUMMARY + Key */}
      <g transform="translate(48, 796)">
        <rect x={0} y={0} width={578} height={164} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
        <rect x={0} y={0} width={578} height={28} fill="#0f172a" />
        <text x={14} y={18} fontSize={11} fontWeight={800} fill="#f8fafc" letterSpacing="0.05em">
          ROUTE &amp; CABLE ENGINEERING SUMMARY
        </text>

        {/* Legend Row */}
        <g transform="translate(14, 42)">
          <rect x={0} y={-7} width={14} height={14} fill="#0f172a" />
          <text x={20} y={3.5} fontSize={10} fontWeight={700} fill="#0f172a">Standard MH/HH</text>

          <rect x={128} y={-7} width={14} height={14} fill="#fff7ed" stroke="#ea580c" strokeWidth={1.8} />
          <text x={148} y={3.5} fontSize={10} fontWeight={700} fill="#c2410c">Joint Box (JO)</text>

          <text x={252} y={3.5} fontSize={10} fontWeight={700} fill="#1e3a8a" fontFamily="JetBrains Mono, monospace">
            Blue figures = Inter-chamber span (m)
          </text>
        </g>

        <line x1={0} y1={58} x2={578} y2={58} stroke="#cbd5e1" strokeWidth={1} />

        {/* Dynamic Per-Leg Breakdown (up to 3 legs + Total) */}
        {routes.slice(0, 3).map((leg, idx) => {
          const ly = 76 + idx * 20;
          return (
            <g key={`sld-sum-${leg.id}`}>
              <text x={14} y={ly} fontSize={10} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
                {leg.routeId}: {leg.aEndSiteId} → {leg.bEndSiteId}
              </text>
              <text x={290} y={ly} fontSize={10} fontWeight={600} fill="#334155" fontFamily="JetBrains Mono, monospace">
                Route: {leg.lengthMeters.toLocaleString()}m
              </text>
              <text x={422} y={ly} fontSize={10} fontWeight={600} fill="#475569" fontFamily="JetBrains Mono, monospace">
                {leg.cableLengthMeters
                  ? `Cable: ${leg.cableLengthMeters.toLocaleString()}m`
                  : leg.cableType || 'Cable TBC'}
              </text>
            </g>
          );
        })}

        <line x1={0} y1={136} x2={578} y2={136} stroke="#0f172a" strokeWidth={1.1} />
        <text x={14} y={154} fontSize={10.5} fontWeight={800} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
          TOTAL: {totalMeters.toLocaleString()}m Route · {nodes.length} Chambers · {jointCount} JOs
          {totalCableMeters ? ` · ${totalCableMeters.toLocaleString()}m Optical Cable` : ''}
        </text>
      </g>

      <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};
