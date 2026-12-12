/**
 * Structured Engineering Design Knowledge Base distilled from the 9 historical
 * FTTS reference blueprints.
 *
 * IMPORTANT: These rules capture reusable OSP engineering conventions (spacing,
 * drum/joint placement, crossing protection, QA checks) and are completely decoupled
 * from any fixed client/contractor branding (MTN, Bayobab, ICHIEM, etc.).
 */

export interface EngineeringRule {
  id: string;
  domain: 'SPACING' | 'CABLE_DRUM' | 'CROSSINGS' | 'DRAFTING' | 'QA_VALIDATION';
  title: string;
  rule: string;
  parameterRange: string;
  learnedFrom: string;
}

export const OSP_DESIGN_KNOWLEDGE_BASE: ReadonlyArray<EngineeringRule> = [
  {
    id: 'RULE-SPC-01',
    domain: 'SPACING',
    title: 'Field Trench-to-Cable Chamber Spacing Allowance',
    rule: 'Physical trench spacing between chambers is shortened below the nominal cable span to absorb chamber coils and vertical riser drops: 480 m or 450 m trench spacing represents a 500 m cable span; 950 m trench spacing represents a 1,000 m cable span.',
    parameterRange: '450–480 m (500 m nominal) | 950 m (1,000 m nominal)',
    learnedFrom: 'Field OSP installation practice & urban/highway FTTS blueprints',
  },
  {
    id: 'RULE-DRM-01',
    domain: 'CABLE_DRUM',
    title: 'Deterministic Drum-Boundary Joint Box Placement',
    rule: 'Place a Joint Box (JO1, JO2, …) at the last feasible chamber before cumulative cable consumed (trench × (1 + sag%) + ODF slack + chamber coils + half splice loop) exceeds standard drum capacity minus safety reserve.',
    parameterRange: '2,000 m / 3,000 m / 4,000 m drums · 30 m splice loop · 50 m drum reserve',
    learnedFrom: 'Long-haul & metro drum scheduling across 9 reference blueprints',
  },
  {
    id: 'RULE-CRS-01',
    domain: 'CROSSINGS',
    title: 'Road Thrust-Boring vs. Culvert/Drainage Sleeve Protection',
    rule: 'Paved road crossings require Ø110 mm PVC/Steel thrust-boring sleeve at ≥1,500 mm cover depth (X + 2 m sleeve, X + 4 m bore pit). Culvert and drainage crossings require concrete-encased or clamped Ø110 mm Galvanized Iron (GI) pipe.',
    parameterRange: 'Cover ≥1,500 mm · Ø110 mm PVC/GI · 2× or 3× Ø40 mm HDPE sub-ducts',
    learnedFrom: 'Ogbaku, Oko, Warri, Umuahia & Kwale crossing details',
  },
  {
    id: 'RULE-DRF-01',
    domain: 'DRAFTING',
    title: 'Strip Map Pagination & Anti-Collision Density',
    rule: 'Paginate strip maps at 2 to 4 chambers per sheet with perpendicular Match Lines (A-A, B-B) and route-aligned North arrows so coordinate bubbles and navigation landmarks stay legible.',
    parameterRange: '2–4 chambers / sheet · max ~5 landmarks / sheet · ≥40 m label separation',
    learnedFrom: 'Strip map layouts across all 9 reference PDFs',
  },
  {
    id: 'RULE-QA-01',
    domain: 'QA_VALIDATION',
    title: 'Coordinate Provenance & Proposed-vs-Verified Separation',
    rule: 'Never invent coordinates or landmarks, never concatenate disconnected route legs, and never mark auto-sampled LLD chambers as physically verified until field survey GPS and engineer sign-off are recorded.',
    parameterRange: '0 phantom gap meters · explicit Proposed → Surveyed → Installed → Verified lifecycle',
    learnedFrom: 'Real defect audits (swapped N/E, Lagos paste outliers, duplicate HH IDs)',
  },
];
