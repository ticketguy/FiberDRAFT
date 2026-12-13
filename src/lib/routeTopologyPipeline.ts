export type RouteTopologySplit = "train" | "validation" | "test";
export interface RouteTopologyRow {
  messages: Array<{ role: string; content: string | Array<Record<string, unknown>> }>;
  metadata: Record<string, any>;
  [key: string]: any;
}
export interface SourceEvidenceAudit {
  schema: string;
  model_target_fields: {
    nodeDesigns: Array<{ site_id: string | null; present_in_source: boolean }>;
    routeUpdates: Array<Record<string, any>>;
    intermediateSites: { present_in_source: boolean };
  };
  derived_qa_excluded_from_model: Record<string, any>;
  complete: boolean;
}
export interface PreparedRouteTopologyDataset {
  splits: Record<RouteTopologySplit, RouteTopologyRow[]>;
  audit: Array<{ pair_id: string; project_id: string; split: RouteTopologySplit; complete: boolean; audit: SourceEvidenceAudit }>;
  manifest: Record<string, any>;
  errors: string[];
}
const SITE_ID_RE = /\b(?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?\b/gi;
const PAIR_RE = /\b((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\s*(TO|->|→)\s*((?:IMO|AN|DL|IM|T)\s*[-:]?\s*\d+[A-Z]?)\b/gi;
export function normalizeSiteId(value: string): string {
  return value.replace(/\s+/g, "").toUpperCase().replace(/[:\-]/g, "");
}
export function extractSiteIds(value: unknown): string[] {
  if (typeof value !== "string") return [];
  return [...value.matchAll(SITE_ID_RE)].map((match) => normalizeSiteId(match[0]));
}
function firstValue(record: Record<string, any>, ...keys: string[]): any {
  for (const key of keys) if (record[key] !== undefined && record[key] !== null && record[key] !== "") return record[key];
  return undefined;
}
function fragmentText(fragment: any): string {
  if (typeof fragment === "string") return fragment.trim();
  if (!fragment || typeof fragment !== "object" || Array.isArray(fragment)) return "";
  const parts: string[] = [];
  for (const key of ["text", "content", "value", "label", "name", "shape_text", "route", "route_name", "routeName", "display_text"]) {
    const value = fragment[key];
    if (["string", "number"].includes(typeof value) && String(value).trim()) parts.push(String(value).trim());
  }
  for (const key of ["text_runs", "runs", "cells", "children"]) {
    if (Array.isArray(fragment[key])) for (const item of fragment[key]) {
      const nested = fragmentText(item);
      if (nested) parts.push(nested);
    }
  }
  return [...new Set(parts)].join(" | ");
}
function normalizeSchedule(schedule: any, index: number): Record<string, any> {
  if (!schedule || typeof schedule !== "object" || Array.isArray(schedule)) {
    return { schedule_index: index, source_status: "invalid_schedule_record", raw_record: schedule };
  }
  const drawing = firstValue(schedule, "drawing", "source_file", "sourceFile", "filename");
  const routeName = firstValue(schedule, "route_name", "routeName", "route", "road_name");
  const scheduledLength = firstValue(schedule, "scheduled_length_m", "scheduledLengthM", "schedule_length_m", "scheduledLength");
  let fragments: any = [];
  for (const key of ["text", "texts", "text_fragments", "textFragments", "fragments", "rows", "schedule_rows", "scheduleRows"]) {
    if (schedule[key] !== undefined && schedule[key] !== null) { fragments = schedule[key]; break; }
  }
  if (typeof fragments === "string" || (fragments && typeof fragments === "object" && !Array.isArray(fragments))) fragments = [fragments];
  if (!Array.isArray(fragments)) fragments = [];
  const directedPairs: any[] = [], orderedSequences: any[] = [], textFragments: any[] = [], orderedIds: any[] = [], mentions: any[] = [];
  fragments.forEach((fragment: any, fragmentIndex: number) => {
    const text = fragmentText(fragment);
    if (!text) return;
    const ids = extractSiteIds(text);
    const metadata: Record<string, any> = {};
    if (fragment && typeof fragment === "object") {
      for (const key of ["shape_id", "shapeId", "shape_name", "shapeName", "page", "row", "row_index", "sequence", "source_id"]) {
        if (fragment[key] !== undefined && fragment[key] !== null) metadata[key] = fragment[key];
      }
    }
    textFragments.push({ text_index: fragmentIndex, source_text: text, site_ids_in_source_order: ids, source_record_metadata: metadata });
    ids.forEach((siteId, siteIndex) => orderedIds.push({ site_id: siteId, text_index: fragmentIndex, site_index_in_fragment: siteIndex, source_text: text }));
    if (ids.length) mentions.push({ text_index: fragmentIndex, site_ids_in_source_order: ids, source_text: text });
    for (const match of text.matchAll(PAIR_RE)) directedPairs.push({
      a_end_site_id: normalizeSiteId(match[1]), b_end_site_id: normalizeSiteId(match[3]),
      direction_basis: "explicit_TO_or_arrow_in_source_text", text_index: fragmentIndex, source_text: text,
    });
    if (fragment && typeof fragment === "object") {
      const rowA = firstValue(fragment, "a_end_site_id", "aEndSiteId", "aEnd", "a_end", "from_site_id", "fromSiteId", "site_a");
      const rowB = firstValue(fragment, "b_end_site_id", "bEndSiteId", "bEnd", "b_end", "to_site_id", "toSiteId", "site_b");
      if (rowA !== undefined && rowB !== undefined) directedPairs.push({
        a_end_site_id: normalizeSiteId(String(rowA)), b_end_site_id: normalizeSiteId(String(rowB)),
        direction_basis: "explicit_structured_schedule_row_fields", text_index: fragmentIndex, source_text: text,
      });
    }
    if (ids.length >= 2 && /(?:→|->|–|—|−)/.test(text)) orderedSequences.push({
      site_ids_in_source_order: ids, direction_status: "source_text_order_requires_schedule_confirmation",
      text_index: fragmentIndex, source_text: text,
    });
  });
  const adjacentCandidates = orderedIds.slice(1).flatMap((right: any, index: number) => {
    const left = orderedIds[index];
    return left.site_id === right.site_id ? [] : [{
      first_site_id: left.site_id, next_site_id: right.site_id, direction_status: "source_appearance_order_only",
      first_text_index: left.text_index, next_text_index: right.text_index,
    }];
  });
  return {
    schedule_index: index, drawing: drawing ?? null, route_name_field: routeName ?? null,
    scheduled_length_field_m: scheduledLength ?? null, source_status: "parsed_text_evidence",
    text_fragments_in_source_order: textFragments, site_id_mentions: mentions,
    site_ids_in_source_appearance_order: orderedIds.map((item: any) => item.site_id),
    adjacent_site_pair_candidates: adjacentCandidates, explicit_directed_pairs: directedPairs,
    ordered_multi_site_sequences: orderedSequences,
  };
}
function normalizeAlignment(record: any, index: number, origin: string): Record<string, any> {
  if (!record || typeof record !== "object" || Array.isArray(record)) return {
    alignment_index: index, evidence_origin: origin, association_status: "invalid_alignment_record", raw_record: record,
  };
  const name = firstValue(record, "alignment", "name", "endpoint_name", "feature_name", "placemark");
  const sourceFile = firstValue(record, "source_file", "sourceFile", "source", "filename", "file_name", "source_filename", "sourceFileName", "path", "document");
  let aEnd = firstValue(record, "a_end_site_id", "aEndSiteId", "a_end", "start_site_id", "startSiteId", "from_site_id");
  let bEnd = firstValue(record, "b_end_site_id", "bEndSiteId", "b_end", "end_site_id", "endSiteId", "to_site_id");
  const nested = record.endpoint;
  if (nested && typeof nested === "object") {
    aEnd = aEnd ?? firstValue(nested, "aEnd", "a_end", "aEndSiteId", "start", "start_site_id", "from");
    bEnd = bEnd ?? firstValue(nested, "bEnd", "b_end", "bEndSiteId", "end", "end_site_id", "to");
  } else if (typeof nested === "string") {
    const match = [...nested.matchAll(PAIR_RE)][0];
    if (match) { aEnd = aEnd ?? match[1]; bEnd = bEnd ?? match[3]; }
  }
  const explicitPair = aEnd !== undefined && bEnd !== undefined
    ? { a_end_site_id: normalizeSiteId(String(aEnd)), b_end_site_id: normalizeSiteId(String(bEnd)) } : null;
  const measurements: Record<string, number> = {};
  for (const [key, value] of Object.entries(record)) {
    const normalKey = key.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (typeof value === "number" && (normalKey.includes("length") || normalKey.includes("distance")) &&
      (normalKey.includes("geodesic") || normalKey.includes("measured") || normalKey.includes("meter") || ["lengthm", "distance"].includes(normalKey))) measurements[key] = value;
  }
  const result: Record<string, any> = {
    alignment_index: index, evidence_origin: origin, name: name !== undefined ? String(name) : null,
    source_file: sourceFile !== undefined ? String(sourceFile) : null, explicit_endpoint_pair: explicitPair,
    association_status: explicitPair ? "explicit_endpoint_pair_in_source" : "unresolved_no_explicit_endpoint_pair",
  };
  if (Object.keys(measurements).length) result.source_measurements = measurements;
  const retained: Record<string, any> = {};
  for (const key of ["type", "description", "folder", "placemark", "endpoint", "feature_id", "featureId", "geometry_type", "length_unit"]) {
    if (record[key] !== undefined) retained[key] = record[key];
  }
  if (Object.keys(retained).length) result.additional_source_metadata = retained;
  return result;
}
export function normalizeRouteEvidence(promptPayload: Record<string, any>): Record<string, any> {
  const source = promptPayload.source_evidence && typeof promptPayload.source_evidence === "object" ? promptPayload.source_evidence : {};
  const schedulesRaw = Array.isArray(source.visio_route_schedules) ? source.visio_route_schedules : [];
  const schedules = schedulesRaw.map(normalizeSchedule);
  const alignmentsRaw: Array<{ record: any; origin: string }> = [];
  if (Array.isArray(promptPayload.alignment_source_evidence)) promptPayload.alignment_source_evidence.forEach((record: any) => alignmentsRaw.push({ record, origin: "alignment_source_evidence" }));
  const geo = source.geographic_sources && typeof source.geographic_sources === "object" ? source.geographic_sources : {};
  if (Array.isArray(geo.alignments)) geo.alignments.forEach((record: any) => alignmentsRaw.push({ record, origin: "geographic_sources.alignments" }));

  // An engineer-reviewed association is a separate, attributable evidence overlay.
  // It may resolve an endpoint relationship, but never mutates the original KMZ/KML record.
  const reviewedAssociations = Array.isArray(promptPayload.reviewed_alignment_associations)
    ? promptPayload.reviewed_alignment_associations
    : [];
  for (const association of reviewedAssociations) {
    if (
      association?.review_status !== "approved" ||
      !String(association?.reviewer ?? "").trim() ||
      !String(association?.reviewed_at ?? "").trim() ||
      !String(association?.alignment ?? "").trim() ||
      !String(association?.source_file ?? "").trim() ||
      !association?.endpoint?.aEnd ||
      !association?.endpoint?.bEnd
    ) continue;
    alignmentsRaw.push({
      record: {
        name: association.alignment,
        source_file: association.source_file,
        endpoint: association.endpoint,
        review_status: association.review_status,
        reviewer: association.reviewer,
        reviewed_at: association.reviewed_at,
        review_note: association.review_note,
      },
      origin: "engineer_reviewed_source_association",
    });
  }

  const alignments: any[] = [];
  const seen = new Set<string>();
  alignmentsRaw.forEach(({ record, origin }, index) => {
    const normalized = normalizeAlignment(record, index, origin);
    const key = JSON.stringify([String(normalized.name ?? "").toLowerCase(), String(normalized.source_file ?? "").toLowerCase(), normalized.explicit_endpoint_pair ?? ""]);
    if (seen.has(key)) return;
    seen.add(key);
    alignments.push(normalized);
  });
  const scheduleIds = schedules.flatMap((schedule: any) => schedule.site_ids_in_source_appearance_order);
  const geoIds = Array.isArray(geo.named_site_ids) ? geo.named_site_ids.map((value: any) => normalizeSiteId(String(value))) : [];
  const uniqueScheduleIds = [...new Set(scheduleIds)], uniqueGeoIds = [...new Set(geoIds)];
  return {
    schema: "fibredraft.normalized_route_evidence.v2", source_only: true, project_id: promptPayload.project_id ?? null,
    visio_schedules: schedules, geographic_alignments: alignments,
    geographic_measurement_evidence: alignments.flatMap((alignment) => alignment.source_measurements ? [{
      alignment_name: alignment.name, source_file: alignment.source_file, measurements: alignment.source_measurements,
    }] : []),
    site_id_coverage: {
      visio_site_ids_in_first_appearance_order: uniqueScheduleIds, geographic_named_site_ids: uniqueGeoIds,
      schedule_ids_not_named_in_geographic_sources: uniqueScheduleIds.filter((id) => !uniqueGeoIds.includes(id)),
    },
    association_policy: "Only an endpoint pair explicitly present in source evidence is established. Adjacent mentions and text-order sequences are candidate evidence only; they must not be promoted to directed A-end/B-end associations without schedule confirmation or a separately approved engineering review record.",
  };
}
function* walkSourceValues(value: any): Generator<any> {
  if (Array.isArray(value)) for (const item of value) yield* walkSourceValues(item);
  else if (value && typeof value === "object") for (const item of Object.values(value)) yield* walkSourceValues(item);
  else yield value;
}
function siteIdFromTarget(value: any): string | null {
  if (value && typeof value === "object") value = value.nodeId || value.siteId || value.site_id || value.node_id || value.id;
  return value === undefined || value === null ? null : normalizeSiteId(String(value));
}
export function auditTargetEvidence(promptPayload: Record<string, any>, target: Record<string, any>): SourceEvidenceAudit {
  const sourceValues = [...walkSourceValues(promptPayload)];
  const sourceStrings = sourceValues.filter((value) => typeof value === "string") as string[];
  const sourceText = sourceStrings.join("\n").toLowerCase();
  const numericTokens = new Set<number>();
  for (const value of sourceValues) {
    if (typeof value === "number" && Number.isFinite(value)) numericTokens.add(value);
    else if (typeof value === "string") for (const token of value.matchAll(/(?<![A-Za-z])\d[\d,]*(?:\.\d+)?/g)) {
      const parsed = Number(token[0].replace(/,/g, ""));
      if (Number.isFinite(parsed)) numericTokens.add(parsed);
    }
  }
  const normalized = normalizeRouteEvidence(promptPayload);
  const directPairs = new Set<string>(), orderedPairs = new Set<string>();
  for (const schedule of normalized.visio_schedules) {
    for (const pair of schedule.explicit_directed_pairs) directPairs.add(pair.a_end_site_id + "→" + pair.b_end_site_id);
    for (const pair of schedule.adjacent_site_pair_candidates) orderedPairs.add(pair.first_site_id + "→" + pair.next_site_id);
  }
  const byKey = new Map<string, any[]>();
  for (const alignment of normalized.geographic_alignments) {
    const key = String(alignment.name ?? "").trim().toLowerCase() + "|" + String(alignment.source_file ?? "").split(/[\\/]/).pop()?.toLowerCase();
    byKey.set(key, [...(byKey.get(key) ?? []), alignment]);
    if (alignment.explicit_endpoint_pair) directPairs.add(alignment.explicit_endpoint_pair.a_end_site_id + "→" + alignment.explicit_endpoint_pair.b_end_site_id);
  }
  const reviewedScheduleAssociations = Array.isArray(promptPayload.reviewed_schedule_associations)
    ? promptPayload.reviewed_schedule_associations
    : [];
  for (const association of reviewedScheduleAssociations) {
    if (
      association?.review_status === "approved" &&
      String(association?.reviewer ?? "").trim() &&
      String(association?.reviewed_at ?? "").trim() &&
      String(association?.source_file ?? "").trim() &&
      String(association?.source_ref ?? "").trim() &&
      association?.a_end_site_id &&
      association?.b_end_site_id
    ) {
      directPairs.add(
        normalizeSiteId(String(association.a_end_site_id)) + "→" +
        normalizeSiteId(String(association.b_end_site_id))
      );
    }
  }
  const nodeRows = Array.isArray(target.nodeDesigns) ? target.nodeDesigns : [];
  const nodeResults = nodeRows.map((node: any) => {
    const siteId = siteIdFromTarget(node);
    return { site_id: siteId, present_in_source: Boolean(siteId && sourceText.includes(siteId.toLowerCase())) };
  });
  const routeResults = (Array.isArray(target.routeUpdates) ? target.routeUpdates : []).flatMap((route: any, index: number) => {
    if (!route || typeof route !== "object") return [];
    const aEnd = siteIdFromTarget(route.aEndSiteId ?? route.a_end_site_id);
    const bEnd = siteIdFromTarget(route.bEndSiteId ?? route.b_end_site_id);
    const routeName = route.routeName ?? route.route_name;
    const refs = Array.isArray(route.roadAlignmentRefs ?? route.road_alignment_refs) ? route.roadAlignmentRefs ?? route.road_alignment_refs : [];
    const refResults = refs.flatMap((ref: any) => {
      if (!ref || typeof ref !== "object") return [];
      const name = ref.name ?? ref.alignment;
      const sourceFile = ref.source_file ?? ref.sourceFile ?? ref.source ?? ref.filename;
      const filename = sourceFile ? String(sourceFile).split(/[\\/]/).pop()?.toLowerCase() ?? "" : "";
      const candidates = byKey.get(String(name ?? "").trim().toLowerCase() + "|" + filename) ?? [];
      const reviewedCandidates = candidates.filter((item) => item.evidence_origin === "engineer_reviewed_source_association");
      // A signed-off engineer overlay resolves a missing or conflicting source-native
      // association without altering the original KMZ/KML alignment record.
      const associationEvidence = reviewedCandidates.length ? reviewedCandidates : candidates;
      const pairs = [...new Map(associationEvidence.filter((item) => item.explicit_endpoint_pair).map((item) => {
        const pair = item.explicit_endpoint_pair;
        return [pair.a_end_site_id + "→" + pair.b_end_site_id, pair] as const;
      })).values()];
      const exact = pairs.length === 1 && pairs[0].a_end_site_id === aEnd && pairs[0].b_end_site_id === bEnd;
      const reviewedExact = exact && reviewedCandidates.length > 0;
      return [{
        name: name ?? null, name_present: Boolean(name && sourceText.includes(String(name).toLowerCase())),
        source_file: sourceFile ?? null, source_file_present: Boolean(sourceFile && sourceText.includes(filename)),
        endpoint_pair_in_source: pairs.length === 1 ? pairs[0] : null, candidate_endpoint_pairs: pairs,
        association_candidate_count: candidates.length, association_conflict: pairs.length > 1,
        association_exact_for_route: exact,
        association_status: reviewedExact ? "engineer_reviewed_pair_matches_route" : exact ? "explicit_pair_matches_route" : "unresolved_or_mismatched_endpoint_pair",
      }];
    });
    const scheduledLength = route.scheduledLengthM ?? route.scheduled_length_m;
    const lengthPresent = scheduledLength !== undefined && scheduledLength !== null &&
      Number.isFinite(Number(scheduledLength)) && numericTokens.has(Number(scheduledLength));
    const direct = directPairs.has(aEnd + "→" + bEnd), ordered = orderedPairs.has(aEnd + "→" + bEnd);
    return [{
      sequence: route.sequence ?? index + 1, endpoints: [aEnd, bEnd],
      directed_pair_present: direct, ordered_pair_candidate_present: ordered,
      endpoint_evidence_status: direct ? "explicit_direction" : ordered ? "source_order_candidate_requires_confirmation" : "not_found",
      route_name: routeName ?? null, route_name_present: Boolean(routeName && sourceText.includes(String(routeName).toLowerCase())),
      alignment_refs: refResults, scheduled_length_m: scheduledLength ?? null, scheduled_length_present: lengthPresent,
    }];
  });
  return {
    schema: "fibredraft.target_source_support_audit.v1",
    model_target_fields: {
      nodeDesigns: nodeResults, routeUpdates: routeResults,
      intermediateSites: { present_in_source: nodeResults.every((row) => row.present_in_source) },
    },
    derived_qa_excluded_from_model: {
      length_review_flags: true, geodesic_lengths: true, scheduled_geographic_length_deltas: true,
      length_discrepancy_observations: true, qualitative_source_reasoning_observations: false,
      reason: "Geographic measurement values and their threshold decisions require deterministic calculations. Qualitative findings about source order, alignment provenance, missing IDs or conflicting versions may remain model-supervised when their supporting evidence is present.",
    },
    complete: nodeResults.every((row) => row.present_in_source) && routeResults.every((row) =>
      row.directed_pair_present &&
      (row.route_name === null || row.route_name_present) &&
      row.alignment_refs.every((ref: any) => ref.name_present && ref.source_file_present && ref.association_exact_for_route) &&
      (row.scheduled_length_m === null || row.scheduled_length_present)
    ),
  };
}
function targetErrors(target: Record<string, any>, pairId: string): string[] {
  const errors: string[] = [], nodes = target.nodeDesigns, routes = target.routeUpdates, intermediates = target.intermediateSites;
  if (!Array.isArray(nodes) || !nodes.length) return [pairId + ": nodeDesigns must be a non-empty list."];
  if (!Array.isArray(routes) || !routes.length) return [pairId + ": routeUpdates must be a non-empty list."];
  const nodeIds = nodes.map(siteIdFromTarget);
  if (nodeIds.some((id) => !id)) errors.push(pairId + ": one or more nodeDesigns have no site ID.");
  if (new Set(nodeIds).size !== nodeIds.length) errors.push(pairId + ": duplicate site IDs in nodeDesigns.");
  nodes.forEach((node: any, index: number) => {
    if (!node || typeof node !== "object") { errors.push(pairId + ": nodeDesigns[" + index + "] must be an object."); return; }
    const expectedRole = index === 0 ? "origin" : index === nodes.length - 1 ? "destination" : "intermediate";
    const role = String(node.routeRole ?? node.route_role ?? "").toLowerCase();
    if (node.sequence !== index + 1) errors.push(pairId + ": node " + nodeIds[index] + " sequence is " + JSON.stringify(node.sequence) + "; expected " + (index + 1) + ".");
    if (role !== expectedRole) errors.push(pairId + ": node " + nodeIds[index] + " role is '" + role + "'; expected '" + expectedRole + "'.");
  });
  const expectedIntermediate = nodeIds.slice(1, -1);
  if (!Array.isArray(intermediates)) errors.push(pairId + ": intermediateSites must be a list.");
  else {
    const actual = intermediates.map(siteIdFromTarget);
    if (JSON.stringify(actual) !== JSON.stringify(expectedIntermediate)) errors.push(pairId + ": intermediateSites " + JSON.stringify(actual) + " do not equal ordered chain intermediates " + JSON.stringify(expectedIntermediate) + ".");
  }
  const seen = new Set<number>();
  routes.forEach((route: any, index: number) => {
    if (!route || typeof route !== "object") { errors.push(pairId + ": routeUpdates[" + index + "] must be an object."); return; }
    const sequence = route.sequence;
    if (!Number.isInteger(sequence) || sequence < 1 || sequence >= nodeIds.length) {
      errors.push(pairId + ": routeUpdates[" + index + "] has invalid sequence " + JSON.stringify(sequence) + "."); return;
    }
    if (seen.has(sequence)) errors.push(pairId + ": duplicate route sequence " + sequence + ".");
    seen.add(sequence);
    const a = siteIdFromTarget(route.aEndSiteId ?? route.a_end_site_id);
    const b = siteIdFromTarget(route.bEndSiteId ?? route.b_end_site_id);
    if (a !== nodeIds[sequence - 1] || b !== nodeIds[sequence]) errors.push(pairId + ": route sequence " + sequence + " has endpoints " + a + "->" + b + "; expected " + nodeIds[sequence - 1] + "->" + nodeIds[sequence] + ".");
    const refs = route.roadAlignmentRefs ?? route.road_alignment_refs;
    if (!Array.isArray(refs) || !refs.length) errors.push(pairId + ": route sequence " + sequence + " has no alignment reference.");
    else refs.forEach((ref: any, refIndex: number) => {
      if (!ref || typeof ref !== "object") { errors.push(pairId + ": route sequence " + sequence + " alignment ref " + refIndex + " must be an object."); return; }
      const name = ref.name ?? ref.alignment, source = ref.source_file ?? ref.sourceFile ?? ref.source ?? ref.filename;
      if (!name || !source) errors.push(pairId + ": route sequence " + sequence + " alignment reference must preserve both name and source file.");
    });
    const length = route.scheduledLengthM ?? route.scheduled_length_m;
    if (length === undefined || length === null) errors.push(pairId + ": route sequence " + sequence + " is missing its Visio scheduled length.");
    else if (!Number.isFinite(Number(length)) || Number(length) <= 0) errors.push(pairId + ": route sequence " + sequence + " scheduled length must be positive numeric.");
  });
  const variant = pairId.split("-").at(-1) ?? "";
  let expected: number[] | null = null;
  if (variant === "full_topology") expected = Array.from({ length: nodeIds.length - 1 }, (_, index) => index + 1);
  else {
    const segment = /^segment_(\d+)$/.exec(variant);
    if (segment) expected = [Number(segment[1])];
  }
  if (expected && JSON.stringify([...seen].sort((a,b)=>a-b)) !== JSON.stringify(expected)) errors.push(pairId + ": route sequences do not match required sequence set " + JSON.stringify(expected) + ".");
  if (target.engineeringObservations !== undefined && !Array.isArray(target.engineeringObservations)) errors.push(pairId + ": engineeringObservations must be a list when supplied.");
  return errors;
}
function separateDeterministicQa(target: Record<string, any>): Record<string, any> {
  const qa: Record<string, any> = {};
  if (Array.isArray(target.engineeringObservations)) {
    const reasoning: any[] = [], measured: any[] = [];
    const terms = ["scheduled/geographic", "geographic/scheduled", "geodesic", "scheduled length", "geographic length", "length difference", "length discrepancy", "distance discrepancy", "measured length", "route length delta"];
    for (const observation of target.engineeringObservations) {
      (terms.some((term) => String(observation).toLowerCase().includes(term)) ? measured : reasoning).push(observation);
    }
    if (reasoning.length) target.engineeringObservations = reasoning; else delete target.engineeringObservations;
    if (measured.length) qa.engineeringObservations = measured;
  } else if (target.engineeringObservations !== undefined) { qa.invalid_engineeringObservations = target.engineeringObservations; delete target.engineeringObservations; }
  const routeQa: any[] = [];
  if (Array.isArray(target.routeUpdates)) target.routeUpdates.forEach((route: any, index: number) => {
    if (!route || typeof route !== "object") return;
    const fields: Record<string, any> = {};
    for (const key of ["lengthReviewRequired", "length_review_required", "geodesicLengthM", "geodesic_length_m", "geographicLengthM", "geographic_length_m", "lengthDifferenceM", "length_difference_m", "lengthDifferencePercent", "length_difference_percent", "qaStatus", "qa_status"]) {
      if (Object.prototype.hasOwnProperty.call(route, key)) { fields[key] = route[key]; delete route[key]; }
    }
    if (Object.keys(fields).length) routeQa.push({ sequence: route.sequence ?? index + 1, fields });
  });
  if (routeQa.length) qa.route_updates = routeQa;
  return qa;
}
function messageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.filter((block) => block && typeof block === "object" && (block as any).type === "text" && typeof (block as any).text === "string")
      .map((block) => String((block as any).text)).join("\\n");
  }
  return "";
}
function parseMessageObject(content: unknown, pairId: string, role: string): Record<string, any> {
  const text = messageText(content);
  if (!text) throw new Error(pairId + ": " + role + " message must contain JSON text.");
  let value: any;
  try { value = JSON.parse(text); } catch (error) { throw new Error(pairId + ": " + role + " message is invalid JSON: " + (error as Error).message); }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(pairId + ": " + role + " content must be a JSON object.");
  return value;
}
async function digest(text: string): Promise<string> {
  const result = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(result)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
export function parseRouteTopologyJsonl(content: string, label: string): RouteTopologyRow[] {
  const rows: RouteTopologyRow[] = [];
  content.split(/\r?\n/).forEach((raw, index) => {
    if (!raw.trim()) return;
    let value: any;
    try { value = JSON.parse(raw); } catch (error) { throw new Error(label + ", line " + (index + 1) + ": invalid JSON (" + (error as Error).message + ")."); }
    if (!value || typeof value !== "object" || Array.isArray(value) || !Array.isArray(value.messages)) throw new Error(label + ", line " + (index + 1) + ": expected an object containing messages[].");
    rows.push(value);
  });
  if (!rows.length) throw new Error(label + " contains no examples.");
  return rows;
}
function normalizeRow(row: RouteTopologyRow, split: RouteTopologySplit): { row: RouteTopologyRow; audit: SourceEvidenceAudit; errors: string[] } {
  const metadata = row.metadata;
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) throw new Error(split + ": metadata must be an object.");
  const pairId = String(metadata.pair_id ?? ""), projectId = String(metadata.project_id ?? "");
  if (!pairId || !projectId) throw new Error(split + ": every row needs pair_id and project_id.");
  if (row.messages.length !== 2 || row.messages[0]?.role !== "user" || row.messages[1]?.role !== "assistant") throw new Error(pairId + ": expected exactly a user message and assistant target.");
  const prompt = parseMessageObject(row.messages[0].content, pairId, "user");
  const target = JSON.parse(JSON.stringify(parseMessageObject(row.messages[1].content, pairId, "assistant")));
  const audit = auditTargetEvidence(prompt, target);
  const errors = targetErrors(target, pairId);
  const enrichedPrompt = { ...prompt, normalized_route_evidence: normalizeRouteEvidence(prompt) };
  const deterministicQa = separateDeterministicQa(target);
  const nextMetadata: Record<string, any> = {
    ...metadata,
    dataset_version: "route_topology_v3_model_target_v2",
    normalized_evidence_schema: "fibredraft.normalized_route_evidence.v2",
    model_supervision_schema: "route_topology_model_output.v2_no_derived_qa",
    source_evidence_audit: audit,
  };
  if (Object.keys(deterministicQa).length) nextMetadata.deterministic_qa_reference = deterministicQa;
  return {
    row: {
      ...row,
      messages: [
        { role: "user", content: JSON.stringify(enrichedPrompt) },
        { role: "assistant", content: JSON.stringify(target) },
      ],
      metadata: nextMetadata,
    },
    audit, errors,
  };
}
export async function buildRouteTopologyDataset(
  sourceSplits: Record<RouteTopologySplit, RouteTopologyRow[]>,
  options: { requireCompleteEvidence?: boolean } = {},
): Promise<PreparedRouteTopologyDataset> {
  const splits: Record<RouteTopologySplit, RouteTopologyRow[]> = { train: [], validation: [], test: [] };
  const audits: PreparedRouteTopologyDataset["audit"] = [], errors: string[] = [];
  const pairIds = new Set<string>(), projectAssignments = new Map<string, RouteTopologySplit>();
  for (const split of ["train", "validation", "test"] as const) {
    for (const row of sourceSplits[split] ?? []) {
      const pairId = String(row.metadata?.pair_id ?? ""), projectId = String(row.metadata?.project_id ?? "");
      if (!pairId || !projectId) throw new Error(split + ": each row needs metadata.pair_id and metadata.project_id.");
      if (pairIds.has(pairId)) throw new Error("Duplicate pair_id across imported splits: " + pairId);
      pairIds.add(pairId);
      const assigned = projectAssignments.get(projectId);
      if (assigned && assigned !== split) throw new Error("Project leakage: " + projectId + " appears in " + assigned + " and " + split + ".");
      projectAssignments.set(projectId, split);
      const prepared = normalizeRow(row, split);
      errors.push(...prepared.errors);
      splits[split].push(prepared.row);
      audits.push({ pair_id: pairId, project_id: projectId, split, complete: prepared.audit.complete, audit: prepared.audit });
    }
    splits[split].sort((a,b) => String(a.metadata.pair_id).localeCompare(String(b.metadata.pair_id)));
  }
  const incomplete = audits.filter((item) => !item.complete);
  if (errors.length) throw new Error("Engineering target validation failed:\n- " + errors.join("\n- "));
  if (options.requireCompleteEvidence && incomplete.length) throw new Error("Source evidence is incomplete for: " + incomplete.map((item) => item.pair_id + " (" + item.project_id + ")").join(", "));
  const projectGroups = {
    train: [...new Set(splits.train.map((row) => String(row.metadata.project_id)))].sort(),
    validation: [...new Set(splits.validation.map((row) => String(row.metadata.project_id)))].sort(),
    test: [...new Set(splits.test.map((row) => String(row.metadata.project_id)))].sort(),
  };
  const textBySplit = {
    train: splits.train.map((row) => JSON.stringify(row)).join("\n") + (splits.train.length ? "\n" : ""),
    validation: splits.validation.map((row) => JSON.stringify(row)).join("\n") + (splits.validation.length ? "\n" : ""),
    test: splits.test.map((row) => JSON.stringify(row)).join("\n") + (splits.test.length ? "\n" : ""),
  };
  const hashes = {
    train: await digest(textBySplit.train),
    validation: await digest(textBySplit.validation),
    test: await digest(textBySplit.test),
  };
  const manifest = {
    dataset: "FiberDraft Route Topology v3 model-target v2",
    schema: "fibredraft.normalized_route_evidence.v2",
    example_counts: { train: splits.train.length, validation: splits.validation.length, test: splits.test.length },
    project_groups: projectGroups,
    project_assignments: Object.fromEntries(projectAssignments),
    project_leakage_prevented: true,
    engineering_target_validation: "passed",
    source_evidence_normalization: "source_only_no_target_leakage",
    source_evidence_complete_examples: audits.length - incomplete.length,
    source_evidence_incomplete_examples: incomplete.length,
    source_evidence_audit_file: "source_evidence_audit.json",
    split_sha256: hashes,
    model_supervision: {
      scheduled_lengths: "retained_as_visio_source_facts",
      length_review_flags: "removed_for_deterministic_postprocessing",
      geographic_measurement_deltas: "removed_for_deterministic_postprocessing",
      measurement_derived_observations: "removed_for_deterministic_postprocessing",
      qualitative_source_observations: "retained_for_model_supervision",
    },
    policy: {
      does_not_create_or_approve_labels: true,
      does_not_infer_alignment_endpoint_associations: true,
      preserves_original_source_evidence: true,
      preserves_existing_project_splits: true,
      held_out_projects_must_not_be_moved_into_training: true,
    },
  };
  return { splits, audit: audits, manifest, errors };
}
function jsonObject(value: any): Record<string, any> | null {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  const text = messageText(value);
  if (text) { try { const parsed = JSON.parse(text); return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null; } catch { return null; } }
  return null;
}
function hasGeometry(value: any): boolean {
  const forbidden = new Set(["lat", "lon", "latitude", "longitude", "polyline", "coordinates", "utm_easting", "utm_northing", "easting", "northing", "geometry"]);
  if (Array.isArray(value)) return value.some(hasGeometry);
  if (!value || typeof value !== "object") return false;
  return Object.entries(value).some(([key,item]) => forbidden.has(key.toLowerCase()) || hasGeometry(item));
}
function getSiteId(value: any): string | null {
  if (value && typeof value === "object") value = value.nodeId ?? value.siteId ?? value.site_id ?? value.node_id ?? value.id;
  return value === undefined || value === null || !["string","number"].includes(typeof value) ? null : String(value).replace(/\s+/g,"").toUpperCase();
}
function normalizeRole(value: any): string | null {
  if (value === undefined || value === null) return null;
  const key = String(value).replace(/[\s_-]+/g,"").toLowerCase();
  const aliases: Record<string,string> = { origin:"origin", start:"origin", source:"origin", destination:"destination", dest:"destination", end:"destination", intermediate:"intermediate", transit:"intermediate", waypoint:"intermediate" };
  return aliases[key] ?? key;
}
function ratio(n: number,d: number): number { return d ? n/d : 1; }
function normText(value: any): string { return String(value ?? "").replace(/\s+/g," ").trim().toLowerCase(); }
function refsFor(route: Record<string,any>): Set<string> {
  const refs = route.roadAlignmentRefs ?? route.road_alignment_refs;
  if (!Array.isArray(refs)) return new Set();
  return new Set(refs.flatMap((item: any) => {
    if (!item || typeof item !== "object") return [];
    const name = item.name ?? item.alignment ?? item.endpoint_name ?? item.feature_name;
    const source = item.source_file ?? item.sourceFile ?? item.source;
    if (name === undefined && source === undefined) return [];
    return [normText(name) + "|" + (source ? String(source).split(/[\\/]/).pop()?.toLowerCase() ?? "" : "")];
  }));
}
export function scoreRouteTopologyExample(prediction: Record<string,any> | null, gold: Record<string,any>): Record<string,any> {
  prediction = prediction ?? {};
  const goldNodes = Array.isArray(gold.nodeDesigns) ? gold.nodeDesigns.filter((x:any)=>x&&typeof x==="object") : [];
  const predNodes = Array.isArray(prediction.nodeDesigns) ? prediction.nodeDesigns.filter((x:any)=>x&&typeof x==="object") : [];
  const goldIds = goldNodes.map(getSiteId).filter((siteId): siteId is string => siteId !== null), predIds = predNodes.map(getSiteId).filter((siteId): siteId is string => siteId !== null);
  const common = new Set(goldIds.filter((id)=>predIds.includes(id)));
  const nodePrecision = ratio(common.size,new Set(predIds).size), nodeRecall = ratio(common.size,new Set(goldIds).size);
  const nodeOrderExact = JSON.stringify(predIds) === JSON.stringify(goldIds);
  const goldSequence = new Map(goldNodes.map((row:any,index:number)=>[getSiteId(row),row.sequence ?? index+1]));
  const predSequence = new Map(predNodes.map((row:any)=>[getSiteId(row),row.sequence]));
  let seqMatches = 0; for (const [id,sequence] of goldSequence) if (predSequence.get(id) === sequence) seqMatches++;
  const seqAccuracy = ratio(seqMatches,goldNodes.length);
  const goldRoles = new Map(goldNodes.map((row:any)=>[getSiteId(row),normalizeRole(row.routeRole ?? row.route_role ?? row.role)]));
  const predRoles = new Map(predNodes.map((row:any)=>[getSiteId(row),normalizeRole(row.routeRole ?? row.route_role ?? row.role)]));
  let roleMatches = 0; for (const [id,role] of goldRoles) if (predRoles.has(id) && predRoles.get(id) === role) roleMatches++;
  const roleAccuracy = ratio(roleMatches,goldRoles.size);
  const inter = (value:any): string[] => Array.isArray(value) ? value.map(getSiteId).filter((siteId): siteId is string => siteId !== null) : [];
  const goldInter = inter(gold.intermediateSites ?? gold.intermediate_sites), predInter = inter(prediction.intermediateSites ?? prediction.intermediate_sites);
  const interCommon = new Set(goldInter.filter((id:string)=>predInter.includes(id)));
  const interPrecision = ratio(interCommon.size,new Set(predInter).size), interRecall = ratio(interCommon.size,new Set(goldInter).size);
  const interExact = JSON.stringify(predInter) === JSON.stringify(goldInter);
  const routeMap = (value:any) => {
    const map = new Map<number,Record<string,any>>();
    if (Array.isArray(value)) value.forEach((item:any,index:number)=>{
      if (!item || typeof item !== "object") return;
      const sequence = Number.isFinite(Number(item.sequence)) ? Number(item.sequence) : index+1;
      map.set(sequence,item);
    });
    return map;
  };
  const goldRoutes = routeMap(gold.routeUpdates), predRoutes = routeMap(prediction.routeUpdates);
  const routeSeqExact = [...goldRoutes.keys()].every((key)=>predRoutes.has(key)) && [...predRoutes.keys()].every((key)=>goldRoutes.has(key));
  let endpointMatches=0,nameMatches=0,alignmentMatches=0,lengthMatches=0;
  const details:any[] = [];
  for (const [sequence,expected] of goldRoutes) {
    const actual = predRoutes.get(sequence) ?? {};
    const ga = getSiteId(expected.aEndSiteId ?? expected.a_end_site_id), gb = getSiteId(expected.bEndSiteId ?? expected.b_end_site_id);
    const pa = getSiteId(actual.aEndSiteId ?? actual.a_end_site_id), pb = getSiteId(actual.bEndSiteId ?? actual.b_end_site_id);
    const endpointsExact = ga===pa && gb===pb; endpointMatches += Number(endpointsExact);
    const nameExact = normText(expected.routeName ?? expected.route_name)===normText(actual.routeName ?? actual.route_name); nameMatches += Number(nameExact);
    const er=refsFor(expected), ar=refsFor(actual);
    const alignExact=er.size===ar.size && [...er].every((ref)=>ar.has(ref)); alignmentMatches += Number(alignExact);
    const gl=expected.scheduledLengthM ?? expected.scheduled_length_m, pl=actual.scheduledLengthM ?? actual.scheduled_length_m;
    const lengthExact = gl===undefined && pl===undefined || gl!==undefined && pl!==undefined && Number.isFinite(Number(gl)) && Number.isFinite(Number(pl)) && Number(gl)===Number(pl);
    lengthMatches += Number(lengthExact);
    details.push({ sequence, expected_endpoints:[ga,gb], predicted_endpoints:[pa,pb], endpoints_exact:endpointsExact, route_name_exact:nameExact, alignment_refs_exact:alignExact, expected_scheduled_length_m:gl??null, predicted_scheduled_length_m:pl??null, scheduled_length_exact:lengthExact });
  }
  const routeCount=goldRoutes.size, endpointAccuracy=ratio(endpointMatches,routeCount), nameAccuracy=ratio(nameMatches,routeCount), alignmentAccuracy=ratio(alignmentMatches,routeCount), lengthAccuracy=ratio(lengthMatches,routeCount);
  const obs=(value:any)=>new Set(Array.isArray(value)?value.filter((x)=>typeof x==="string"&&x.trim()).map(normText):[]);
  const goldObs=obs(gold.engineeringObservations), predObs=obs(prediction.engineeringObservations);
  const obsCommon=new Set([...goldObs].filter((x)=>predObs.has(x)));
  const observationPrecision=ratio(obsCommon.size,predObs.size), observationRecall=ratio(obsCommon.size,goldObs.size);
  const observationsExact=goldObs.size===predObs.size && [...goldObs].every((x)=>predObs.has(x));
  const geometryViolation=hasGeometry(prediction);
  const shapeValid=Array.isArray(prediction.nodeDesigns)&&Array.isArray(prediction.routeUpdates)&&!geometryViolation;
  const routeCountExact=predRoutes.size===goldRoutes.size;
  const pass=[shapeValid,nodeOrderExact,seqAccuracy===1,roleAccuracy===1,interExact,routeSeqExact,routeCountExact,endpointAccuracy===1,nameAccuracy===1,alignmentAccuracy===1,lengthAccuracy===1].every(Boolean);
  return {
    json_object_present:Object.keys(prediction).length>0, contract_shape_valid:shapeValid, geometry_violation:geometryViolation,
    gold_site_chain:goldIds, predicted_site_chain:predIds, node_identity_precision:nodePrecision, node_identity_recall:nodeRecall,
    node_order_exact:nodeOrderExact, node_sequence_accuracy:seqAccuracy, node_role_accuracy:roleAccuracy,
    gold_intermediate_sites:goldInter, predicted_intermediate_sites:predInter, intermediate_precision:interPrecision,
    intermediate_recall:interRecall, intermediate_sites_exact:interExact, route_segment_count_exact:routeCountExact,
    route_sequences_exact:routeSeqExact, route_endpoint_accuracy:endpointAccuracy, route_name_accuracy:nameAccuracy,
    alignment_reference_accuracy:alignmentAccuracy, scheduled_length_accuracy:lengthAccuracy,
    engineering_observation_precision:observationPrecision, engineering_observation_recall:observationRecall,
    engineering_observations_exact:observationsExact, derived_qa_scored_as_model_output:false,
    route_details:details, model_prediction_pass:pass, engineering_pass:pass,
  };
}
export async function evaluateRouteTopologyPredictions(testRows:RouteTopologyRow[], predictionRows:Array<Record<string,any>>):Promise<Record<string,any>> {
  const goldById=new Map<string,RouteTopologyRow>(), predById=new Map<string,any>();
  for(const row of testRows){const id=String(row.metadata?.pair_id??"");if(id)goldById.set(id,row);}
  for(const row of predictionRows){const id=String(row.pair_id??"");if(id)predById.set(id,row);}
  const results:any[]=[];
  for(const [pairId,goldRow] of goldById){
    const messages=goldRow.messages??[];
    const gold=messages.length?jsonObject(messages[messages.length-1]?.content):null;
    const prompt=messages.length?jsonObject(messages[0]?.content):null;
    if(!gold)throw new Error(pairId+": reference target is not a JSON object.");
    const prediction=predById.get(pairId)?.prediction;
    const metrics=scoreRouteTopologyExample(prediction&&typeof prediction==="object"&&!Array.isArray(prediction)?prediction:null,gold);
    const support=prompt?auditTargetEvidence(prompt,gold):{complete:false,error:"user prompt is not a JSON object"};
    metrics.reference_source_evidence_complete=Boolean(support.complete);
    metrics.engineering_pass=Boolean(metrics.model_prediction_pass&&support.complete);
    results.push({pair_id:pairId,project_id:goldRow.metadata?.project_id,prediction_found:predById.has(pairId),source_evidence_support:support,metrics});
  }
  const keys=["contract_shape_valid","node_order_exact","node_sequence_accuracy","node_role_accuracy","intermediate_sites_exact","route_segment_count_exact","route_sequences_exact","route_endpoint_accuracy","route_name_accuracy","alignment_reference_accuracy","scheduled_length_accuracy","engineering_observation_precision","engineering_observation_recall","engineering_observations_exact"];
  const summary:Record<string,any>={examples:results.length};
  for(const key of keys){
    const values=results.map((item)=>item.metrics[key]);
    summary[key]=typeof values[0]==="boolean"?values.filter(Boolean).length/Math.max(values.length,1):values.reduce((sum,value)=>sum+(Number(value)||0),0)/Math.max(values.length,1);
  }
  summary.engineering_pass_count=results.filter((item)=>item.metrics.engineering_pass).length;
  summary.engineering_pass_rate=ratio(summary.engineering_pass_count,results.length);
  summary.source_evidence_complete_count=results.filter((item)=>item.source_evidence_support.complete).length;
  summary.source_evidence_complete_rate=ratio(summary.source_evidence_complete_count,results.length);
  return {summary,results};
}
