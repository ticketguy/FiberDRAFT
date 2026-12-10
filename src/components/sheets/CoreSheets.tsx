import React from 'react';
import { EngineeringPackage } from '../../types/engineering';
import { getPackageRoutePolylines } from '../../lib/utmGeometry';
import { TitleBlockSvg } from './TitleBlockSvg';

interface BaseSheetProps {
  pkg: EngineeringPackage;
  sheetNumber: number;
  totalSheets: number;
}

const SheetFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <svg
    viewBox="0 0 1400 990"
    className="w-full h-full bg-white block select-none"
    xmlns="http://www.w3.org/2000/svg"
  >
    {/* Double Engineering Drawing Border */}
    <rect x={22} y={22} width={1356} height={946} fill="#ffffff" stroke="#0f172a" strokeWidth={2.4} />
    <rect x={29} y={29} width={1342} height={932} fill="none" stroke="#0f172a" strokeWidth={1} />
    {children}
  </svg>
);

/**
 * SHEET 1 — Cover Sheet & Route Summary Table
 */
export const CoverSheetSvg: React.FC<BaseSheetProps> = ({ pkg }) => {
  const { meta, routes } = pkg;
  const stageLabel =
    meta.stage === 'AS-BUILT'
      ? 'AS-BUILT DESIGN'
      : meta.stage === 'LLD'
        ? 'LLD DESIGN'
        : 'HLD DESIGN';
  const displayRegion = meta.headerRegionOverride || meta.region;
  const lengthHeader = routes[0]?.rawCoverOverrides?.lengthHeaderTypo || 'Route Length(m)';

  return (
    <svg
      viewBox="0 0 1400 990"
      className="w-full h-full bg-white block select-none"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect x={95} y={56} width={1210} height={878} fill="#ffffff" stroke="#64748b" strokeWidth={1.6} />

      {/* Top Logos (MTN + Bayobab OR Bayobab + ICHIEM) */}
      {meta.titleBlockStyle === 'BAYOBAB_ICHIEM' ? (
        <g transform="translate(474, 126)">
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
        <g transform="translate(558, 128)">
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
      <g transform="translate(160, 245)">
        {/* Title Banner */}
        <rect x={0} y={0} width={1080} height={96} fill="#ffffff" stroke="#0f172a" strokeWidth={1.6} />
        <text
          x={540}
          y={42}
          textAnchor="middle"
          fontSize={29}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          {meta.projectTitle} {stageLabel}
        </text>
        <text
          x={540}
          y={78}
          textAnchor="middle"
          fontSize={25}
          fontWeight={800}
          fill={meta.headerRegionOverride ? '#b91c1c' : '#0f172a'}
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          ({displayRegion})
        </text>

        {/* Fibre Name / Code Row */}
        <rect x={0} y={96} width={260} height={90} fill="#ffffff" stroke="#0f172a" strokeWidth={1.6} />
        <rect x={260} y={96} width={820} height={90} fill="#ffffff" stroke="#0f172a" strokeWidth={1.6} />
        <text
          x={130}
          y={136}
          textAnchor="middle"
          fontSize={24}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          Fibre Name/
        </text>
        <text
          x={130}
          y={168}
          textAnchor="middle"
          fontSize={24}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          Code:
        </text>
        <text
          x={670}
          y={156}
          textAnchor="middle"
          fontSize={42}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
          letterSpacing="0.02em"
        >
          {meta.fibreCode}
        </text>

        {/* Route Table Header */}
        <g transform="translate(0, 186)">
          {(() => {
            const cols = [
              { label: '', w: 86 },
              { label: 'Route ID', w: 112 },
              { label: 'Route Name', w: 116 },
              { label: 'A–End Site ID', w: 102 },
              { label: 'A–End Latitude', w: 116 },
              { label: 'A–End Longitude', w: 116 },
              { label: 'B–End Site ID', w: 102 },
              { label: 'B–End Latitude', w: 112 },
              { label: 'B–End Longitude', w: 112 },
              { label: lengthHeader, w: 106 },
            ];
            let cx = 0;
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
                        fill="#f8fafc"
                        stroke="#0f172a"
                        strokeWidth={1.3}
                      />
                      <text
                        x={x + col.w / 2}
                        y={23}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={700}
                        fill="#0f172a"
                      >
                        {col.label}
                      </text>
                    </g>
                  );
                })}

                {/* Route Data Rows */}
                {routes.slice(0, 6).map((route, rIdx) => {
                  const y = 38 + rIdx * 42;
                  const aLat =
                    route.rawCoverOverrides?.aEndLatDisplay || `${route.aEndLat.toFixed(6)}° N`;
                  const aLon =
                    route.rawCoverOverrides?.aEndLonDisplay || `${route.aEndLon.toFixed(6)}° E`;
                  const bLat =
                    route.rawCoverOverrides?.bEndLatDisplay || `${route.bEndLat.toFixed(6)}° N`;
                  const bLon =
                    route.rawCoverOverrides?.bEndLonDisplay || `${route.bEndLon.toFixed(6)}° E`;

                  const values = [
                    'ROUTE',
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
                        const isMono = cIdx >= 3;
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
                              height={42}
                              fill={hasCoordWarning ? '#fef2f2' : '#ffffff'}
                              stroke="#0f172a"
                              strokeWidth={1.3}
                            />
                            <text
                              x={x + col.w / 2}
                              y={y + 25}
                              textAnchor="middle"
                              fontSize={isMono ? 11 : 11.5}
                              fontWeight={cIdx === 3 || cIdx === 6 || cIdx === 9 ? 700 : 500}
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
                })}
              </>
            );
          })()}
        </g>
      </g>

      {/* Contractor Branding & Date Footer */}
      <g transform="translate(700, 770)">
        {/* Minimal Geometric Contractor Mark */}
        <g transform="translate(-85, -36)">
          <text
            x={64}
            y={18}
            textAnchor="end"
            fontSize={20}
            fontWeight={800}
            fill="#1e3a8a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {meta.contractorName.split(' ')[0]}
          </text>
          <text
            x={64}
            y={38}
            textAnchor="end"
            fontSize={16}
            fontWeight={700}
            fill="#1e3a8a"
            fontFamily="Plus Jakarta Sans, sans-serif"
          >
            {meta.contractorName.split(' ').slice(1).join(' ') || 'Engineering'}
          </text>
          <g transform="translate(92, 16)">
            <circle cx={0} cy={0} r={16} fill="none" stroke="#0d9488" strokeWidth={3} />
            <path d="M -12 0 L 12 0 M 0 -12 L 0 12" stroke="#0284c7" strokeWidth={2.6} />
            <circle cx={0} cy={0} r={5} fill="#0d9488" />
          </g>
        </g>

        <text
          x={0}
          y={76}
          textAnchor="middle"
          fontSize={30}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
          letterSpacing="0.03em"
        >
          {meta.dateLabel}
        </text>
      </g>
    </svg>
  );
};

/**
 * SHEET 2 — 64-Symbol OSP Engineering Legend
 */
export const LegendSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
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

  const renderSymbol = (index: number) => {
    // Crisp CAD symbols corresponding to legend rows 1..55
    if (index === 1) return <rect x={-28} y={-10} width={56} height={20} fill="#f1f5f9" stroke="#0f172a" strokeWidth={1.2} />;
    if (index === 2)
      return (
        <g stroke="#0f172a" strokeWidth={1.2}>
          <line x1={-34} y1={-6} x2={34} y2={-6} />
          <line x1={-34} y1={0} x2={34} y2={0} strokeDasharray="6 4" />
          <line x1={-34} y1={6} x2={34} y2={6} />
        </g>
      );
    if (index === 3)
      return (
        <g stroke="#0f172a" strokeWidth={1.2}>
          <line x1={-34} y1={-4} x2={34} y2={-4} />
          <line x1={-34} y1={4} x2={34} y2={4} />
        </g>
      );
    if (index === 4) return <line x1={-34} y1={0} x2={34} y2={0} stroke="#0f172a" strokeWidth={1.2} strokeDasharray="5 3" />;
    if (index === 6 || index === 7)
      return (
        <g stroke="#0f172a" strokeWidth={1.2} fill="none">
          <path d="M -24 -7 L -16 -3 L 16 -3 L 24 -7" />
          <path d="M -24 7 L -16 3 L 16 3 L 24 7" />
        </g>
      );
    if (index === 9)
      return (
        <g stroke="#0284c7" strokeWidth={1.4} fill="none">
          <path d="M -30 4 Q -8 -8 30 0" />
          <path d="M -30 10 Q -8 -2 30 6" />
        </g>
      );
    if (index === 19)
      return (
        <g>
          <circle cx={0} cy={-4} r={7} fill="#15803d" stroke="#0f172a" strokeWidth={1} />
          <line x1={0} y1={3} x2={0} y2={10} stroke="#78350f" strokeWidth={2} />
        </g>
      );
    if (index === 25)
      return (
        <g stroke="#dc2626" strokeWidth={1.5} fill="none">
          <path d="M -10 10 L 0 -10 L 10 10 M -6 2 L 6 2 M -4 -3 L 4 -3" />
          <circle cx={0} cy={-10} r={2} fill="#dc2626" />
        </g>
      );
    if (index === 29 || index === 30)
      return (
        <g>
          <line x1={-34} y1={4} x2={34} y2={4} stroke="#dc2626" strokeWidth={2.6} />
          <text x={0} y={-2} textAnchor="middle" fontSize={9} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            K3+512
          </text>
        </g>
      );
    if (index === 31)
      return (
        <g>
          <line x1={-34} y1={4} x2={34} y2={4} stroke="#0f172a" strokeWidth={2.4} />
          <text x={0} y={-2} textAnchor="middle" fontSize={9} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            3512
          </text>
        </g>
      );
    if (index === 32)
      return (
        <g>
          <line x1={-34} y1={0} x2={34} y2={0} stroke="#0f172a" strokeWidth={1.2} />
          <rect x={-16} y={-6} width={32} height={12} fill="#ffffff" />
          <text x={0} y={3.5} textAnchor="middle" fontSize={9} fontWeight={700} fill="#0f172a">
            FOC
          </text>
        </g>
      );
    if (index === 33 || index === 34 || index === 35)
      return (
        <g>
          <line x1={-32} y1={0} x2={32} y2={0} stroke="#0f172a" strokeWidth={1.2} />
          <rect x={-14} y={-8} width={28} height={16} fill="#ffffff" stroke="#0f172a" strokeWidth={1.4} />
          {index === 33 && <text x={0} y={4} textAnchor="middle" fontSize={10} fontWeight={700}>E</text>}
          {index === 34 && <line x1={0} y1={-6} x2={0} y2={6} stroke="#0f172a" strokeWidth={1.4} />}
          {index === 35 && <circle cx={0} cy={0} r={4.5} fill="none" stroke="#0f172a" strokeWidth={1.4} />}
        </g>
      );
    if (index >= 36 && index <= 40)
      return (
        <g>
          <rect x={-8} y={-9} width={16} height={18} fill="#ffffff" stroke="#0f172a" strokeWidth={1.2} />
          <text x={0} y={4} textAnchor="middle" fontSize={9} fontWeight={700}>
            {index === 36 ? 'B' : index === 37 ? 'J' : index === 38 ? 'C' : index === 39 ? 'R' : 'P'}
          </text>
        </g>
      );
    if (index === 53) return <line x1={-34} y1={0} x2={34} y2={0} stroke="#dc2626" strokeWidth={2.2} />;
    if (index === 54) return <line x1={-34} y1={0} x2={34} y2={0} stroke="#ea580c" strokeWidth={2.2} />;
    if (index === 55) return <line x1={-34} y1={0} x2={34} y2={0} stroke="#16a34a" strokeWidth={2.2} />;
    return <line x1={-26} y1={0} x2={26} y2={0} stroke="#0f172a" strokeWidth={1.2} />;
  };

  const renderColumn = (items: string[], startIdx: number, xOffset: number) => (
    <g transform={`translate(${xOffset}, 48)`}>
      {/* Header Row */}
      <rect x={0} y={0} width={38} height={36} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.2} />
      <rect x={38} y={0} width={144} height={36} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.2} />
      <rect x={182} y={0} width={126} height={36} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.2} />
      <text x={19} y={22} textAnchor="middle" fontSize={11} fontWeight={700}>NO.</text>
      <text x={110} y={22} textAnchor="middle" fontSize={11} fontWeight={700}>Name</text>
      <text x={245} y={22} textAnchor="middle" fontSize={11} fontWeight={700}>Symbol</text>

      {items.map((label, i) => {
        const y = 36 + i * 43;
        const num = startIdx + i;
        return (
          <g key={num}>
            <rect x={0} y={y} width={38} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
            <rect x={38} y={y} width={144} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
            <rect x={182} y={y} width={126} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
            <text x={19} y={y + 26} textAnchor="middle" fontSize={11} fontWeight={700} fontFamily="JetBrains Mono, monospace">
              {num}
            </text>
            <text x={110} y={y + 26} textAnchor="middle" fontSize={10.5} fontWeight={600} fill="#0f172a">
              {label}
            </text>
            <g transform={`translate(245, ${y + 21.5})`}>{renderSymbol(num)}</g>
          </g>
        );
      })}
    </g>
  );

  return (
    <SheetFrame>
      {renderColumn(col1, 1, 84)}
      {renderColumn(col2, 17, 392)}
      {renderColumn(col3, 33, 700)}

      {/* Column 4: Soil types + Callout Bubble Legends + Compass */}
      <g transform="translate(1008, 48)">
        <rect x={0} y={0} width={38} height={36} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.2} />
        <rect x={38} y={0} width={144} height={36} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.2} />
        <rect x={182} y={0} width={126} height={36} fill="#f8fafc" stroke="#0f172a" strokeWidth={1.2} />
        <text x={19} y={22} textAnchor="middle" fontSize={11} fontWeight={700}>NO.</text>
        <text x={110} y={22} textAnchor="middle" fontSize={11} fontWeight={700}>Name</text>
        <text x={245} y={22} textAnchor="middle" fontSize={11} fontWeight={700}>Symbol</text>

        {col4.map((label, i) => {
          const y = 36 + i * 43;
          const num = 49 + i;
          return (
            <g key={num}>
              <rect x={0} y={y} width={38} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
              <rect x={38} y={y} width={144} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
              <rect x={182} y={y} width={126} height={43} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
              <text x={19} y={y + 26} textAnchor="middle" fontSize={11} fontWeight={700} fontFamily="JetBrains Mono, monospace">
                {num}
              </text>
              <text x={110} y={y + 26} textAnchor="middle" fontSize={10.5} fontWeight={600}>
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
        <text x={19} y={368} textAnchor="middle" fontSize={11} fontWeight={700}>56</text>
        <text x={19} y={400} textAnchor="middle" fontSize={11} fontWeight={700}>57</text>
        <text x={19} y={432} textAnchor="middle" fontSize={11} fontWeight={700}>58</text>
        <text x={19} y={462} textAnchor="middle" fontSize={11} fontWeight={700}>59</text>
        <text x={110} y={368} textAnchor="middle" fontSize={10} fontWeight={700}>ID of Manhole</text>
        <text x={110} y={400} textAnchor="middle" fontSize={10} fontWeight={700}>Interval &amp; Cum. Dist.</text>
        <text x={110} y={432} textAnchor="middle" fontSize={10} fontWeight={700}>GPS Coordinates</text>
        <text x={110} y={462} textAnchor="middle" fontSize={10} fontWeight={700}>Standard HH Bubble</text>

        <g transform="translate(245, 405)">
          <circle cx={0} cy={0} r={44} fill="#ffffff" stroke="#4338ca" strokeWidth={1.6} />
          <line x1={-40} y1={-12} x2={40} y2={-12} stroke="#4338ca" strokeWidth={1} />
          <line x1={-42} y1={4} x2={42} y2={4} stroke="#4338ca" strokeWidth={1} />
          <line x1={0} y1={-12} x2={0} y2={4} stroke="#4338ca" strokeWidth={1} />
          <text x={0} y={-20} textAnchor="middle" fontSize={10} fontWeight={700} fill="#4338ca">HHXX</text>
          <text x={-18} y={-1} textAnchor="middle" fontSize={8.5} fill="#4338ca">500m</text>
          <text x={18} y={-1} textAnchor="middle" fontSize={8.5} fill="#4338ca">2225m</text>
          <text x={0} y={17} textAnchor="middle" fontSize={8} fill="#4338ca">5.535498°N</text>
          <text x={0} y={29} textAnchor="middle" fontSize={8} fill="#4338ca">6.983639°E</text>
        </g>

        {/* Rows 60-62: Joint Box Manhole Callout */}
        <rect x={0} y={477} width={38} height={132} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={38} y={477} width={144} height={132} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={182} y={477} width={126} height={132} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <text x={19} y={546} textAnchor="middle" fontSize={11} fontWeight={700}>61</text>
        <text x={110} y={538} textAnchor="middle" fontSize={10} fontWeight={700}>Symbol of Joint Box</text>
        <text x={110} y={554} textAnchor="middle" fontSize={10} fontWeight={700}>Manhole (JO)</text>

        <g transform="translate(245, 543)">
          <circle cx={0} cy={0} r={44} fill="#fffbeb" stroke="#d97706" strokeWidth={1.6} />
          <line x1={-40} y1={-12} x2={40} y2={-12} stroke="#d97706" strokeWidth={1} />
          <line x1={-42} y1={4} x2={42} y2={4} stroke="#d97706" strokeWidth={1} />
          <line x1={0} y1={-12} x2={0} y2={4} stroke="#d97706" strokeWidth={1} />
          <text x={0} y={-20} textAnchor="middle" fontSize={10} fontWeight={700} fill="#d97706">HH07</text>
          <text x={-18} y={-1} textAnchor="middle" fontSize={8.5} fill="#d97706">500m</text>
          <text x={18} y={-1} textAnchor="middle" fontSize={8.5} fill="#d97706">2725m</text>
          <text x={0} y={17} textAnchor="middle" fontSize={8} fill="#d97706">5.539883°N</text>
          <text x={0} y={29} textAnchor="middle" fontSize={8} fill="#d97706">6.982116°E</text>
        </g>

        {/* Rows 63-64: Compass */}
        <rect x={0} y={609} width={38} height={115} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={38} y={609} width={144} height={115} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <rect x={182} y={609} width={126} height={115} fill="#ffffff" stroke="#0f172a" strokeWidth={1} />
        <text x={19} y={670} textAnchor="middle" fontSize={11} fontWeight={700}>64</text>
        <text x={110} y={670} textAnchor="middle" fontSize={11} fontWeight={700}>Compass</text>
        <g transform="translate(245, 672)">
          <text x={0} y={-36} textAnchor="middle" fontSize={14} fontWeight={800} fill="#be185d">
            N
          </text>
          <polygon points="0,-30 -12,24 0,14" fill="#be185d" />
          <polygon points="0,-30 12,24 0,14" fill="#f472b6" />
        </g>
      </g>

      <TitleBlockSvg meta={pkg.meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};

/**
 * SHEET 3 — HLD / KMZ Satellite Route Overview Sheet
 */
export const HldOverviewSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const { meta, sites, nodes } = pkg;
  const routePolylines = getPackageRoutePolylines(pkg);

  // Compute SVG projection across all independent routes, sites, and nodes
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
  const padLat = Math.max((maxLat - minLat) * 0.16, 0.004);
  const padLon = Math.max((maxLon - minLon) * 0.16, 0.004);

  const mapX = 48;
  const mapY = 44;
  const mapW = 1304;
  const mapH = 740;

  const project = (lat: number, lon: number) => {
    const nx = (lon - (minLon - padLon)) / (maxLon - minLon + 2 * padLon);
    const ny = 1 - (lat - (minLat - padLat)) / (maxLat - minLat + 2 * padLat);
    return {
      x: mapX + nx * mapW,
      y: mapY + ny * mapH,
    };
  };

  const totalKm = (
    pkg.routes.reduce((s, r) => s + r.lengthMeters, 0) / 1000
  ).toFixed(2);

  return (
    <SheetFrame>
      {meta.overviewImageUrl ? (
        <g>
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
            strokeWidth={1.6}
          />
        </g>
      ) : (
        <g>
          {/* Georeferenced Satellite-Style Corridor Canvas for Newly Uploaded KMZs */}
          <defs>
            <linearGradient id="terrainBg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#1e2f23" />
              <stop offset="50%" stopColor="#243829" />
              <stop offset="100%" stopColor="#1b2b20" />
            </linearGradient>
          </defs>
          <rect x={mapX} y={mapY} width={mapW} height={mapH} fill="url(#terrainBg)" stroke="#0f172a" strokeWidth={1.6} />

          {/* Lat/Lon Graticule Lines */}
          {[0.2, 0.4, 0.6, 0.8].map((t) => {
            const gx = mapX + mapW * t;
            const gy = mapY + mapH * t;
            const lonVal = (minLon - padLon + t * (maxLon - minLon + 2 * padLon)).toFixed(4);
            const latVal = (maxLat + padLat - t * (maxLat - minLat + 2 * padLat)).toFixed(4);
            return (
              <g key={t}>
                <line x1={gx} y1={mapY} x2={gx} y2={mapY + mapH} stroke="rgba(255,255,255,0.12)" strokeDasharray="4 4" />
                <line x1={mapX} y1={gy} x2={mapX + mapW} y2={gy} stroke="rgba(255,255,255,0.12)" strokeDasharray="4 4" />
                <text x={gx + 4} y={mapY + 16} fontSize={10} fill="rgba(255,255,255,0.6)" fontFamily="JetBrains Mono, monospace">
                  {lonVal}°E
                </text>
                <text x={mapX + 6} y={gy - 4} fontSize={10} fill="rgba(255,255,255,0.6)" fontFamily="JetBrains Mono, monospace">
                  {latVal}°N
                </text>
              </g>
            );
          })}

          {/* Yellow KMZ HLD Fiber Routes (rendered independently — never bridged across disconnected legs) */}
          {routePolylines.map((pts, routeIdx) => (
            <polyline
              key={`hld-route-${routeIdx}`}
              points={pts
                .map(([lat, lon]) => {
                  const pt = project(lat, lon);
                  return `${pt.x},${pt.y}`;
                })
                .join(' ')}
              fill="none"
              stroke="#facc15"
              strokeWidth={6}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}

          {/* Manhole Squares along Route */}
          {nodes.map((node, idx) => {
            const pt = project(node.lat, node.lon);
            const showLabel = nodes.length <= 20 || idx % 2 === 0 || node.isJointBox;
            return (
              <g key={node.id}>
                <rect
                  x={pt.x - 5}
                  y={pt.y - 5}
                  width={10}
                  height={10}
                  fill={node.isJointBox ? '#f97316' : '#ffffff'}
                  stroke="#0f172a"
                  strokeWidth={1.4}
                />
                {showLabel && (
                  <text
                    x={pt.x + 8}
                    y={pt.y - 8}
                    fontSize={10}
                    fontWeight={700}
                    fill="#ffffff"
                    stroke="#0f172a"
                    strokeWidth={0.4}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {node.id}
                  </text>
                )}
              </g>
            );
          })}

          {/* Cell Tower Site Pins */}
          {sites.map((site) => {
            const pt = project(site.lat, site.lon);
            return (
              <g key={site.siteId} transform={`translate(${pt.x}, ${pt.y})`}>
                <circle cx={0} cy={0} r={9} fill="#ef4444" stroke="#ffffff" strokeWidth={2} />
                <text
                  x={13}
                  y={5}
                  fontSize={13}
                  fontWeight={800}
                  fill="#fef08a"
                  fontFamily="Plus Jakarta Sans, sans-serif"
                >
                  {site.siteId}
                </text>
              </g>
            );
          })}

          {/* Top-Right Legend Box */}
          <g transform="translate(1156, 62)">
            <rect width={174} height={134} fill="rgba(255,255,255,0.92)" stroke="#0f172a" strokeWidth={1.2} />
            <text x={14} y={24} fontSize={14} fontWeight={800} fill="#0f172a">Legend</text>
            <circle cx={22} cy={46} r={5} fill="#ef4444" />
            <text x={38} y={50} fontSize={12} fill="#0f172a">Cell Tower</text>
            <rect x={17} y={66} width={10} height={10} fill="#ffffff" stroke="#0f172a" strokeWidth={1.3} />
            <text x={38} y={75} fontSize={12} fill="#0f172a">Manhole / HH</text>
            <rect x={17} y={90} width={10} height={10} fill="#f97316" stroke="#0f172a" strokeWidth={1.3} />
            <text x={38} y={99} fontSize={12} fill="#0f172a">Joint Box (JO)</text>
            <line x1={14} y1={118} x2={30} y2={118} stroke="#eab308" strokeWidth={4} />
            <text x={38} y={122} fontSize={12} fill="#0f172a">Fiber Route</text>
          </g>

          {/* Bottom-Left Title Callout */}
          <g transform="translate(64, 650)">
            <rect width={620} height={82} fill="rgba(255,255,255,0.92)" />
            <text x={18} y={34} fontSize={20} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
              {meta.projectTitle} ({meta.region})
            </text>
            <text x={18} y={62} fontSize={14} fontWeight={600} fill="#334155" fontFamily="JetBrains Mono, monospace">
              {meta.fibreCode} · Total Route: {totalKm} km · {nodes.length} Handholes
            </text>
          </g>

          {/* Scale Bar & North Arrow */}
          <g transform="translate(1050, 742)">
            <line x1={0} y1={12} x2={160} y2={12} stroke="#ffffff" strokeWidth={2.2} />
            <line x1={0} y1={4} x2={0} y2={12} stroke="#ffffff" strokeWidth={2} />
            <line x1={160} y1={4} x2={160} y2={12} stroke="#ffffff" strokeWidth={2} />
            <text x={80} y={4} textAnchor="middle" fontSize={11} fontWeight={700} fill="#ffffff" fontFamily="JetBrains Mono, monospace">
              {(Number(totalKm) / 4).toFixed(1)} km
            </text>
            <g transform="translate(220, -10)">
              <polygon points="0,-24 -10,10 0,2 10,10" fill="#ffffff" />
              <text x={0} y={24} textAnchor="middle" fontSize={13} fontWeight={800} fill="#ffffff">N</text>
            </g>
          </g>
        </g>
      )}

      <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};

/**
 * SHEET 4 — Fibre Optics Cable Distribution Drawing
 * Supports both INLINE (Ogbaku/Obiaruku/Warri) and STACKED_WITH_LENGTHS (Umuahia/Kwale)
 */
export const CableDistributionSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const { meta, sites, routes } = pkg;
  const isStacked = meta.distributionStyle === 'STACKED_WITH_LENGTHS';

  if (isStacked && routes.length >= 1) {
    const legRows = routes.slice(0, 3);
    const startY = legRows.length === 1 ? 410 : 300;
    const rowStep = legRows.length === 2 ? 235 : 175;
    const r = 82;

    return (
      <SheetFrame>
        <text
          x={700}
          y={114}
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
          y={162}
          textAnchor="middle"
          fontSize={28}
          fontWeight={800}
          fill="#0f172a"
          fontFamily="Plus Jakarta Sans, sans-serif"
        >
          {meta.fibreCode}
        </text>

        {legRows.map((leg, idx) => {
          const cy = startY + idx * rowStep;
          const xA = 270;
          const xB = 1130;
          const cableLen = leg.cableLengthMeters || Math.round(leg.lengthMeters * 1.11);
          const legNodes = pkg.nodes.filter((n) => n.isJointBox);
          const legJointCount = Math.max(1, Math.round(legNodes.length / legRows.length));

          return (
            <g key={leg.id}>
              {/* Fiber Cable Line */}
              <line x1={xA + r} y1={cy} x2={xB - r} y2={cy} stroke="#0f172a" strokeWidth={2.4} />

              {/* Route Length Above Line & Cable Length Below Line (Umuahia / Kwale standard) */}
              <text
                x={700}
                y={cy - 18}
                textAnchor="middle"
                fontSize={16}
                fontWeight={800}
                fill="#0f172a"
                fontFamily="JetBrains Mono, monospace"
              >
                Route: {leg.lengthMeters.toLocaleString()}m / Optical Cable: {cableLen.toLocaleString()}m
              </text>
              <text
                x={700}
                y={cy + 30}
                textAnchor="middle"
                fontSize={15}
                fontWeight={700}
                fill="#334155"
                fontFamily="JetBrains Mono, monospace"
              >
                {leg.cableType} · {leg.routeName}
              </text>

              {/* Intermediate Joint Closure Diamonds along the Leg */}
              {Array.from({ length: Math.min(legJointCount, 4) }).map((_, jIdx) => {
                const t = (jIdx + 1) / (Math.min(legJointCount, 4) + 1);
                const jx = xA + r + (xB - xA - 2 * r) * t;
                return (
                  <g key={`jo-${jIdx}`} transform={`translate(${jx}, ${cy})`}>
                    <circle cx={0} cy={0} r={9} fill="#fffbeb" stroke="#d97706" strokeWidth={1.8} />
                    <text
                      x={0}
                      y={-15}
                      textAnchor="middle"
                      fontSize={9.5}
                      fontWeight={700}
                      fill="#b45309"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      JO{idx * 3 + jIdx + 1}
                    </text>
                  </g>
                );
              })}

              {/* Left Site Circle */}
              <g transform={`translate(${xA}, ${cy})`}>
                <circle cx={0} cy={0} r={r} fill="#ffffff" stroke="#0f172a" strokeWidth={1.8} />
                <line x1={-r} y1={0} x2={r} y2={0} stroke="#0f172a" strokeWidth={1.4} />
                <text x={0} y={-22} textAnchor="middle" fontSize={10} fontWeight={700} fill="#475569">
                  A-END SITE
                </text>
                <text x={0} y={-4} textAnchor="middle" fontSize={20} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
                  {leg.aEndSiteId}
                </text>
                <text x={0} y={32} textAnchor="middle" fontSize={16} fontWeight={800} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
                  PORT {String.fromCharCode(65 + idx)}
                </text>
              </g>

              {/* Right Site Circle */}
              <g transform={`translate(${xB}, ${cy})`}>
                <circle cx={0} cy={0} r={r} fill="#ffffff" stroke="#0f172a" strokeWidth={1.8} />
                <line x1={-r} y1={0} x2={r} y2={0} stroke="#0f172a" strokeWidth={1.4} />
                <text x={0} y={-22} textAnchor="middle" fontSize={10} fontWeight={700} fill="#475569">
                  B-END SITE
                </text>
                <text x={0} y={-4} textAnchor="middle" fontSize={20} fontWeight={800} fill="#0f172a" fontFamily="Plus Jakarta Sans, sans-serif">
                  {leg.bEndSiteId}
                </text>
                <text x={0} y={32} textAnchor="middle" fontSize={16} fontWeight={800} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
                  PORT {String.fromCharCode(66 + idx)}
                </text>
              </g>
            </g>
          );
        })}

        {/* Bottom-Left Schematic Legend Box (matching Umuahia & Kwale Sheet 4) */}
        <g transform="translate(56, 796)">
          <rect x={0} y={0} width={540} height={154} fill="#ffffff" stroke="#0f172a" strokeWidth={1.4} />
          <line x1={0} y1={32} x2={540} y2={32} stroke="#0f172a" strokeWidth={1.2} />
          <text x={16} y={21} fontSize={12} fontWeight={800} fill="#0f172a">
            CABLE DISTRIBUTION LEGEND
          </text>
          <circle cx={28} cy={58} r={9} fill="#fffbeb" stroke="#d97706" strokeWidth={1.6} />
          <text x={50} y={62} fontSize={11.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            JO1 / 007 — Optical Splice Joint Closure &amp; Serial
          </text>
          <line x1={16} y1={94} x2={42} y2={94} stroke="#0f172a" strokeWidth={2.4} />
          <text x={50} y={98} fontSize={11.5} fontWeight={700} fill="#0f172a" fontFamily="JetBrains Mono, monospace">
            Route Length / Optical Cable Length (+~10–12% slack &amp; coils)
          </text>
          <text x={18} y={132} fontSize={11.5} fontWeight={700} fill="#334155" fontFamily="JetBrains Mono, monospace">
            Standard Cable: {meta.cableSpec} · HDPE: {meta.hdpeSpec}
          </text>
        </g>

        <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
      </SheetFrame>
    );
  }

  // INLINE style (Ogbaku, Obiaruku, Warri, Oko, Nkpor, Agulu-Nanka, Asaba)
  const count = Math.max(sites.length, 2);
  const startX = 210;
  const endX = 1190;
  const stepX = count > 1 ? (endX - startX) / (count - 1) : 0;
  const cy = 430;
  const r = 114;

  return (
    <SheetFrame>
      <text
        x={700}
        y={152}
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
        y={216}
        textAnchor="middle"
        fontSize={32}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        {meta.fibreCode}
      </text>

      {sites.map((site, idx) => {
        if (idx === sites.length - 1) return null;
        const x1 = startX + idx * stepX + r;
        const x2 = startX + (idx + 1) * stepX - r;
        const midX = (x1 + x2) / 2;
        const leg = pkg.routes[idx];
        const legSpec = leg?.cableType || meta.cableSpec;
        return (
          <g key={`link-${site.siteId}`}>
            <line x1={x1} y1={cy} x2={x2} y2={cy} stroke="#0f172a" strokeWidth={2} />
            {leg && (
              <text
                x={midX}
                y={cy - 18}
                textAnchor="middle"
                fontSize={14}
                fontWeight={700}
                fill="#334155"
                fontFamily="JetBrains Mono, monospace"
              >
                {leg.lengthMeters.toLocaleString()}m
              </text>
            )}
            <text
              x={midX}
              y={cy + 34}
              textAnchor="middle"
              fontSize={18}
              fontWeight={800}
              fill="#0f172a"
              fontFamily="JetBrains Mono, monospace"
            >
              {legSpec}
            </text>
          </g>
        );
      })}

      {sites.map((site, idx) => {
        const cx = startX + idx * stepX;
        const label = site.displayCode || site.siteId;
        const isLeft = idx === 0;
        const dividerX = isLeft ? cx - 44 : cx + 44;
        return (
          <g key={site.siteId}>
            <circle cx={cx} cy={cy} r={r} fill="#ffffff" stroke="#0f172a" strokeWidth={1.8} />
            <line x1={cx - r} y1={cy} x2={cx + r} y2={cy} stroke="#0f172a" strokeWidth={1.5} />
            <line
              x1={dividerX}
              y1={cy - Math.sqrt(r * r - 44 * 44)}
              x2={dividerX}
              y2={cy + Math.sqrt(r * r - 44 * 44)}
              stroke="#0f172a"
              strokeWidth={1.5}
            />

            <text
              x={isLeft ? cx - 78 : cx + 78}
              y={cy - 36}
              textAnchor="middle"
              fontSize={12}
              fontWeight={700}
              fill="#0f172a"
            >
              SITE
            </text>
            <text
              x={isLeft ? cx - 78 : cx + 78}
              y={cy - 20}
              textAnchor="middle"
              fontSize={12}
              fontWeight={700}
              fill="#0f172a"
            >
              NAME
            </text>
            <text
              x={isLeft ? cx - 78 : cx + 78}
              y={cy + 36}
              textAnchor="middle"
              fontSize={12}
              fontWeight={700}
              fill="#0f172a"
            >
              PORT
            </text>

            <text
              x={isLeft ? cx + 22 : cx - 22}
              y={cy - 24}
              textAnchor="middle"
              fontSize={24}
              fontWeight={800}
              fill="#0f172a"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {label}
            </text>
            <text
              x={isLeft ? cx + 22 : cx - 22}
              y={cy + 46}
              textAnchor="middle"
              fontSize={26}
              fontWeight={800}
              fill="#0f172a"
              fontFamily="Plus Jakarta Sans, sans-serif"
            >
              {site.port}
            </text>
          </g>
        );
      })}

      <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};

/**
 * FINAL SHEET (N/N) — Straight-Line Diagram (SLD)
 * Displays exact span meters on every connecting segment and JB inside Joint Box squares
 * (matching Obiaruku, Nkpor, Agulu-Nanka, Warri, and Kwale reference standards).
 */
export const StraightLineDiagramSheetSvg: React.FC<BaseSheetProps> = ({
  pkg,
  sheetNumber,
  totalSheets,
}) => {
  const { meta, nodes, sites } = pkg;

  type SldItem =
    | { kind: 'site'; label: string; spanFromPrev?: number }
    | { kind: 'mh'; label: string; isJoint: boolean; jointCode?: string; spanFromPrev: number };

  const items: SldItem[] = [];
  if (sites[0]) {
    items.push({ kind: 'site', label: sites[0].siteId });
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
      items.push({ kind: 'site', label: matchingMid.siteId, spanFromPrev: 25 });
    }
  });
  if (endSite) {
    items.push({ kind: 'site', label: endSite.siteId, spanFromPrev: 15 });
  }

  const perRow = Math.min(10, Math.max(6, Math.ceil(items.length / 4)));
  const rows: SldItem[][] = [];
  for (let i = 0; i < items.length; i += perRow) {
    rows.push(items.slice(i, i + perRow));
  }

  const leftMargin = 128;
  const rightMargin = 1260;
  const colStep = perRow > 1 ? (rightMargin - leftMargin) / (perRow - 1) : 0;
  const rowStartY = 148;
  const rowGap = Math.min(148, Math.max(100, Math.floor(590 / Math.max(rows.length, 1))));

  const coords: Array<{ x: number; y: number; item: SldItem }> = [];
  rows.forEach((row, rIdx) => {
    const reversed = rIdx % 2 === 1;
    row.forEach((item, cIdx) => {
      const visualCol = reversed ? perRow - 1 - cIdx : cIdx;
      coords.push({
        x: leftMargin + visualCol * colStep,
        y: rowStartY + rIdx * rowGap,
        item,
      });
    });
  });

  const totalMeters =
    nodes[nodes.length - 1]?.cumulativeMeters ||
    pkg.routes.reduce((s, r) => s + r.lengthMeters, 0);

  return (
    <SheetFrame>
      <text
        x={700}
        y={70}
        textAnchor="middle"
        fontSize={20}
        fontWeight={800}
        fill="#0f172a"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        STRAIGHT-LINE DIAGRAM (SLD) — {meta.fibreCode}
      </text>
      <text
        x={700}
        y={94}
        textAnchor="middle"
        fontSize={12.5}
        fontWeight={600}
        fill="#475569"
        fontFamily="JetBrains Mono, monospace"
      >
        Total Verified Route: {totalMeters.toLocaleString()}m · {nodes.length} Chambers ·{' '}
        {nodes.filter((n) => n.isJointBox).length} Joint Boxes (JB) · {meta.cableSpec}
      </text>

      {/* Orthogonal Serpentine Connector Path WITH Exact Span Meters on Every Edge */}
      {coords.map((pt, i) => {
        if (i === coords.length - 1) return null;
        const next = coords[i + 1];
        const span = next.item.spanFromPrev;
        const isVertical = Math.abs(next.x - pt.x) < 2;
        const midX = (pt.x + next.x) / 2;
        const midY = (pt.y + next.y) / 2;

        return (
          <g key={`edge-${i}`}>
            <line
              x1={pt.x}
              y1={pt.y}
              x2={next.x}
              y2={next.y}
              stroke="#0f172a"
              strokeWidth={2}
            />
            {span && span > 0 && (
              <g transform={`translate(${isVertical ? midX + 26 : midX}, ${isVertical ? midY + 4 : midY - 10})`}>
                <rect x={-21} y={-10} width={42} height={15} fill="#ffffff" opacity={0.92} />
                <text
                  x={0}
                  y={1}
                  textAnchor="middle"
                  fontSize={10}
                  fontWeight={700}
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

      {/* Render Towers & MH / JB Squares */}
      {coords.map(({ x, y, item }, idx) => {
        if (item.kind === 'site') {
          return (
            <g key={`sld-site-${idx}`} transform={`translate(${x}, ${y})`}>
              <polygon points="0,-36 -17,20 17,20" fill="#ffffff" stroke="#dc2626" strokeWidth={2} />
              <line x1={-11} y1={2} x2={11} y2={2} stroke="#dc2626" strokeWidth={1.5} />
              <line x1={-6} y1={-13} x2={6} y2={-13} stroke="#dc2626" strokeWidth={1.5} />
              <line x1={-14} y1={13} x2={14} y2={13} stroke="#dc2626" strokeWidth={1.5} />
              <line x1={0} y1={-46} x2={0} y2={-36} stroke="#dc2626" strokeWidth={2} />
              <text
                x={0}
                y={38}
                textAnchor="middle"
                fontSize={12.5}
                fontWeight={800}
                fill="#dc2626"
                fontFamily="JetBrains Mono, monospace"
              >
                {item.label}
              </text>
            </g>
          );
        }

        return (
          <g key={`sld-mh-${idx}`} transform={`translate(${x}, ${y})`}>
            <rect
              x={-18}
              y={-15}
              width={36}
              height={30}
              fill={item.isJoint ? '#fef3c7' : '#ffffff'}
              stroke={item.isJoint ? '#d97706' : '#0f172a'}
              strokeWidth={1.8}
            />
            {item.isJoint && (
              <text
                x={0}
                y={4.5}
                textAnchor="middle"
                fontSize={11.5}
                fontWeight={800}
                fill="#b45309"
                fontFamily="JetBrains Mono, monospace"
              >
                JB
              </text>
            )}
            <text
              x={0}
              y={32}
              textAnchor="middle"
              fontSize={11.5}
              fontWeight={700}
              fill="#0f172a"
              fontFamily="JetBrains Mono, monospace"
            >
              {item.label}
            </text>
            {item.jointCode && (
              <text
                x={0}
                y={-21}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill="#d97706"
                fontFamily="JetBrains Mono, monospace"
              >
                {item.jointCode}
              </text>
            )}
          </g>
        );
      })}

      {/* SLD Key Bottom-Left */}
      <g transform="translate(56, 868)">
        <rect x={0} y={0} width={540} height={82} fill="#ffffff" stroke="#0f172a" strokeWidth={1.2} />
        <rect x={18} y={24} width={22} height={18} fill="#ffffff" stroke="#0f172a" strokeWidth={1.5} />
        <text x={48} y={37} fontSize={11} fontWeight={700} fill="#0f172a">
          Standard Handhole / Manhole
        </text>
        <rect x={238} y={24} width={22} height={18} fill="#fef3c7" stroke="#d97706" strokeWidth={1.5} />
        <text x={249} y={37} textAnchor="middle" fontSize={9.5} fontWeight={800} fill="#b45309">
          JB
        </text>
        <text x={268} y={37} fontSize={11} fontWeight={700} fill="#0f172a">
          Joint Box Closure (JO)
        </text>
        <text x={18} y={66} fontSize={10.5} fontWeight={600} fill="#475569" fontFamily="JetBrains Mono, monospace">
          Blue edge figures indicate verified inter-chamber duct span length in meters.
        </text>
      </g>

      <TitleBlockSvg meta={meta} sheetNumber={sheetNumber} totalSheets={totalSheets} />
    </SheetFrame>
  );
};
