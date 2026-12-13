import type {
  DrawingGestureEvent,
  DrawingLayer,
  DrawingOperation,
  DrawingProcessTrace,
  EngineeringPackage,
  SceneObject,
} from "../types/engineering";
import { buildSheetSceneGraph } from "./utmGeometry";

export const DRAWING_PROCESS_COMPILER_VERSION = "fibredraft-vector-process-0.1.0";

const LAYER_DEFINITIONS: Omit<DrawingLayer, "operationIds">[] = [
  {
    id: "sheet-foundation",
    name: "1. Sheet Foundation",
    description: "Page boundary, inner frame and drawing workspace.",
    order: 1,
    color: "#64748b",
  },
  {
    id: "road-network",
    name: "2. Roads and Geography",
    description: "Road alignments and their geographic labels, reconstructed as editable vectors.",
    order: 2,
    color: "#94a3b8",
  },
  {
    id: "cable-route",
    name: "3. Fibre Cable Route",
    description: "The actual engineered cable corridor, drawn over the road context.",
    order: 3,
    color: "#eab308",
  },
  {
    id: "infrastructure",
    name: "4. Network Infrastructure",
    description: "Handholes, joint boxes, sites, crossings and network symbols.",
    order: 4,
    color: "#2563eb",
  },
  {
    id: "landmarks",
    name: "5. Landmarks and References",
    description: "Nearby identifying places and leader-line associations.",
    order: 5,
    color: "#16a34a",
  },
  {
    id: "labels-annotations",
    name: "6. Labels and Annotations",
    description: "Asset IDs, chainage, continuation markers and engineering notes.",
    order: 6,
    color: "#0f172a",
  },
  {
    id: "sheet-information",
    name: "7. Title Block and Sheet Information",
    description: "Project identity, sheet reference, scale/context notes and final drawing information.",
    order: 7,
    color: "#7c3aed",
  },
];

function layerMap(): DrawingLayer[] {
  return LAYER_DEFINITIONS.map((layer) => ({ ...layer, operationIds: [] }));
}

function durationFor(kind: DrawingOperation["kind"]): number {
  switch (kind) {
    case "draw-sheet-frame": return 240;
    case "draw-road": return 340;
    case "draw-route": return 520;
    case "draw-leader": return 180;
    case "draw-symbol": return 220;
    case "draw-label": return 180;
    case "draw-annotation": return 220;
  }
}

function labelForObject(object: SceneObject): string {
  if (object.type === "joint-box") return object.label || "Joint Box";
  if (object.type === "handhole") return object.label || "Handhole";
  if (object.type === "site") return object.label || "Site";
  if (object.type === "crossing") return object.label || "Crossing";
  if (object.type === "landmark") return object.label || "Landmark";
  return object.label || object.type;
}

function symbolForObject(object: SceneObject): { fill: string; stroke: string; radius: number } {
  if (object.type === "joint-box") return { fill: "#fef3c7", stroke: "#92400e", radius: 8 };
  if (object.type === "handhole") return { fill: "#ffffff", stroke: "#334155", radius: 7 };
  if (object.type === "site") return { fill: "#dbeafe", stroke: "#1d4ed8", radius: 10 };
  if (object.type === "crossing") return { fill: "#fce7f3", stroke: "#be185d", radius: 8 };
  if (object.type === "landmark") return { fill: "#dcfce7", stroke: "#15803d", radius: 6 };
  return { fill: "#e2e8f0", stroke: "#475569", radius: 6 };
}

export interface BuildDrawingProcessOptions {
  traceId?: string;
  sheetNumber?: number;
  origin?: DrawingProcessTrace["origin"];
  createdAt?: string;
}

export function buildDrawingProcessTrace(
  pkg: EngineeringPackage,
  sheetGroup: number,
  options: BuildDrawingProcessOptions = {},
): DrawingProcessTrace {
  const scene = buildSheetSceneGraph(pkg, sheetGroup);
  const layers = layerMap();
  const operations: DrawingOperation[] = [];
  const layerById = new Map(layers.map((layer) => [layer.id, layer]));

  const add = (
    layerId: string,
    operation: Omit<DrawingOperation, "id" | "index" | "layerId" | "durationMs">,
  ) => {
    const layer = layerById.get(layerId);
    if (!layer) throw new Error("Unknown drawing-process layer: " + layerId);
    const index = operations.length;
    const next: DrawingOperation = {
      ...operation,
      id: "op-" + String(index + 1).padStart(4, "0"),
      index,
      layerId,
      durationMs: durationFor(operation.kind),
    };
    operations.push(next);
    layer.operationIds.push(next.id);
  };

  // 1. Establish the sheet surface and technical border.
  add("sheet-foundation", {
    kind: "draw-sheet-frame",
    x: 22, y: 22, width: 1356, height: 946,
    fill: "#ffffff", stroke: "#0f172a", strokeWidth: 2.4,
  });
  add("sheet-foundation", {
    kind: "draw-sheet-frame",
    x: 29, y: 29, width: 1342, height: 932,
    fill: "none", stroke: "#0f172a", strokeWidth: 1,
  });

  // 2. Establish the road/geographic context first. No original satellite image
  // is placed in the animation; the source is interpreted and the vectors are drawn.
  for (const road of scene.tracedRoads) {
    if (road.points.length < 2) continue;
    add("road-network", {
      kind: "draw-road",
      targetObjectId: road.id,
      points: road.points.map((point) => ({ x: point.x, y: point.y })),
      stroke: "#94a3b8",
      strokeWidth: 2.1,
      text: road.name,
    });
    add("road-network", {
      kind: "draw-label",
      targetObjectId: road.id,
      x: road.labelPos.x,
      y: road.labelPos.y,
      text: road.name,
      fill: "#475569",
      fontSize: 12,
      rotation: road.labelAngle,
    });
  }

  // 3. Draw the cable alignment as a distinct, high-visibility engineering layer.
  if (scene.corridorPoints.length >= 2) {
    add("cable-route", {
      kind: "draw-route",
      points: scene.corridorPoints.map((point) => ({ x: point.x, y: point.y })),
      stroke: "#eab308",
      strokeWidth: 5.5,
      fill: "none",
      text: "Fibre cable route",
    });
  }

  const addObjectSymbol = (object: SceneObject, layerId: string) => {
    if (typeof object.anchorX === "number" && typeof object.anchorY === "number") {
      add(layerId, {
        kind: "draw-leader",
        targetObjectId: object.id,
        points: [
          { x: object.anchorX, y: object.anchorY },
          { x: object.x, y: object.y },
        ],
        stroke: object.type === "landmark" ? "#16a34a" : "#64748b",
        strokeWidth: 1.35,
      });
    }
    const symbol = symbolForObject(object);
    add(layerId, {
      kind: "draw-symbol",
      targetObjectId: object.id,
      targetObjectType: object.type,
      x: object.x,
      y: object.y,
      radius: symbol.radius,
      fill: symbol.fill,
      stroke: symbol.stroke,
      strokeWidth: 1.8,
      rotation: object.rotation,
      symbolKind: object.symbolKind,
    });
  };

  // 4. Network assets are placed after the route has been established.
  for (const object of scene.objects.filter((item) => item.type !== "landmark")) {
    addObjectSymbol(object, "infrastructure");
  }

  // 5. Landmarks are added as navigation cues, not as invented route geometry.
  for (const object of scene.objects.filter((item) => item.type === "landmark")) {
    addObjectSymbol(object, "landmarks");
  }

  // 6. All labels are a separate drawing pass, matching professional CAD layer practice.
  for (const object of scene.objects) {
    add("labels-annotations", {
      kind: "draw-label",
      targetObjectId: object.id,
      targetObjectType: object.type,
      x: object.x + (object.type === "landmark" ? 11 : 10),
      y: object.y - 8,
      text: labelForObject(object),
      fill: object.type === "landmark" ? "#166534" : "#0f172a",
      fontSize: object.type === "landmark" ? 11 : 12,
    });
    if (object.chainage > 0) {
      add("labels-annotations", {
        kind: "draw-annotation",
        targetObjectId: object.id,
        x: object.x,
        y: object.y + 14,
        text: "CH " + object.chainage.toFixed(0) + " m",
        fill: "#475569",
        fontSize: 9,
      });
    }
  }

  if (scene.matchIn) {
    add("labels-annotations", {
      kind: "draw-annotation", x: 48, y: 115,
      text: "MATCH IN: " + scene.matchIn, fill: "#334155", fontSize: 11,
    });
  }
  if (scene.matchOut) {
    add("labels-annotations", {
      kind: "draw-annotation", x: 1140, y: 115,
      text: "MATCH OUT: " + scene.matchOut, fill: "#334155", fontSize: 11,
    });
  }

  // 7. Finish with sheet identity and drawing metadata.
  add("sheet-information", {
    kind: "draw-annotation",
    x: 48, y: 54,
    text: (pkg.meta.fibreCode || "PROJECT") + " · STRIP " + sheetGroup,
    fill: "#334155", fontSize: 12,
  });
  add("sheet-information", {
    kind: "draw-sheet-frame",
    x: 48, y: 845, width: 1304, height: 88,
    fill: "#f8fafc", stroke: "#0f172a", strokeWidth: 1,
  });
  add("sheet-information", {
    kind: "draw-annotation",
    x: 66, y: 875,
    text: pkg.meta.projectTitle || pkg.meta.fibreCode || "Fibre optic route drawing",
    fill: "#0f172a", fontSize: 17,
  });
  add("sheet-information", {
    kind: "draw-annotation",
    x: 66, y: 901,
    text: (pkg.meta.region || "Region not specified") + " · Sheet " + (options.sheetNumber ?? (4 + sheetGroup)),
    fill: "#475569", fontSize: 11,
  });

  const sheetNumber = options.sheetNumber ?? (4 + sheetGroup);
  const revision = (pkg.updatedAt || "initial").replace(/[^a-zA-Z0-9]/g, "").slice(0, 16) || "initial";
  const traceId = options.traceId ?? pkg.id + "-drawing-process-" + sheetGroup + "-" + revision;
  return {
    id: traceId,
    sheetGroup,
    sheetNumber,
    sheetTitle: "Strip Map " + sheetGroup + " — " + (pkg.meta.projectTitle || pkg.meta.fibreCode),
    viewBox: { width: 1400, height: 990 },
    compilerVersion: DRAWING_PROCESS_COMPILER_VERSION,
    sourcePackageUpdatedAt: pkg.updatedAt || "",
    origin: options.origin ?? "compiler_reconstruction",
    approvalStatus: "candidate",
    layers,
    operations,
    sourceArtifactIds: [],
    sourceVisualAssetIds: [],
    createdAt: options.createdAt ?? new Date().toISOString(),
  };
}

export function summariseDrawingProcess(
  trace: DrawingProcessTrace,
  gestureEvents: DrawingGestureEvent[] = [],
) {
  return {
    id: trace.id,
    sheetGroup: trace.sheetGroup,
    sheetNumber: trace.sheetNumber,
    sheetTitle: trace.sheetTitle,
    compilerVersion: trace.compilerVersion,
    origin: trace.origin,
    approvalStatus: trace.approvalStatus,
    layers: trace.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      order: layer.order,
      description: layer.description,
      operationCount: layer.operationIds.length,
    })),
    operations: trace.operations.map((operation) => ({
      index: operation.index,
      layerId: operation.layerId,
      kind: operation.kind,
      targetObjectId: operation.targetObjectId,
      targetObjectType: operation.targetObjectType,
      symbolKind: operation.symbolKind,
      text: operation.text,
    })),
    engineerRecordedActions: gestureEvents
      .filter((event) => event.sheetGroup === trace.sheetGroup)
      .sort((a, b) => a.sequence - b.sequence)
      .map((event) => ({
        sequence: event.sequence,
        action: event.kind,
        objectType: event.objectType,
        symbolKind: event.symbolKind,
        label: event.label,
        hasPositionChange: event.toX !== undefined || event.toY !== undefined,
        hasRoadGeometry: Boolean(event.points?.length),
      })),
  };
}
