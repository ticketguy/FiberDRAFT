import JSZip from "jszip";
import { haversineMeters, parseKmzOrKmlFile } from "./kmzParser";
import type { ParsedKmzData } from "../types/engineering";

export type SourceFormat = "vsdx" | "pdf" | "kmz" | "kml" | "image";

export type VisualAssetKind = "google_earth_screenshot" | "drawing_page_render" | "reference_image";

export interface SourceVisualAsset {
  id: string;
  name: string;
  mediaType: string;
  sha256: string;
  width: number;
  height: number;
  kind: VisualAssetKind;
  pageNumber?: number;
  sequenceGroupId?: string;
  sequenceIndex?: number;
  relatedOutputArtifactId?: string;
  relatedOutputPage?: number;
  blob: Blob;
}

export interface VisualSequenceMetadata {
  groupId: string;
  index: number;
  viewKind: "google_earth_overview" | "google_earth_closeup" | "ground_level" | "drawing_page" | "other";
  relatedOutputArtifactId?: string;
  relatedOutputPage?: number;
}

export type SourceArtifactRole =
  | "unassigned"
  | "design_input"
  | "change_request"
  | "survey_evidence"
  | "reference_standard"
  | "style_reference"
  | "design_output"
  | "rendered_verification"
  | "superseded_output";
export interface ScheduleFragment {
  text: string;
  shape_id?: string;
  shape_name?: string;
  page?: number;
  row_index?: number;
  x?: number;
  y?: number;
  source_file: string;
  source_format: SourceFormat;
}
export interface AlignmentSourceRecord {
  id: string;
  name: string;
  source_file: string;
  source_format: "kmz" | "kml";
  folder_path: string[];
  description?: string;
  length_m: number;
  coordinate_parts: number[][][];
  start_coordinate?: [number, number];
  end_coordinate?: [number, number];
  start_site_candidates: Array<{ site_id: string; distance_m: number }>;
  end_site_candidates: Array<{ site_id: string; distance_m: number }>;
  explicit_endpoint_pair?: { a_end_site_id: string; b_end_site_id: string };
  source_metadata?: Record<string, string>;
}

/**
 * Structured, source-linked KMZ inventory retained by the source/data pipeline.
 * Coordinates are named explicitly to prevent latitude/longitude order ambiguity.
 */
export interface KmzPointInventoryRecord {
  id: string;
  source_ref: string;
  asset_type: "site" | "manhole" | "landmark";
  name: string;
  description?: string;
  folder_path: string[];
  latitude: number;
  longitude: number;
  altitude_m?: number;
  lifecycle_status: string;
  extended_data?: Record<string, string>;
}

export interface KmzRouteInventoryRecord {
  id: string;
  source_ref: string;
  name: string;
  description?: string;
  folder_path: string[];
  length_m: number;
  vertex_count: number;
  start: { latitude: number; longitude: number };
  end: { latitude: number; longitude: number };
  connected_to_previous: boolean;
  gap_from_previous_m: number;
  geometry_source: "kmz" | "synthesized";
  extended_data?: Record<string, string>;
}

export interface KmzRoadInventoryRecord {
  id: string;
  source_ref: string;
  name: string;
  description?: string;
  folder_path: string[];
  vertex_count: number;
  coordinates_lon_lat: Array<{ longitude: number; latitude: number }>;
}

export interface KmzCrossingInventoryRecord {
  id: string;
  source_ref: string;
  name: string;
  description: string;
  folder_path: string[];
  latitude: number;
  longitude: number;
  altitude_m?: number;
  length_m: number;
  method: "thrust-bore" | "open-cut";
  sleeve: string;
  method_basis: "explicit_in_source" | "parser_default";
  length_basis: "explicit_in_source" | "parser_default";
  sleeve_basis: "explicit_in_source" | "parser_default";
  extended_data?: Record<string, string>;
}

export interface KmzDuplicateAssetGroup {
  asset_type: "site" | "manhole" | "landmark";
  normalized_label: string;
  names: string[];
  source_refs: string[];
  max_separation_m: number;
  coordinate_relation: "same_coordinates" | "different_coordinates";
}

export interface KmzSourceInventory {
  document_name: string;
  file_name: string;
  folder_summary: ParsedKmzData["folderSummary"];
  total_length_m: number;
  disconnected_route_count: number;
  bounds: ParsedKmzData["bounds"];
  coordinate_system: ParsedKmzData["coordinateSystem"];
  parse_diagnostics: ParsedKmzData["parseDiagnostics"];
  routes: KmzRouteInventoryRecord[];
  roads: KmzRoadInventoryRecord[];
  sites: KmzPointInventoryRecord[];
  manholes: KmzPointInventoryRecord[];
  landmarks: KmzPointInventoryRecord[];
  crossings: KmzCrossingInventoryRecord[];
  duplicate_asset_groups: KmzDuplicateAssetGroup[];
}

export interface ExtractedSourceDocument {
  id: string;
  /** Explicitly assigned by an engineer; absent legacy values are treated as unassigned. */
  artifactRole?: SourceArtifactRole;
  name: string;
  format: SourceFormat;
  size_bytes: number;
  sha256: string;
  extracted_at: string;
  page_count?: number;
  schedules: ScheduleFragment[];
  named_site_ids: string[];
  alignments: AlignmentSourceRecord[];
  /** Full typed KMZ assets and route context retained independently of model prompt summaries. */
  kmz_inventory?: KmzSourceInventory;
  supporting_text: Array<{ source_ref: string; text: string }>;
  warnings: string[];
  visualAssets?: SourceVisualAsset[];
  visualSequence?: VisualSequenceMetadata;
  original_file: File;
}
type PdfJsModule = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(args: { data: Uint8Array; useWorkerFetch?: boolean }): { promise: Promise<any> };
};

const SITE_ID = /\b(?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?\b/gi;
const PDFJS_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs";
const PDFJS_WORKER_URL = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.worker.mjs";

export function normalizeSourceSiteId(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase().replace(/[:\-]/g, "");
}
function siteIdsFromText(text: string): string[] {
  return [...text.matchAll(SITE_ID)].map((match) => normalizeSourceSiteId(match[0]));
}
async function sha256(file: File): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, "0")).join("");
}
async function sha256Blob(blob: Blob): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
  return [...new Uint8Array(hash)].map((value) => value.toString(16).padStart(2, "0")).join("");
}
function canvasPng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Unable to render source page to PNG.")), "image/png");
  });
}

function xmlElements(root: Document | Element, localName: string): Element[] {
  return Array.from(root.getElementsByTagNameNS("*", localName));
}
function cellValue(shape: Element, name: string): string | undefined {
  const cells = xmlElements(shape, "Cell");
  const match = cells.find((cell) => cell.getAttribute("N")?.toLowerCase() === name.toLowerCase());
  return match?.getAttribute("V") ?? undefined;
}
function cleanText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, " ").trim();
}

async function extractVsdx(file: File): Promise<Pick<ExtractedSourceDocument, "schedules" | "supporting_text" | "warnings">> {
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const pageEntries = Object.values(zip.files)
    .filter((entry) => !entry.dir && /^visio\/pages\/page\d+\.xml$/i.test(entry.name))
    .sort((a, b) => {
      const pageA = Number(a.name.match(/page(\d+)\.xml/i)?.[1] ?? 0);
      const pageB = Number(b.name.match(/page(\d+)\.xml/i)?.[1] ?? 0);
      return pageA - pageB;
    });
  if (!pageEntries.length) throw new Error("This VSDX archive contains no Visio page XML.");
  const schedules: ScheduleFragment[] = [];
  const supportingText: Array<{ source_ref: string; text: string }> = [];
  const warnings: string[] = [];

  for (const [pageIndex, entry] of pageEntries.entries()) {
    const pageNumber = Number(entry.name.match(/page(\d+)\.xml/i)?.[1] ?? pageIndex + 1);
    const xml = new DOMParser().parseFromString(await entry.async("text"), "application/xml");
    if (xml.querySelector("parsererror")) {
      warnings.push("Page " + pageNumber + " could not be parsed as XML.");
      continue;
    }
    const shapes = xmlElements(xml, "Shape");
    const pageFragments: ScheduleFragment[] = [];
    for (const shape of shapes) {
      const textNodes = xmlElements(shape, "Text");
      const words = textNodes.map((node) => cleanText(node.textContent ?? "")).filter(Boolean);
      const uniqueWords = [...new Set(words)];
      const shapeText = uniqueWords.join(" ").trim();
      const shapeName = shape.getAttribute("Name") || shape.getAttribute("NameU") || "";
      const cells = ["PinX", "PinY", "Width", "Height", "Prop.RouteName", "Prop.Route", "Prop.Length", "Prop.Distance", "Prop.SiteA", "Prop.SiteB"]
        .map((key) => [key, cellValue(shape, key)] as const)
        .filter(([, value]) => value !== undefined);
      const cellText = cells.map(([key, value]) => key + "=" + value).join(" | ");
      const combined = [shapeText, cellText].filter(Boolean).join(" | ");
      if (!combined.trim()) continue;
      pageFragments.push({
        text: combined,
        shape_id: shape.getAttribute("ID") ?? undefined,
        shape_name: shapeName || undefined,
        page: pageNumber,
        x: Number(cellValue(shape, "PinX")) || undefined,
        y: Number(cellValue(shape, "PinY")) || undefined,
        row_index: pageFragments.length + 1,
        source_file: file.name,
        source_format: "vsdx",
      });
    }
    // Visio uses a bottom-left page origin. Group shape text on the same horizontal
    // baseline into a table-like row while retaining the source shape identifiers.
    pageFragments.sort((a, b) => (b.y ?? 0) - (a.y ?? 0) || (a.x ?? 0) - (b.x ?? 0));
    const groupedRows: ScheduleFragment[] = [];
    for (const fragment of pageFragments) {
      const row = fragment.y === undefined
        ? undefined
        : groupedRows.find((candidate) => candidate.y !== undefined && Math.abs(candidate.y - fragment.y!) <= 0.025);
      if (row) {
        row.text = [row.text, fragment.text].filter(Boolean).join(" | ");
        row.shape_id = [row.shape_id, fragment.shape_id].filter(Boolean).join(",");
        row.shape_name = [row.shape_name, fragment.shape_name].filter(Boolean).join(" | ");
        row.x = Math.min(row.x ?? fragment.x ?? 0, fragment.x ?? 0);
      } else {
        groupedRows.push({ ...fragment });
      }
    }
    groupedRows.forEach((fragment, index) => {
      fragment.row_index = index + 1;
      schedules.push(fragment);
    });
    supportingText.push({
      source_ref: file.name + "#page=" + pageNumber,
      text: groupedRows.map((fragment) => fragment.text).join("\n"),
    });
  }
  if (!schedules.length) warnings.push("No text-bearing Visio shapes were found. The drawing may be image-only or contain unsupported embedded content.");
  return { schedules, supporting_text: supportingText, warnings };
}

let pdfModulePromise: Promise<PdfJsModule> | null = null;
async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfModulePromise) {
    pdfModulePromise = import(/* @vite-ignore */ PDFJS_URL) as Promise<PdfJsModule>;
  }
  return pdfModulePromise;
}
function groupPdfTextItems(items: any[]): string[] {
  const positioned = items
    .filter((item) => typeof item.str === "string" && item.str.trim())
    .map((item) => ({
      text: cleanText(item.str),
      x: Number(item.transform?.[4] ?? 0),
      y: Number(item.transform?.[5] ?? 0),
    }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: Array<{ y: number; parts: Array<{ x: number; text: string }> }> = [];
  for (const item of positioned) {
    let line = lines.find((candidate) => Math.abs(candidate.y - item.y) <= 2.5);
    if (!line) {
      line = { y: item.y, parts: [] };
      lines.push(line);
    }
    line.parts.push({ x: item.x, text: item.text });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" ").trim())
    .filter(Boolean);
}
async function extractPdf(file: File): Promise<Pick<ExtractedSourceDocument, "schedules" | "supporting_text" | "page_count" | "warnings" | "visualAssets">> {
  const pdfjs = await loadPdfJs();
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
  const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await loadingTask.promise;
  const schedules: ScheduleFragment[] = [];
  const supportingText: Array<{ source_ref: string; text: string }> = [];
  const warnings: string[] = [];
  const visualAssets: SourceVisualAsset[] = [];

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1.35 });
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("A 2D canvas context is required to render PDF page " + pageNumber + ".");
    await page.render({ canvasContext: context, viewport }).promise;
    const rendered = await canvasPng(canvas);
    visualAssets.push({
      id: crypto.randomUUID(),
      name: file.name + ".page-" + pageNumber + ".png",
      mediaType: "image/png",
      sha256: await sha256Blob(rendered),
      width: canvas.width,
      height: canvas.height,
      kind: "drawing_page_render",
      pageNumber,
      blob: rendered,
    });
    canvas.width = 0;
    canvas.height = 0;
    const content = await page.getTextContent();
    const lines = groupPdfTextItems(content.items ?? []);
    if (!lines.length) {
      warnings.push("PDF page " + pageNumber + " has no extractable text. Scanned/image-only pages need OCR or a manually entered schedule.");
      continue;
    }
    lines.forEach((text, index) => schedules.push({
      text,
      page: pageNumber,
      row_index: index + 1,
      source_file: file.name,
      source_format: "pdf",
    }));
    supportingText.push({ source_ref: file.name + "#page=" + pageNumber, text: lines.join("\n") });
  }
  return { schedules, supporting_text: supportingText, page_count: pdf.numPages, warnings, visualAssets };
}

function explicitEndpoints(metadata: Record<string, string> | undefined): { a_end_site_id: string; b_end_site_id: string } | undefined {
  if (!metadata) return undefined;
  const normal = new Map(Object.entries(metadata).map(([key, value]) => [key.toLowerCase().replace(/[^a-z0-9]/g, ""), value]));
  const a = normal.get("aendsiteid") || normal.get("fromsiteid") || normal.get("sitea");
  const b = normal.get("bendsiteid") || normal.get("tositeid") || normal.get("siteb");
  if (!a || !b) return undefined;
  return { a_end_site_id: normalizeSourceSiteId(a), b_end_site_id: normalizeSourceSiteId(b) };
}

/** Converts the deterministic KMZ parser output into a compact but complete typed source inventory. */
export function buildKmzSourceInventory(parsed: ParsedKmzData): KmzSourceInventory {
  const pointRecord = (
    item: ParsedKmzData["placemarks"][number],
    index: number,
    assetType: "site" | "manhole" | "landmark",
  ): KmzPointInventoryRecord => ({
    id: "kmz-" + assetType + "-" + (index + 1),
    source_ref: parsed.fileName + "#placemark=" + (index + 1),
    asset_type: assetType,
    name: item.name,
    description: item.description || undefined,
    folder_path: [...item.folderPath],
    latitude: item.lat,
    longitude: item.lon,
    altitude_m: item.alt,
    lifecycle_status: item.assetStatus,
    extended_data: item.extendedData,
  });

  const assets = parsed.placemarks.map((item, index) => ({
    item,
    index,
    assetType: item.inferredType,
  }));

  const duplicateGroups = new Map<string, typeof assets>();
  for (const asset of assets) {
    if (asset.assetType === "crossing") continue;
    const label = asset.item.name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "");
    if (!label) continue;
    const key = asset.assetType + "::" + label;
    duplicateGroups.set(key, [...(duplicateGroups.get(key) ?? []), asset]);
  }
  const duplicateAssetGroups: KmzDuplicateAssetGroup[] = [];
  for (const [key, group] of duplicateGroups) {
    if (group.length < 2) continue;
    let maxSeparation = 0;
    for (let left = 0; left < group.length; left++) {
      for (let right = left + 1; right < group.length; right++) {
        maxSeparation = Math.max(
          maxSeparation,
          haversineMeters(
            group[left].item.lat,
            group[left].item.lon,
            group[right].item.lat,
            group[right].item.lon,
          ),
        );
      }
    }
    const coordinateRelation = group.every((asset) =>
      asset.item.lat === group[0].item.lat && asset.item.lon === group[0].item.lon
    ) ? "same_coordinates" : "different_coordinates";
    duplicateAssetGroups.push({
      asset_type: group[0].assetType as "site" | "manhole" | "landmark",
      normalized_label: key.split("::")[1],
      names: group.map((asset) => asset.item.name),
      source_refs: group.map((asset) => parsed.fileName + "#placemark=" + (asset.index + 1)),
      max_separation_m: Math.round(maxSeparation * 100) / 100,
      coordinate_relation: coordinateRelation,
    });
  }

  return {
    document_name: parsed.documentName,
    file_name: parsed.fileName,
    folder_summary: { ...parsed.folderSummary },
    total_length_m: parsed.totalLengthMeters,
    disconnected_route_count: parsed.disconnectedRouteCount,
    bounds: { ...parsed.bounds },
    coordinate_system: parsed.coordinateSystem,
    parse_diagnostics: [...parsed.parseDiagnostics],
    routes: parsed.polylines.map((line, index) => ({
      id: line.id || "route-geo-" + (index + 1),
      source_ref: parsed.fileName + "#route=" + (index + 1),
      name: line.name,
      description: line.description,
      folder_path: [...line.folderPath],
      length_m: line.lengthMeters,
      vertex_count: line.points.length,
      start: { latitude: line.points[0][0], longitude: line.points[0][1] },
      end: {
        latitude: line.points[line.points.length - 1][0],
        longitude: line.points[line.points.length - 1][1],
      },
      connected_to_previous: line.connectedToPrevious,
      gap_from_previous_m: line.gapFromPreviousMeters,
      geometry_source: line.source,
      extended_data: line.extendedData,
    })),
    roads: parsed.roads.map((road, index) => ({
      id: road.id || "road-kmz-" + (index + 1),
      source_ref: parsed.fileName + "#road=" + (index + 1),
      name: road.name,
      description: road.description,
      folder_path: [...(road.folderPath ?? [])],
      vertex_count: road.points.length,
      coordinates_lon_lat: road.points.map(([latitude, longitude]) => ({ longitude, latitude })),
    })),
    sites: assets.filter((item) => item.assetType === "site").map(({ item, index }) => pointRecord(item, index, "site")),
    manholes: assets.filter((item) => item.assetType === "manhole").map(({ item, index }) => pointRecord(item, index, "manhole")),
    landmarks: assets.filter((item) => item.assetType === "landmark").map(({ item, index }) => pointRecord(item, index, "landmark")),
    crossings: parsed.crossings.map((crossing, index) => {
      const metadataText = Object.entries(crossing.extendedData ?? {})
        .map(([key, value]) => key + " " + value)
        .join(" ");
      const sourceText = [crossing.name, crossing.description, metadataText].join(" ");
      const explicitLength = /\b\d+(?:\.\d+)?\s*m\b/i.test(sourceText) ||
        Object.entries(crossing.extendedData ?? {}).some(([key, value]) =>
          /length/i.test(key) && Number.isFinite(Number(value))
        );
      const explicitSleeve = /(?:Ø|ø)?\d+\s*mm\s*(?:PVC|GI|HDPE|STEEL)/i.test(sourceText);
      const explicitMethod = /thrust|bor(?:e|ing)|open[- ]?cut|culvert|drainage/i.test(sourceText);
      return {
        id: "kmz-crossing-" + (index + 1),
        source_ref: parsed.fileName + "#crossing=" + (index + 1),
        name: crossing.name,
        description: crossing.description,
        folder_path: [...crossing.folderPath],
        latitude: crossing.lat,
        longitude: crossing.lon,
        altitude_m: crossing.alt,
        length_m: crossing.lengthMeters,
        method: crossing.method,
        sleeve: crossing.sleeve,
        method_basis: explicitMethod ? "explicit_in_source" : "parser_default",
        length_basis: explicitLength ? "explicit_in_source" : "parser_default",
        sleeve_basis: explicitSleeve ? "explicit_in_source" : "parser_default",
        extended_data: crossing.extendedData,
      };
    }),
    duplicate_asset_groups: duplicateAssetGroups,
  };
}

async function extractKmz(file: File): Promise<Pick<ExtractedSourceDocument, "named_site_ids" | "alignments" | "kmz_inventory" | "supporting_text" | "warnings">> {
  const parsed = await parseKmzOrKmlFile(file);
  const kmzInventory = buildKmzSourceInventory(parsed);
  const sitePlacemarks = parsed.placemarks.filter((placemark) => placemark.inferredType === "site");
  const namedSiteIds = [...new Set(sitePlacemarks.flatMap((placemark) =>
    siteIdsFromText([placemark.name, placemark.description].join(" "))
  ))];
  const sites = sitePlacemarks.flatMap((placemark) => {
    const id = siteIdsFromText(placemark.name + " " + placemark.description)[0];
    return id ? [{ id, lat: placemark.lat, lon: placemark.lon }] : [];
  });
  const alignments: AlignmentSourceRecord[] = parsed.polylines.map((line, index) => {
    const first = line.points[0];
    const last = line.points[line.points.length - 1];
    const nearest = (point: [number, number] | undefined) => point
      ? sites.map((site) => ({
          site_id: site.id,
          distance_m: Math.round(haversineMeters(point[0], point[1], site.lat, site.lon) * 10) / 10,
        })).sort((a, b) => a.distance_m - b.distance_m).slice(0, 4)
      : [];
    const sourceMetadata = line.extendedData ?? {};
    const pair = explicitEndpoints(sourceMetadata);
    return {
      id: file.name + "::" + index + "::" + line.name,
      name: line.name || "Unnamed alignment " + (index + 1),
      source_file: file.name,
      source_format: file.name.toLowerCase().endsWith(".kmz") ? "kmz" : "kml",
      folder_path: line.folderPath ?? [],
      description: line.description,
      length_m: line.lengthMeters,
      coordinate_parts: [line.points.map(([lat, lon]) => [lon, lat])],
      start_coordinate: first,
      end_coordinate: last,
      start_site_candidates: nearest(first),
      end_site_candidates: nearest(last),
      explicit_endpoint_pair: pair,
      source_metadata: sourceMetadata,
    };
  });
  const supportingText = [
    { source_ref: file.name + "#placemarks", text: parsed.placemarks.map((item) => [item.name, item.description].filter(Boolean).join(" ")).join("\n") },
    { source_ref: file.name + "#alignments", text: parsed.polylines.map((item) => [item.name, item.description, item.folderPath.join("/")].filter(Boolean).join(" ")).join("\n") },
  ];
  const warnings = parsed.parseDiagnostics.map((issue) => issue.message);
  return { named_site_ids: namedSiteIds, alignments, kmz_inventory: kmzInventory, supporting_text: supportingText, warnings };
}


const WGS84_A = 6378137;
const WGS84_F = 1 / 298.257223563;
const WGS84_B = (1 - WGS84_F) * WGS84_A;

/** Vincenty inverse distance on WGS-84. Points use KML [longitude, latitude]. */
export function wgs84DistanceMeters(first: [number, number], second: [number, number]): number {
  const [lon1Degrees, lat1Degrees] = first;
  const [lon2Degrees, lat2Degrees] = second;
  if (![lon1Degrees, lat1Degrees, lon2Degrees, lat2Degrees].every(Number.isFinite)) {
    throw new Error("WGS-84 distance requires finite longitude/latitude coordinates.");
  }
  if (Math.abs(lon1Degrees) > 180 || Math.abs(lon2Degrees) > 180 ||
      Math.abs(lat1Degrees) > 90 || Math.abs(lat2Degrees) > 90) {
    throw new Error("WGS-84 distance received coordinates outside valid ranges.");
  }
  if (lon1Degrees === lon2Degrees && lat1Degrees === lat2Degrees) return 0;

  const toRadians = (value: number) => value * Math.PI / 180;
  const phi1 = toRadians(lat1Degrees);
  const phi2 = toRadians(lat2Degrees);
  const L = toRadians(lon2Degrees - lon1Degrees);
  const U1 = Math.atan((1 - WGS84_F) * Math.tan(phi1));
  const U2 = Math.atan((1 - WGS84_F) * Math.tan(phi2));
  const sinU1 = Math.sin(U1), cosU1 = Math.cos(U1);
  const sinU2 = Math.sin(U2), cosU2 = Math.cos(U2);
  let lambda = L;
  let sinSigma = 0, cosSigma = 0, sigma = 0;
  let sinAlpha = 0, cosSqAlpha = 0, cos2SigmaM = 0;
  let converged = false;

  for (let iteration = 0; iteration < 200; iteration++) {
    const sinLambda = Math.sin(lambda), cosLambda = Math.cos(lambda);
    sinSigma = Math.sqrt(
      (cosU2 * sinLambda) ** 2 +
      (cosU1 * sinU2 - sinU1 * cosU2 * cosLambda) ** 2
    );
    if (sinSigma === 0) return 0;
    cosSigma = sinU1 * sinU2 + cosU1 * cosU2 * cosLambda;
    sigma = Math.atan2(sinSigma, cosSigma);
    sinAlpha = cosU1 * cosU2 * sinLambda / sinSigma;
    cosSqAlpha = 1 - sinAlpha * sinAlpha;
    cos2SigmaM = cosSqAlpha > 1e-15
      ? cosSigma - 2 * sinU1 * sinU2 / cosSqAlpha
      : 0;
    const C = WGS84_F / 16 * cosSqAlpha *
      (4 + WGS84_F * (4 - 3 * cosSqAlpha));
    const previous = lambda;
    lambda = L + (1 - C) * WGS84_F * sinAlpha *
      (sigma + C * sinSigma *
        (cos2SigmaM + C * cosSigma * (-1 + 2 * cos2SigmaM ** 2)));
    if (Math.abs(lambda - previous) <= 1e-12) {
      converged = true;
      break;
    }
  }
  if (!converged) {
    throw new Error("WGS-84 inverse geodesic did not converge for this coordinate pair.");
  }

  const uSq = cosSqAlpha * (WGS84_A ** 2 - WGS84_B ** 2) / (WGS84_B ** 2);
  const A = 1 + uSq / 16384 * (4096 + uSq * (-768 + uSq * (320 - 175 * uSq)));
  const B = uSq / 1024 * (256 + uSq * (-128 + uSq * (74 - 47 * uSq)));
  const deltaSigma = B * sinSigma *
    (cos2SigmaM + B / 4 *
      (cosSigma * (-1 + 2 * cos2SigmaM ** 2) -
        B / 6 * cos2SigmaM *
          (-3 + 4 * sinSigma ** 2) *
          (-3 + 4 * cos2SigmaM ** 2)));
  return WGS84_B * A * (sigma - deltaSigma);
}

export function wgs84RouteLengthMeters(coordinateParts: number[][][]): number {
  if (!Array.isArray(coordinateParts) || coordinateParts.length === 0) {
    throw new Error("The selected alignment has no measurable LineString geometry.");
  }
  let total = 0;
  for (const part of coordinateParts) {
    if (!Array.isArray(part) || part.length < 2) {
      throw new Error("Each alignment LineString part must contain at least two coordinates.");
    }
    for (let index = 1; index < part.length; index++) {
      total += wgs84DistanceMeters(part[index - 1] as [number, number], part[index] as [number, number]);
    }
  }
  return total;
}

export function computeScheduledGeographicQa(
  scheduledLengthMeters: number,
  coordinateParts: number[][][],
  toleranceMeters?: number,
): Record<string, number | boolean | null | string> {
  if (!Number.isFinite(scheduledLengthMeters) || scheduledLengthMeters <= 0) {
    throw new Error("The Visio scheduled length must be a finite positive number.");
  }
  const geographic = wgs84RouteLengthMeters(coordinateParts);
  if (!Number.isFinite(geographic) || geographic <= 0) {
    throw new Error("The selected alignment has zero or invalid geodesic length.");
  }
  const delta = scheduledLengthMeters - geographic;
  const tolerance = toleranceMeters === undefined ? null : toleranceMeters;
  if (tolerance !== null && (!Number.isFinite(tolerance) || tolerance < 0)) {
    throw new Error("Length review tolerance must be finite and non-negative.");
  }
  return {
    scheduled_length_m: Math.round(scheduledLengthMeters * 100) / 100,
    geodesic_length_m: Math.round(geographic * 100) / 100,
    signed_difference_m: Math.round(delta * 100) / 100,
    absolute_difference_m: Math.round(Math.abs(delta) * 100) / 100,
    difference_percent_of_geodesic: Math.round(Math.abs(delta) / geographic * 10000) / 100,
    review_tolerance_m: tolerance,
    review_required: tolerance === null ? null : Math.abs(delta) > tolerance,
    review_status: tolerance === null ? "threshold_not_configured" : Math.abs(delta) > tolerance ? "review_required" : "within_configured_tolerance",
    measurement_policy: "retain_scheduled_and_geodesic_values_separately",
  };
}

export async function extractSourceDocument(file: File): Promise<ExtractedSourceDocument> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  const isVisualImage = ["png", "jpg", "jpeg", "webp"].includes(extension ?? "");
  const normalizedExtension: SourceFormat | undefined = isVisualImage ? "image" : extension as SourceFormat | undefined;
  if (!["vsdx", "pdf", "kmz", "kml", "image"].includes(normalizedExtension ?? "")) {
    throw new Error("Unsupported source. Upload VSDX, PDF, KMZ, KML or screenshot images (PNG/JPG/WEBP).");
  }
  if (file.size > 100 * 1024 * 1024) throw new Error(file.name + " exceeds the 100 MB per-file limit.");
  const common = {
    id: crypto.randomUUID(),
    artifactRole: "unassigned" as const,
    name: file.name,
    format: normalizedExtension!,
    size_bytes: file.size,
    sha256: await sha256(file),
    extracted_at: new Date().toISOString(),
    schedules: [] as ScheduleFragment[],
    named_site_ids: [] as string[],
    alignments: [] as AlignmentSourceRecord[],
    supporting_text: [] as Array<{ source_ref: string; text: string }>,
    warnings: [] as string[],
    original_file: file,
  };
  let extracted: any;
  if (normalizedExtension === "vsdx") extracted = await extractVsdx(file);
  else if (normalizedExtension === "pdf") extracted = await extractPdf(file);
  else if (normalizedExtension === "image") {
    const image = new Image();
    const imageUrl = URL.createObjectURL(file);
    try {
      await new Promise<void>((resolve, reject) => {
        image.onload = () => resolve();
        image.onerror = () => reject(new Error("Unable to decode uploaded screenshot image."));
        image.src = imageUrl;
      });
      const kind: VisualAssetKind = "google_earth_screenshot";
      extracted = {
        visualAssets: [{
          id: crypto.randomUUID(),
          name: file.name,
          mediaType: file.type || (extension === "jpg" || extension === "jpeg" ? "image/jpeg" : "image/" + extension),
          sha256: await sha256Blob(file),
          width: image.naturalWidth,
          height: image.naturalHeight,
          kind,
          blob: file,
        }],
        warnings: [],
      };
    } finally {
      URL.revokeObjectURL(imageUrl);
    }
  } else extracted = await extractKmz(file);
  return { ...common, ...extracted };
}

export function buildRouteTopologyPromptEvidence(
  projectId: string,
  documents: ExtractedSourceDocument[],
  reviewedAssociations: Array<{
    alignment_id: string;
    a_end_site_id: string;
    b_end_site_id: string;
    review_status: "approved";
    reviewer: string;
    reviewed_at: string;
    review_note: string;
  }>,
  manualEvidence: ScheduleFragment[] = [],
  reviewedScheduleAssociations: Array<{
    source_ref: string;
    source_file: string;
    a_end_site_id: string;
    b_end_site_id: string;
    review_status: "approved";
    reviewer: string;
    reviewed_at: string;
    review_note: string;
  }> = [],
): Record<string, any> {
  const schedules = [
    ...documents.flatMap((document) => document.schedules.map((fragment) => ({
      drawing: fragment.source_file,
      source_format: fragment.source_format,
      page: fragment.page,
      schedule_rows: [fragment],
    }))),
    ...manualEvidence.map((fragment) => ({
      drawing: fragment.source_file,
      source_format: "engineer_transcribed",
      page: fragment.page,
      schedule_rows: [fragment],
      transcription_reviewer: fragment.shape_name,
    })),
  ];
  const alignments = documents.flatMap((document) => document.alignments.map((alignment) => ({
    name: alignment.name,
    source_file: alignment.source_file,
    source_format: alignment.source_format,
    folder_path: alignment.folder_path,
    endpoint: alignment.explicit_endpoint_pair ? {
      aEnd: alignment.explicit_endpoint_pair.a_end_site_id,
      bEnd: alignment.explicit_endpoint_pair.b_end_site_id,
    } : undefined,
    endpoint_candidates: {
      start: alignment.start_site_candidates,
      end: alignment.end_site_candidates,
    },
    source_length_m: alignment.length_m,
    source_metadata: alignment.source_metadata,
  })));

  // The local project record retains the full inventory and road geometry. Model prompts receive
  // a structured evidence summary with asset coordinates, route continuity and source references.
  const kmzInventories = documents.flatMap((document) => {
    const inventory = document.kmz_inventory;
    if (!inventory) return [];
    return [{
      source_file: document.name,
      source_sha256: document.sha256,
      document_name: inventory.document_name,
      folder_summary: inventory.folder_summary,
      total_length_m: inventory.total_length_m,
      disconnected_route_count: inventory.disconnected_route_count,
      bounds: inventory.bounds,
      coordinate_system: inventory.coordinate_system,
      parse_diagnostics: inventory.parse_diagnostics,
      routes: inventory.routes,
      traced_roads: inventory.roads.map((road) => ({
        id: road.id,
        source_ref: road.source_ref,
        name: road.name,
        folder_path: road.folder_path,
        description: road.description,
        vertex_count: road.vertex_count,
        start: road.coordinates_lon_lat[0] ?? null,
        end: road.coordinates_lon_lat[road.coordinates_lon_lat.length - 1] ?? null,
      })),
      sites: inventory.sites,
      manholes: inventory.manholes,
      landmarks: inventory.landmarks,
      crossings: inventory.crossings,
      duplicate_asset_groups: inventory.duplicate_asset_groups,
    }];
  });

  const pdfPages = documents.flatMap((document) => document.supporting_text
    .filter((item) => document.format === "pdf")
    .map((item) => ({ source_file: document.name, source_ref: item.source_ref, text: item.text })));
  return {
    project_id: projectId,
    source_evidence: {
      visio_route_schedules: schedules,
      geographic_sources: {
        named_site_ids: [...new Set(documents.flatMap((document) => document.named_site_ids))],
        alignments,
        kmz_inventories: kmzInventories,
      },
      supporting_pdf_pages: pdfPages,
      source_manifest: documents.map((document) => ({
        source_id: document.id,
        source_file: document.name,
        source_format: document.format,
        size_bytes: document.size_bytes,
        sha256: document.sha256,
        extracted_at: document.extracted_at,
        kmz_inventory_summary: document.kmz_inventory ? {
          folder_summary: document.kmz_inventory.folder_summary,
          total_length_m: document.kmz_inventory.total_length_m,
          disconnected_route_count: document.kmz_inventory.disconnected_route_count,
          coordinate_system_valid: document.kmz_inventory.coordinate_system.valid,
          diagnostic_count: document.kmz_inventory.parse_diagnostics.length,
          duplicate_asset_group_count: document.kmz_inventory.duplicate_asset_groups.length,
        } : undefined,
      })),
    },
    reviewed_alignment_associations: reviewedAssociations.map((association) => {
      const alignment = documents.flatMap((document) => document.alignments)
        .find((item) => item.id === association.alignment_id);
      return alignment ? {
        alignment: alignment.name,
        source_file: alignment.source_file,
        endpoint: { aEnd: association.a_end_site_id, bEnd: association.b_end_site_id },
        review_status: association.review_status,
        reviewer: association.reviewer,
        reviewed_at: association.reviewed_at,
        review_note: association.review_note,
        evidence_origin: "engineer_reviewed_source_association",
      } : null;
    }).filter(Boolean),
    reviewed_schedule_associations: reviewedScheduleAssociations.map((association) => ({
      source_ref: association.source_ref,
      source_file: association.source_file,
      a_end_site_id: association.a_end_site_id,
      b_end_site_id: association.b_end_site_id,
      review_status: association.review_status,
      reviewer: association.reviewer,
      reviewed_at: association.reviewed_at,
      review_note: association.review_note,
      evidence_origin: "engineer_reviewed_schedule_association",
    })),
  };
}

export function extractSuggestedDirectedPairs(documents: ExtractedSourceDocument[]): Array<{
  a_end_site_id: string; b_end_site_id: string; source_ref: string; source_text: string;
}> {
  const pairPattern = /\b((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\s*(?:TO|->|→)\s*((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\b/gi;
  return documents.flatMap((document) => document.schedules.flatMap((fragment) => {
    const results = [...fragment.text.matchAll(pairPattern)];
    return results.map((match) => ({
      a_end_site_id: normalizeSourceSiteId(match[1]),
      b_end_site_id: normalizeSourceSiteId(match[2]),
      source_ref: document.name + (fragment.page ? "#page=" + fragment.page : "") +
        (fragment.shape_id ? "#shape=" + fragment.shape_id : ""),
      source_text: fragment.text,
    }));
  }));
}
