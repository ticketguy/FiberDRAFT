import React from 'react';
import { EngineeringPackage, SheetDescriptor } from '../../types/engineering';
import {
  CableDistributionSheetSvg,
  CoverSheetSvg,
  HldOverviewSheetSvg,
  LegendSheetSvg,
  StraightLineDiagramSheetSvg,
} from './CoreSheets';
import { StripCanvasEditCallbacks, StripMapSheetSvg } from './StripMapSheetSvg';

interface SheetRendererProps {
  pkg: EngineeringPackage;
  sheet: SheetDescriptor;
  editCallbacks?: StripCanvasEditCallbacks;
}

export const SheetRenderer: React.FC<SheetRendererProps> = ({
  pkg,
  sheet,
  editCallbacks,
}) => {
  switch (sheet.kind) {
    case 'cover':
      return (
        <CoverSheetSvg
          pkg={pkg}
          sheetNumber={sheet.sheetNumber}
          totalSheets={sheet.totalSheets}
        />
      );
    case 'legend':
      return (
        <LegendSheetSvg
          pkg={pkg}
          sheetNumber={sheet.sheetNumber}
          totalSheets={sheet.totalSheets}
        />
      );
    case 'hld-map':
      return (
        <HldOverviewSheetSvg
          pkg={pkg}
          sheetNumber={sheet.sheetNumber}
          totalSheets={sheet.totalSheets}
        />
      );
    case 'distribution':
      return (
        <CableDistributionSheetSvg
          pkg={pkg}
          sheetNumber={sheet.sheetNumber}
          totalSheets={sheet.totalSheets}
        />
      );
    case 'strip-map':
      return (
        <StripMapSheetSvg
          pkg={pkg}
          stripGroupIndex={sheet.stripGroupIndex || 1}
          sheetNumber={sheet.sheetNumber}
          totalSheets={sheet.totalSheets}
          matchIn={sheet.matchIn}
          matchOut={sheet.matchOut}
          editCallbacks={editCallbacks}
        />
      );
    case 'sld':
      return (
        <StraightLineDiagramSheetSvg
          pkg={pkg}
          sheetNumber={sheet.sheetNumber}
          totalSheets={sheet.totalSheets}
        />
      );
  }
};
