import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBaselineFromKmz, buildSheetIndex, parseKmlString } from '../src/lib/kmzParser';
import {
  applyDesignPlanToPackage,
  buildDefaultDesignPlan,
} from '../src/lib/kmzDesignEngine';
import { validateEngineeringRuleProfile } from '../src/lib/engineeringRuleProfiles';

const ROUTE_ONLY_KML = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Victoria Island Spine</name>
    <Folder>
      <name>Sites</name>
      <Placemark><name>VI-HUB-01</name><Point><coordinates>3.4210,6.4280,0</coordinates></Point></Placemark>
      <Placemark><name>LEKKI-POP-02</name><Point><coordinates>3.4860,6.4280,0</coordinates></Point></Placemark>
    </Folder>
    <Folder>
      <name>Proposed Route</name>
      <Placemark>
        <name>Adeola Odeku – Ahmadu Bello Spine</name>
        <LineString>
          <coordinates>
            3.4210,6.4280,0
            3.4420,6.4280,0
            3.4640,6.4280,0
            3.4860,6.4280,0
          </coordinates>
        </LineString>
      </Placemark>
    </Folder>
  </Document>
</kml>`;

test('KMZ design engine auto-spaces chambers on route-only KMZ, paginates 2–4 per sheet, allocates joint boxes, and produces approved rule profile', () => {
  const parsed = parseKmlString(ROUTE_ONLY_KML, 'vi_spine.kml');
  assert.ok(parsed.totalLengthMeters > 6000, 'Expected >6km test corridor');

  const rawBaseline = buildBaselineFromKmz(parsed, {
    stage: 'LLD',
    cableSpec: '',
    region: 'LAGOS',
    contractor: '',
  });
  // Raw intake intentionally keeps 0 nodes when KMZ has no manholes
  assert.equal(rawBaseline.nodes.length, 0);

  const plan = buildDefaultDesignPlan(parsed, {
    projectTitle: 'Victoria Island Fiber Spine',
    region: 'Lagos',
    stage: 'LLD',
    nodePrefix: 'HH',
    targetSpacingMeters: 500,
    chambersPerSheet: 3,
    drumCapacityMeters: 3000,
    cableSpec: 'GYFTY 96F G.652D',
    hdpeSpec: '2×Ø40mm HDPE',
    trenchDepthMm: 900,
    trenchWidthMm: 300,
    approveRuleProfile: true,
    approvedBy: 'Chief OSP Engineer',
  });

  assert.equal(plan.chamberStrategy, 'auto-space');

  const designed = applyDesignPlanToPackage(rawBaseline, parsed, plan);
  assert.ok(designed.nodes.length >= 12, `Expected >=12 spaced chambers, got ${designed.nodes.length}`);

  // Verify pagination strictly respects max 3 chambers per Strip Map sheet
  const countsBySheet = new Map<number, number>();
  for (const n of designed.nodes) {
    countsBySheet.set(n.sheetGroup, (countsBySheet.get(n.sheetGroup) || 0) + 1);
  }
  assert.ok(countsBySheet.size >= 4, 'Expected multiple Strip Map sheets');
  for (const [, count] of countsBySheet) {
    assert.ok(count <= 3, `Expected <=3 chambers per sheet, got ${count}`);
  }

  // Verify deterministic drum-boundary Joint Boxes were placed for >6km corridor on 3km drums
  const jointBoxes = designed.nodes.filter((n) => n.isJointBox);
  assert.ok(jointBoxes.length >= 2, `Expected >=2 joint boxes on >6km route with 3km drums, got ${jointBoxes.length}`);

  // Verify Strip Map sheets are created in sheet index
  const stripSheets = buildSheetIndex(designed).filter((s) => s.kind === 'strip-map');
  assert.equal(stripSheets.length, countsBySheet.size);

  // Verify route cable lengths & approved rule profile pass validation cleanly
  assert.ok(designed.routes.every((r) => typeof r.cableLengthMeters === 'number' && r.cableLengthMeters > r.lengthMeters));
  const ruleCheck = validateEngineeringRuleProfile(designed.engineeringRuleProfile);
  assert.equal(ruleCheck.valid, true, `Expected approved rule profile to be valid: ${ruleCheck.issues.map((i) => i.message).join('; ')}`);
});
