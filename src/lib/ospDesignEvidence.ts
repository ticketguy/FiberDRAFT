import type {
  EngineeringPackage,
  EngineeringRuleEvidenceRef,
  FiberAllocationPlan,
  FiberCoreRange,
  RoadSurfaceSection,
  BoqLineItem,
} from "../types/engineering";

function validateRanges(
  ranges: FiberCoreRange[],
  fiberCount: number,
  label: string,
): string[] {
  const errors: string[] = [];
  if (!Array.isArray(ranges) || ranges.length === 0) {
    return [label + " must include at least one explicit fibre range."];
  }
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  for (const [index, range] of sorted.entries()) {
    if (!Number.isInteger(range.start) || !Number.isInteger(range.end) ||
        range.start < 1 || range.end < range.start || range.end > fiberCount) {
      errors.push(label + " contains an invalid fibre range " + range.start + "-" + range.end + ".");
      continue;
    }
    if (index > 0 && range.start <= sorted[index - 1].end) {
      errors.push(label + " contains overlapping or duplicate fibre ranges.");
    }
  }
  return errors;
}

function isApprovedEvidence(
  evidence: EngineeringRuleEvidenceRef[],
  approvedBy?: string,
  approvedAt?: string,
  note?: string,
): boolean {
  if (evidence.length > 0) {
    return evidence.every((item) =>
      Boolean(item.artifactId.trim() && item.sourceFile.trim() && item.sourceRef.trim() && item.sha256.trim())
    );
  }
  return Boolean(approvedBy?.trim() && approvedAt?.trim() && note?.trim());
}

export function validateFiberAllocationPlan(
  pkg: EngineeringPackage,
  plan: FiberAllocationPlan | undefined,
  approvedFiberCount: number,
): string[] {
  const errors: string[] = [];
  if (!plan) return ["A reviewed site fibre allocation and splice plan is required before optical analysis or BoQ generation."];
  if (plan.status !== "engineer_approved" || !plan.approvedBy?.trim() || !plan.approvedAt?.trim() || !plan.approvalNote?.trim()) {
    errors.push("The exact site fibre allocation and splice plan must be engineer-approved.");
  }
  if (!isApprovedEvidence(plan.sourceEvidence, plan.approvedBy, plan.approvedAt, plan.approvalNote)) {
    errors.push("The fibre allocation plan needs a source artifact reference or a named engineer approval record.");
  }
  if (!Number.isInteger(plan.version) || plan.version < 1) errors.push("Fibre allocation plan version must be a positive integer.");
  const profile = pkg.engineeringRuleProfile;
  if (!profile) {
    errors.push("The current project has no engineering rule profile.");
  } else {
    if (plan.ruleProfileId !== profile.profileId || plan.ruleProfileVersion !== profile.version) {
      errors.push("The fibre/splice plan was reviewed against a different engineering rule-profile revision. Re-review it against the current profile.");
    }
  }
  if (plan.fiberCount !== approvedFiberCount) {
    errors.push("Fibre allocation plan count (" + plan.fiberCount + ") does not match the approved project fibre count (" + approvedFiberCount + ").");
  }
  const siteIds = new Set(pkg.sites.map((site) => site.siteId));
  const routeById = new Map(pkg.routes.map((route) => [route.routeId, route]));
  const routeIds = new Set(routeById.keys());
  const nodeById = new Map(pkg.nodes.map((node) => [node.id, node]));
  const nodeIds = new Set(nodeById.keys());
  const allocationKeys = new Set<string>();

  for (const allocation of plan.allocations) {
    const key = allocation.routeId + "::" + allocation.siteId;
    const route = routeById.get(allocation.routeId);
    if (!route) errors.push("Fibre allocation " + allocation.id + " references an unknown route.");
    else if (!route.routeGeometryId || allocation.routeGeometryId !== route.routeGeometryId) {
      errors.push("Fibre allocation " + allocation.id + " is not bound to the route's current geometry.");
    }
    if (!siteIds.has(allocation.siteId)) errors.push("Fibre allocation " + allocation.id + " references an unknown site.");
    if (allocationKeys.has(key)) errors.push("Duplicate fibre allocation for route/site " + key + ".");
    allocationKeys.add(key);
    errors.push(...validateRanges(allocation.fiberRanges, approvedFiberCount, "Allocation " + allocation.id));
    const site = pkg.sites.find((item) => item.siteId === allocation.siteId);
    if (site && allocation.role === "ODF_TERMINATION" && !site.hasOdf) errors.push("Site " + site.siteId + " has an ODF termination allocation but is not designated as an ODF site.");
    if (!allocation.portLabel.trim()) errors.push("Allocation " + allocation.id + " needs an explicit ODF port/termination label.");
    if (!isApprovedEvidence(allocation.sourceEvidence, plan.approvedBy, plan.approvedAt, plan.approvalNote)) {
      errors.push("Allocation " + allocation.id + " needs its own source reference or the plan's named engineer approval.");
    }
  }

  for (const route of pkg.routes) {
    for (const siteId of [route.aEndSiteId, route.bEndSiteId]) {
      if (!allocationKeys.has(route.routeId + "::" + siteId)) {
        errors.push("Route " + route.routeId + " is missing an explicit fibre allocation at endpoint " + siteId + ".");
      }
    }
    if (!plan.spliceEvents.some((event) => event.routeId === route.routeId)) {
      errors.push("Route " + route.routeId + " has no reviewed splice-event records.");
    }
  }

  const eventIds = new Set<string>();
  for (const event of plan.spliceEvents) {
    if (eventIds.has(event.id)) errors.push("Duplicate splice event ID " + event.id + ".");
    eventIds.add(event.id);
    const route = routeById.get(event.routeId);
    if (!route) errors.push("Splice event " + event.id + " references an unknown route.");
    else if (!route.routeGeometryId || event.routeGeometryId !== route.routeGeometryId) {
      errors.push("Splice event " + event.id + " is not bound to the route's current geometry.");
    }
    if (event.locationType === "ODF_SITE") {
      const odfSite = pkg.sites.find((site) => site.siteId === event.locationId);
      if (!odfSite) errors.push("Splice event " + event.id + " references an unknown ODF site.");
      else if (!odfSite.hasOdf) errors.push("Splice event " + event.id + " references a site that is not designated as an ODF.");
      const siteRanges = plan.allocations
        .filter((allocation) => allocation.routeId === event.routeId && allocation.siteId === event.locationId)
        .flatMap((allocation) => allocation.fiberRanges);
      const siteCoversEvent = event.fiberRanges.every((range) => siteRanges.some((allocated) =>
        range.start >= allocated.start && range.end <= allocated.end
      ));
      if (!siteCoversEvent) errors.push("Splice event " + event.id + " includes cores not allocated to this specific ODF site.");
    }
    if (event.locationType === "JOINT_BOX") {
      const joint = nodeById.get(event.locationId);
      if (!joint) errors.push("Splice event " + event.id + " references an unknown joint-box/chamber node.");
      else {
        if (!joint.isJointBox) errors.push("Splice event " + event.id + " references a chamber not approved as a joint box.");
        if (joint.routeGeometryId !== event.routeGeometryId) errors.push("Splice event " + event.id + " joint box belongs to a different route geometry.");
      }
    }
    errors.push(...validateRanges(event.fiberRanges, approvedFiberCount, "Splice event " + event.id));
    if (!Number.isInteger(event.spliceCount) || event.spliceCount < 0) {
      errors.push("Splice event " + event.id + " needs an explicit non-negative engineer-entered splice count.");
    }
    for (const [field, value] of [["sleeveCount", event.sleeveCount], ["pigtailCount", event.pigtailCount]] as const) {
      if (!Number.isInteger(value) || value < 0) errors.push("Splice event " + event.id + " has an invalid " + field + ".");
    }
    if (!isApprovedEvidence(event.sourceEvidence, plan.approvedBy, plan.approvedAt, plan.approvalNote)) {
      errors.push("Splice event " + event.id + " needs its own source reference or the plan's named engineer approval.");
    }
    const availableRanges = plan.allocations
      .filter((allocation) => allocation.routeId === event.routeId &&
        (event.locationType === "JOINT_BOX" || allocation.siteId === event.locationId))
      .flatMap((allocation) => allocation.fiberRanges);
    const covered = event.fiberRanges.every((eventRange) => availableRanges.some((allocationRange) =>
      eventRange.start >= allocationRange.start && eventRange.end <= allocationRange.end
    ));
    if (!covered) errors.push("Splice event " + event.id + " uses fibre cores not allocated on its route.");
  }

  if (!plan.allocations.length) errors.push("The approved fibre allocation plan has no site allocation rows.");
  if (!plan.spliceEvents.length) errors.push("The approved fibre allocation plan has no splice-event rows.");
  return [...new Set(errors)];
}

export function validateRoadSurfaceSections(
  pkg: EngineeringPackage,
  sections: RoadSurfaceSection[] | undefined,
): string[] {
  const errors: string[] = [];
  if (!sections?.length) return ["Road-surface sections are required before surface reinstatement quantities can be calculated."];
  const byRoute = new Map<string, RoadSurfaceSection[]>();
  for (const section of sections) {
    const route = pkg.routes.find((item) => item.routeId === section.routeId);
    if (!route) {
      errors.push("Surface section " + section.id + " references an unknown route.");
      continue;
    }
    if (!route.routeGeometryId || section.routeGeometryId !== route.routeGeometryId) {
      errors.push("Surface section " + section.id + " is not bound to the route's current geometry.");
    }
    const profile = pkg.engineeringRuleProfile;
    if (!profile || section.ruleProfileId !== profile.profileId || section.ruleProfileVersion !== profile.version) {
      errors.push("Surface section " + section.id + " was approved under a different engineering rule-profile revision. Re-review it against the current profile.");
    }
    if (!Number.isFinite(section.chainageStartMeters) || !Number.isFinite(section.chainageEndMeters) ||
        section.chainageStartMeters < 0 || section.chainageEndMeters <= section.chainageStartMeters) {
      errors.push("Surface section " + section.id + " has invalid chainage boundaries.");
    }
    if (!Number.isFinite(section.reinstatementWidthMm) || section.reinstatementWidthMm <= 0) {
      errors.push("Surface section " + section.id + " needs a measured or engineer-approved reinstatement width.");
    }
    if (!section.specification.trim()) errors.push("Surface section " + section.id + " needs a specification/authority detail.");
    if (section.status !== "engineer_approved" ||
        !isApprovedEvidence(section.sourceEvidence, section.approvedBy, section.approvedAt, section.approvalNote)) {
      errors.push("Surface section " + section.id + " is not source-backed or engineer-approved.");
    }
    byRoute.set(section.routeId, [...(byRoute.get(section.routeId) ?? []), section]);
  }

  for (const route of pkg.routes) {
    const routeSections = (byRoute.get(route.routeId) ?? []).slice().sort((a, b) =>
      a.chainageStartMeters - b.chainageStartMeters
    );
    if (!routeSections.length) {
      errors.push("Route " + route.routeId + " has no surface classification.");
      continue;
    }
    const tolerance = 0.01;
    if (Math.abs(routeSections[0].chainageStartMeters) > tolerance) {
      errors.push("Surface sections for route " + route.routeId + " do not start at chainage 0.");
    }
    if (Math.abs(routeSections[routeSections.length - 1].chainageEndMeters - route.lengthMeters) > tolerance) {
      errors.push("Surface sections for route " + route.routeId + " do not cover its full measured length.");
    }
    for (let index = 1; index < routeSections.length; index++) {
      const previous = routeSections[index - 1];
      const current = routeSections[index];
      if (current.chainageStartMeters < previous.chainageEndMeters - tolerance) {
        errors.push("Surface sections overlap on route " + route.routeId + ".");
      } else if (Math.abs(current.chainageStartMeters - previous.chainageEndMeters) > tolerance) {
        errors.push("Surface sections have an unclassified chainage gap on route " + route.routeId + ".");
      }
    }
  }
  return [...new Set(errors)];
}

export function buildSurfaceReinstatementBoqItems(
  sections: RoadSurfaceSection[],
): BoqLineItem[] {
  const groups = new Map<string, { section: RoadSurfaceSection; lengthMeters: number; refs: Set<string> }>();
  for (const section of sections) {
    const key = [section.surfaceType, section.reinstatementWidthMm, section.specification].join("::");
    const group = groups.get(key) ?? { section, lengthMeters: 0, refs: new Set<string>() };
    group.lengthMeters += section.chainageEndMeters - section.chainageStartMeters;
    for (const evidence of section.sourceEvidence) group.refs.add(evidence.artifactId);
    groups.set(key, group);
  }

  return [...groups.values()].map(({ section, lengthMeters, refs }, index) => {
    const areaSquareMeters = Number((lengthMeters * section.reinstatementWidthMm / 1000).toFixed(3));
    const label = section.surfaceType.replaceAll("_", " ");
    return {
      itemCode: "OSP-CIV-SURF-" + String(index + 1).padStart(2, "0"),
      category: "CIVIL",
      description: "Surface reinstatement — " + label,
      specification: section.specification,
      unit: "m²",
      quantity: areaSquareMeters,
      notes: lengthMeters.toFixed(2) + "m measured chainage × " + section.reinstatementWidthMm +
        "mm approved reinstatement width; source sections: " +
        sections.filter((item) => item.surfaceType === section.surfaceType &&
          item.reinstatementWidthMm === section.reinstatementWidthMm &&
          item.specification === section.specification).map((item) => item.id).join(", "),
      sourceArtifactRefs: [...refs],
    };
  });
}
