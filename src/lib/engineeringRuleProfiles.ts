import type {
  EngineeringRuleParameter,
  EngineeringRuleProfile,
  EngineeringRuleProfileIssue,
  EngineeringRuleProfileValidation,
} from "../types/engineering";

export type ResolvedEngineeringRuleValues = {
  [K in keyof EngineeringRuleProfile["parameters"]]: {
    [P in keyof EngineeringRuleProfile["parameters"][K]]: number;
  };
};

const REQUIRED_PARAMETER_PATHS = [
  "construction.trenchWidthMm",
  "construction.trenchDepthMm",
  "construction.hdpeDuctCount",
  "construction.fiberCount",
  "cable.nominalSpanMeters",
  "cable.effectiveTrenchSpacingMeters",
  "cable.drumLengthMeters",
  "cable.chamberSlackMeters",
  "cable.slackEveryNChambers",
  "cable.jointSpliceSlackMeters",
  "cable.odfSiteSlackMeters",
  "cable.trenchSagPercent",
  "cable.drumSafetyReserveMeters",
  "optical.attenuation1310DbPerKm",
  "optical.attenuation1550DbPerKm",
  "optical.spliceLossDb",
  "optical.connectorLossDb",
  "optical.connectorPairsPerLink",
  "optical.safetyMarginDb",
  "optical.maximumLoss1310Db",
  "optical.maximumLoss1550Db",
  "optical.fibersPerTube",
  "optical.minimumFibersPerSiteDrop",
  "optical.maximumFibersPerSiteDrop",
  "optical.endpointOdfSplicesPerLink",
  "optical.routeConnectionToleranceMeters",
  "optical.ringClosureToleranceMeters",
  "boq.hdpeAllowancePercent",
  "boq.ductCouplerSpacingMeters",
  "boq.minimumDuctCouplers",
  "boq.ductEntriesPerChamber",
  "boq.routeMarkerSpacingMeters",
  "boq.routeMarkersPerCrossing",
  "boq.minimumRouteMarkers",
  "boq.urbanReinstatementRatio",
  "boq.highwayReinstatementRatio",
  "boq.sandBeddingDepthMeters",
  "boq.spliceSleeveAllowancePercent",
  "boq.maximumPigtailsPerSite",
] as const;

type RequiredParameterPath = typeof REQUIRED_PARAMETER_PATHS[number];

function getPathValue(profile: EngineeringRuleProfile, path: RequiredParameterPath): EngineeringRuleParameter<number> | undefined {
  const [group, parameter] = path.split(".");
  const groupValue = profile.parameters[group as keyof EngineeringRuleProfile["parameters"]];
  if (!groupValue || typeof groupValue !== "object") return undefined;
  return (groupValue as Record<string, EngineeringRuleParameter<number>>)[parameter];
}

function isPositiveParameter(path: RequiredParameterPath): boolean {
  return ![
    "cable.chamberSlackMeters",
    "cable.jointSpliceSlackMeters",
    "cable.odfSiteSlackMeters",
    "cable.trenchSagPercent",
    "cable.drumSafetyReserveMeters",
    "optical.spliceLossDb",
    "optical.connectorLossDb",
    "optical.safetyMarginDb",
    "boq.hdpeAllowancePercent",
    "boq.urbanReinstatementRatio",
    "boq.highwayReinstatementRatio",
    "boq.spliceSleeveAllowancePercent",
  ].includes(path);
}

export function validateEngineeringRuleProfile(
  profile: EngineeringRuleProfile | undefined | null,
): EngineeringRuleProfileValidation {
  const issues: EngineeringRuleProfileIssue[] = [];
  const add = (parameterPath: string, message: string) =>
    issues.push({ severity: "error", parameterPath, message });

  if (!profile) {
    add("profile", "No project engineering rule profile is attached.");
    return { valid: false, issues };
  }
  if (!profile.profileId.trim()) add("profileId", "A stable rule-profile ID is required.");
  if (!Number.isInteger(profile.version) || profile.version < 1) add("version", "Rule-profile version must be a positive integer.");
  if (!profile.name.trim()) add("name", "A descriptive rule-profile name is required.");
  if (!profile.scope.region.trim()) add("scope.region", "Rule-profile region is required.");
  if (!profile.createdBy.trim() || !profile.createdAt.trim()) {
    add("createdBy/createdAt", "Rule-profile creator and creation timestamp are required.");
  }

  const jointPlacementMode = profile.parameters.cable.jointPlacementMode;
  if (!jointPlacementMode || (jointPlacementMode.value !== "auto" && jointPlacementMode.value !== "manual")) {
    add("cable.jointPlacementMode", "Choose and approve either automatic drum-boundary placement or engineer-selected manual placement.");
  } else if (jointPlacementMode.status === "source_explicit") {
    if (!jointPlacementMode.sourceEvidence.length) add("cable.jointPlacementMode", "Source-explicit mode needs a source reference.");
  } else if (jointPlacementMode.status === "engineer_approved") {
    if (!jointPlacementMode.approvedBy?.trim() || !jointPlacementMode.approvedAt?.trim()) {
      add("cable.jointPlacementMode", "Engineer-approved mode needs approver identity and timestamp.");
    }
  } else {
    add("cable.jointPlacementMode", "Joint placement mode is not approved.");
  }

  const integerParameters = new Set<RequiredParameterPath>([
    "construction.hdpeDuctCount",
    "construction.fiberCount",
    "cable.slackEveryNChambers",
    "optical.fibersPerTube",
    "optical.minimumFibersPerSiteDrop",
    "optical.maximumFibersPerSiteDrop",
    "optical.connectorPairsPerLink",
    "optical.endpointOdfSplicesPerLink",
    "boq.minimumDuctCouplers",
    "boq.ductEntriesPerChamber",
    "boq.routeMarkersPerCrossing",
    "boq.minimumRouteMarkers",
    "boq.maximumPigtailsPerSite",
  ]);

  for (const path of REQUIRED_PARAMETER_PATHS) {
    const parameter = getPathValue(profile, path);
    if (!parameter) {
      add(path, "Required engineering parameter is missing.");
      continue;
    }
    if (parameter.value === null || !Number.isFinite(parameter.value)) {
      add(path, "Parameter value is missing or non-finite; no default will be substituted.");
      continue;
    }
    if (!parameter.unit.trim()) add(path, "Parameter unit is required.");
    if (integerParameters.has(path) && !Number.isInteger(parameter.value)) {
      add(path, "This engineering parameter must be an integer.");
    }
    if (isPositiveParameter(path) && parameter.value <= 0) {
      add(path, "Parameter must be greater than zero.");
    }
    if (!isPositiveParameter(path) && parameter.value < 0) {
      add(path, "Parameter cannot be negative.");
    }

    if (parameter.status === "source_explicit") {
      if (!parameter.sourceEvidence.length) {
        add(path, "Source-explicit parameters must cite at least one original artifact location.");
      } else {
        for (const evidence of parameter.sourceEvidence) {
          if (!evidence.artifactId.trim() || !evidence.sourceFile.trim() ||
              !evidence.sourceRef.trim() || !evidence.sha256.trim()) {
            add(path, "Every source evidence reference needs artifact ID, filename, page/shape/placemark reference, and SHA-256.");
            break;
          }
        }
      }
    } else if (parameter.status === "engineer_approved") {
      if (!parameter.approvedBy?.trim() || !parameter.approvedAt?.trim()) {
        add(path, "Engineer-approved parameters must record approver identity and timestamp.");
      }
      if (!parameter.note?.trim() && !parameter.sourceEvidence.length) {
        add(path, "Engineer-approved parameters need a note or supporting source evidence.");
      }
    } else {
      add(path, "Parameter is not approved. Candidate or missing values cannot be used in calculations.");
    }
  }

  const fiberCount = getPathValue(profile, "construction.fiberCount")?.value;
  const fibersPerTube = getPathValue(profile, "optical.fibersPerTube")?.value;
  const minSiteDrop = getPathValue(profile, "optical.minimumFibersPerSiteDrop")?.value;
  const maxSiteDrop = getPathValue(profile, "optical.maximumFibersPerSiteDrop")?.value;
  const drumLength = getPathValue(profile, "cable.drumLengthMeters")?.value;
  const drumReserve = getPathValue(profile, "cable.drumSafetyReserveMeters")?.value;

  if (minSiteDrop !== undefined && minSiteDrop !== null && maxSiteDrop !== undefined && maxSiteDrop !== null && minSiteDrop > maxSiteDrop) {
    add("optical.minimumFibersPerSiteDrop", "Minimum fibres per site drop cannot exceed the maximum.");
  }
  if (fiberCount !== undefined && fiberCount !== null && maxSiteDrop !== undefined && maxSiteDrop !== null && maxSiteDrop > fiberCount) {
    add("optical.maximumFibersPerSiteDrop", "Maximum fibres per site drop cannot exceed total project fibre count.");
  }
  if (fibersPerTube !== undefined && fibersPerTube !== null && fibersPerTube !== 12) {
    add("optical.fibersPerTube", "The current fibre colour allocator supports the 12-colour TIA-598 tube sequence only. A different colour plan requires a separate approved allocator.");
  }
  if (drumLength !== undefined && drumLength !== null && drumReserve !== undefined && drumReserve !== null && drumReserve >= drumLength) {
    add("cable.drumSafetyReserveMeters", "Drum reserve must be smaller than the approved drum length.");
  }

  // Ratios represent proportions and must be in the inclusive 0..1 range.
  for (const path of ["boq.urbanReinstatementRatio", "boq.highwayReinstatementRatio"] as const) {
    const value = getPathValue(profile, path)?.value;
    if (value !== null && value !== undefined && (value < 0 || value > 1)) {
      add(path, "Reinstatement ratio must be between 0 and 1.");
    }
  }

  return { valid: issues.length === 0, issues };
}

export function requireApprovedEngineeringRuleProfile(
  profile: EngineeringRuleProfile | undefined | null,
): ResolvedEngineeringRuleValues {
  const validation = validateEngineeringRuleProfile(profile);
  if (!validation.valid) {
    const detail = validation.issues
      .map((issue) => issue.parameterPath + ": " + issue.message)
      .join("\n");
    throw new Error("Engineering calculations are blocked. The project rule profile is incomplete or unapproved:\n" + detail);
  }

  const values: Record<string, Record<string, number>> = {};
  for (const path of REQUIRED_PARAMETER_PATHS) {
    const [group, parameter] = path.split(".");
    const ruleParameter = getPathValue(profile!, path);
    if (!ruleParameter || ruleParameter.value === null) {
      throw new Error("Engineering rule profile changed during validation: " + path);
    }
    values[group] ??= {};
    values[group][parameter] = ruleParameter.value;
  }
  return values as ResolvedEngineeringRuleValues;
}

export function createCandidateEngineeringParameter(
  value: number | null,
  unit: string,
  note = "",
): EngineeringRuleParameter<number> {
  return {
    value,
    unit,
    status: value === null ? "missing" : "candidate_unapproved",
    sourceEvidence: [],
    note: note || undefined,
  };
}

export function createEmptyEngineeringRuleProfile(args: {
  profileId: string;
  name: string;
  region: string;
  stage: EngineeringRuleProfile["scope"]["stage"];
  createdBy: string;
  createdAt?: string;
}): EngineeringRuleProfile {
  const p = (unit: string) => createCandidateEngineeringParameter(null, unit);
  return {
    profileId: args.profileId,
    version: 1,
    name: args.name,
    scope: { region: args.region, stage: args.stage },
    createdBy: args.createdBy,
    createdAt: args.createdAt ?? new Date().toISOString(),
    parameters: {
      construction: {
        trenchWidthMm: p("mm"),
        trenchDepthMm: p("mm"),
        hdpeDuctCount: p("ducts"),
        fiberCount: p("fibres"),
      },
      cable: {
        jointPlacementMode: {
          value: null,
          unit: "mode",
          status: "missing",
          sourceEvidence: [],
        },
        nominalSpanMeters: p("m"),
        effectiveTrenchSpacingMeters: p("m"),
        drumLengthMeters: p("m"),
        chamberSlackMeters: p("m"),
        slackEveryNChambers: p("chambers"),
        jointSpliceSlackMeters: p("m"),
        odfSiteSlackMeters: p("m"),
        trenchSagPercent: p("%"),
        drumSafetyReserveMeters: p("m"),
      },
      optical: {
        attenuation1310DbPerKm: p("dB/km"),
        attenuation1550DbPerKm: p("dB/km"),
        spliceLossDb: p("dB/splice"),
        connectorLossDb: p("dB/connector"),
        connectorPairsPerLink: p("pairs"),
        safetyMarginDb: p("dB"),
        maximumLoss1310Db: p("dB"),
        maximumLoss1550Db: p("dB"),
        fibersPerTube: p("fibres/tube"),
        minimumFibersPerSiteDrop: p("fibres"),
        maximumFibersPerSiteDrop: p("fibres"),
        endpointOdfSplicesPerLink: p("splices/link"),
        routeConnectionToleranceMeters: p("m"),
        ringClosureToleranceMeters: p("m"),
      },
      boq: {
        hdpeAllowancePercent: p("%"),
        ductCouplerSpacingMeters: p("m"),
        minimumDuctCouplers: p("couplers"),
        ductEntriesPerChamber: p("entries"),
        routeMarkerSpacingMeters: p("m"),
        routeMarkersPerCrossing: p("markers"),
        minimumRouteMarkers: p("markers"),
        urbanReinstatementRatio: p("ratio"),
        highwayReinstatementRatio: p("ratio"),
        sandBeddingDepthMeters: p("m"),
        spliceSleeveAllowancePercent: p("%"),
        maximumPigtailsPerSite: p("pigtails"),
      },
    },
  };
}
