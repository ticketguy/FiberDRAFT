import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  Braces,
  ChevronDown,
  Download,
  FileCode2,
  FileSpreadsheet,
  Globe2,
  Printer,
} from 'lucide-react';

interface ExportMenuProps {
  disabled?: boolean;
  canExportSvg: boolean;
  pdfPaperSize: 'A2' | 'A3' | 'A4';
  onChangePdfPaperSize: (size: 'A2' | 'A3' | 'A4') => void;
  onPrintPdf: () => void;
  onExportArchiveJson: () => void;
  onExportVsdx: () => void;
  onExportDxf: () => void;
  onExportSvg: () => void;
  onExportKml: () => void;
  onExportSceneJson: () => void;
}

export const ExportMenu: React.FC<ExportMenuProps> = ({
  disabled = false,
  canExportSvg,
  pdfPaperSize,
  onChangePdfPaperSize,
  onPrintPdf,
  onExportArchiveJson,
  onExportVsdx,
  onExportDxf,
  onExportSvg,
  onExportKml,
  onExportSceneJson,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const run = (fn: () => void) => {
    setOpen(false);
    fn();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg text-xs font-semibold bg-neutral-900 text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Export</span>
        <ChevronDown className="w-3.5 h-3.5 opacity-70" />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-72 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] shadow-2xl shadow-black/30 p-2 z-50">
          {/* Print PDF row with inline paper size selector */}
          <div className="p-2 rounded-lg bg-neutral-50 dark:bg-neutral-900/90 border border-neutral-200/80 dark:border-neutral-800 mb-1.5">
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                Vector Print PDF
              </span>
              <div className="inline-flex items-center rounded-md border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-black p-0.5">
                {(['A4', 'A3', 'A2'] as const).map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => onChangePdfPaperSize(sz)}
                    className={`px-1.5 py-0.5 text-[10px] font-mono font-bold rounded transition-colors ${
                      pdfPaperSize === sz
                        ? 'bg-neutral-900 text-white dark:bg-white dark:text-black'
                        : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
                    }`}
                  >
                    {sz}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={() => run(onPrintPdf)}
              className="w-full inline-flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 transition-colors"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save {pdfPaperSize} Landscape PDF
            </button>
          </div>

          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => run(onExportArchiveJson)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            >
              <Archive className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  Project Backup (.fibredraft.json)
                </div>
                <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                  Reloadable full workspace file
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => run(onExportVsdx)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            >
              <FileSpreadsheet className="w-4 h-4 text-blue-600 dark:text-sky-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  Microsoft Visio (.vsdx)
                </div>
                <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                  Multi-page editable CAD diagram
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => run(onExportDxf)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            >
              <FileCode2 className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  AutoCAD Metric DXF (.dxf)
                </div>
                <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                  Layered UTM coordinates
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => run(onExportKml)}
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
            >
              <Globe2 className="w-4 h-4 text-cyan-600 dark:text-cyan-400 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100">
                  Google Earth KML (.kml)
                </div>
                <div className="text-[10px] text-neutral-500 dark:text-neutral-400">
                  Independent routes &amp; chamber pins
                </div>
              </div>
            </button>

            <div className="my-1 border-t border-neutral-200 dark:border-neutral-800" />

            <div className="grid grid-cols-2 gap-1">
              <button
                type="button"
                disabled={!canExportSvg}
                onClick={() => run(onExportSvg)}
                className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 disabled:opacity-40 transition-colors"
              >
                <FileCode2 className="w-3.5 h-3.5" />
                Active SVG
              </button>
              <button
                type="button"
                onClick={() => run(onExportSceneJson)}
                className="flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-semibold text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-900 transition-colors"
              >
                <Braces className="w-3.5 h-3.5" />
                Scene JSON
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
