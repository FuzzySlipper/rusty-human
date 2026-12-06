import { afterEach, describe, expect, test } from 'vitest';
import type { SkinnedMesh } from 'three';
import {
  BodyField,
  Cloth,
  buildPatternBelt,
  buildPatternBoots,
  buildPlateArmorKit,
  createHuman,
  drapeFullWardrobe,
  drapeOutfitForMorph,
  drapePatternCloak,
  drapePatternSkirt,
  drapePatternTabard,
  drapePatternTrousers,
  drapePatternTunic,
  evaluateMpfbMorph,
  fitExternalGarment,
  inspectGarmentCoverage,
  inspectHuman,
  loadMpfbMesh,
  parseObjMesh,
  PORTRAIT_STANCE,
  poseToSpec,
  presetParams,
  type HumanModel,
} from '../src/core';
import { overlap } from '../authoring/orbit/images';
import { raster, snapshot, stancePose, type Framing } from '../authoring/orbit/surface';

const owned: HumanModel[] = [];
function build(options: Parameters<typeof createHuman>[0] = {}) {
  const h = createHuman({ surfaceMode: 'blockout', textures: false, ...options });
  owned.push(h);
  return h;
}
afterEach(() => { owned.splice(0).forEach((h) => h.dispose()); });

function makeClosedBox(halfSize = 0.25): { P: Float32Array; T: Uint32Array } {
  const s = halfSize;
  const P = new Float32Array([
    -s, -s, -s,  s, -s, -s,  s,  s, -s, -s,  s, -s,
    -s, -s,  s,  s, -s,  s,  s,  s,  s, -s,  s,  s,
  ]);
  const T = new Uint32Array([
    0, 2, 1, 0, 3, 2, // -Z
    4, 5, 6, 4, 6, 7, // +Z
    0, 4, 7, 0, 7, 3, // -X
    1, 2, 6, 1, 6, 5, // +X
    0, 1, 5, 0, 5, 4, // -Y
    3, 7, 6, 3, 6, 2, // +Y
  ]);
  return { P, T };
}

describe('drape_core & cover_core foundation', () => {
  test('Cloth XPBD + isometric cotangent bending settles a hanging strip with low strain', () => {
    const nx = 6;
    const ny = 12;
    const W = 0.3;
    const H = 0.8;
    const nv = (nx + 1) * (ny + 1);
    const P = new Float32Array(nv * 3);
    const uv = new Float64Array(nv * 2);
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const idx = j * (nx + 1) + i;
        const x = (i / nx - 0.5) * W;
        const y = 1.5 - (j / ny) * H;
        P[idx * 3] = x;
        P[idx * 3 + 1] = y;
        P[idx * 3 + 2] = 0;
        uv[idx * 2] = x;
        uv[idx * 2 + 1] = y;
      }
    }
    const tris: number[] = [];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const a = j * (nx + 1) + i;
        const b = a + 1;
        const c = a + (nx + 1);
        const d = c + 1;
        tris.push(a, c, b, b, c, d);
      }
    }

    const cloth = new Cloth(
      { P, tris: new Uint32Array(tris) },
      { bend: 0.4, damping: 0.03, iters: 4 },
    );
    for (let i = 0; i <= nx; i++) cloth.pin[i] = 1;
    cloth.setIsoBend(uv, 0.02, 9.8);
    expect(cloth.IB).not.toBeNull();

    // Flat sheet must satisfy zero isometric curvature invariant
    const IB = cloth.IB!;
    const IK = cloth.IK!;
    let maxIsoErr = 0;
    for (let b = 0; b < IB.length / 4; b++) {
      let sx = 0, sy = 0;
      for (let k = 0; k < 4; k++) {
        const v = IB[b * 4 + k];
        sx += IK[b * 4 + k] * uv[v * 2];
        sy += IK[b * 4 + k] * uv[v * 2 + 1];
      }
      maxIsoErr = Math.max(maxIsoErr, Math.hypot(sx, sy));
    }
    expect(maxIsoErr).toBeLessThan(1e-12);

    // Step 0.5s under gravity + slight side breeze
    for (let f = 0; f < 30; f++) {
      cloth.step(1 / 60, { gravity: [0, -9.8, 0.3], steps: 10 });
    }

    let maxStrain = 0;
    for (let e = 0; e < cloth.L.length; e++) {
      const a = cloth.E[e * 2] * 3;
      const b = cloth.E[e * 2 + 1] * 3;
      const d = Math.hypot(
        cloth.x[a] - cloth.x[b],
        cloth.x[a + 1] - cloth.x[b + 1],
        cloth.x[a + 2] - cloth.x[b + 2],
      );
      maxStrain = Math.max(maxStrain, Math.abs(d / cloth.L[e] - 1));
    }
    expect(maxStrain).toBeLessThan(0.015);
    // Bottom edge swung slightly in +Z from the breeze
    expect(cloth.x[(ny * (nx + 1)) * 3 + 2]).toBeGreaterThan(0.005);
  });

  test('BodyField SDF resolves interior/exterior sign, exactOut clearance, and stackable layers', () => {
    const box = makeClosedBox(0.2);
    const field = new BodyField(box.P, box.T, 0.04, 0.16);
    const s = [0, 0, 0, 0];

    expect(field.sample(0, 0, 0, s)).toBe(true);
    expect(s[0]).toBeLessThan(-0.15);

    expect(field.sample(0.3, 0, 0, s)).toBe(true);
    expect(s[0]).toBeGreaterThan(0.08);

    // Push an interior vertex cleanly outside by 8mm
    const pts = new Float32Array([0.19, 0.02, 0.01]);
    expect(field.insideCount(pts, 0)).toBe(1);
    field.exactOut(pts, 0.008);
    expect(pts[0]).toBeGreaterThanOrEqual(0.207);
    expect(field.insideCount(pts, 0.001)).toBe(0);

    // Stack an outer garment layer and verify floor layer F records positive thickness outside the base box
    const layer = new Float32Array([0.21, 0, 0, 0.21, 0.04, 0, 0.21, -0.04, 0]);
    const layerBefore = [0, 0, 0, 0];
    field.sample(0.215, 0, 0, layerBefore, field.F);
    expect(layerBefore[0]).toBe(0);
    field.addLayer(layer, 0.015, 0.06);
    field.smoothLayers(0.65);
    const layerAfter = [0, 0, 0, 0];
    field.sample(0.215, 0, 0, layerAfter, field.F);
    expect(layerAfter[0]).toBeGreaterThan(0.01);
  });

  test('cover_core reports nonzero torso coverage in cm^2 for a draped tunic and 0 for bare body', () => {
    const mpfb = loadMpfbMesh();
    const morph = evaluateMpfbMorph(presetParams('mpfb-warrior'));
    const bodyMesh = { P: morph.skinPositions, T: mpfb.skinTri };

    const emptyReport = inspectGarmentCoverage(
      bodyMesh,
      { P: new Float32Array(0), T: new Uint32Array(0) },
      'garment.empty',
    );
    expect(emptyReport.garmentName).toBe('garment.empty');
    expect(emptyReport.coveredAreaCm2).toBe(0);

    const tunic = drapePatternTunic(morph, mpfb.skinTri, {
      style: 'tunic',
      fit: 0.45,
      belted: true,
      runCoverage: true,
    });
    expect(tunic.stats.coverage).toBeDefined();
    expect(tunic.stats.coverage!.garmentName).toBe('garment.tunic');
    expect(tunic.stats.coverage!.coveredAreaCm2).toBeGreaterThan(2500);
    expect(tunic.stats.coverage!.meanClearanceMm).toBeGreaterThan(0);
  });
});

describe('Track 1 parametric 2D pattern wardrobe & studio integration', () => {
  test('drapes belted tunic + layered long cloak with 0 inside verts and valid flat-panel UVs', () => {
    const mpfb = loadMpfbMesh();
    const morph = evaluateMpfbMorph(presetParams('mpfb-paladin'));
    const field = new BodyField(morph.skinPositions, mpfb.skinTri, 0.018, 0.14);

    const tunic = drapePatternTunic(morph, mpfb.skinTri, {
      style: 'tunic',
      fit: 0.45,
      belted: true,
      field,
    });
    expect(tunic.stats.insideCount).toBe(0);
    expect(tunic.beltBandY).not.toBeNull();
    for (let i = 0; i < tunic.uvs.length; i++) {
      expect(tunic.uvs[i]).toBeGreaterThanOrEqual(0);
      expect(tunic.uvs[i]).toBeLessThanOrEqual(1);
    }

    const cloak = drapePatternCloak(morph, mpfb.skinTri, {
      style: 'long',
      field,
      underLayer: { positions: tunic.positions, thickness: 0.007 },
    });
    expect(cloak.stats.insideCount).toBe(0);
    expect(cloak.stats.selfCrossings).toBe(0);
    expect(cloak.stats.strain95).toBeLessThan(0.05);
    for (let i = 0; i < cloak.uvs.length; i++) {
      expect(cloak.uvs[i]).toBeGreaterThanOrEqual(0);
      expect(cloak.uvs[i]).toBeLessThanOrEqual(1);
    }

    // LRU cache hit returns identical bundle object
    const b1 = drapeOutfitForMorph(morph, mpfb.skinTri, {
      tunicStyle: 'tunic',
      cloakStyle: 'long',
      fit: 0.45,
      belted: true,
    });
    const b2 = drapeOutfitForMorph(morph, mpfb.skinTri, {
      tunicStyle: 'tunic',
      cloakStyle: 'long',
      fit: 0.45,
      belted: true,
    });
    expect(b2).toBe(b1);
  });

  test('clamps waist belt below heavy bust on mpfb-dancer so it never cuts the inframammary crease', () => {
    const mpfb = loadMpfbMesh();
    const morph = evaluateMpfbMorph(presetParams('mpfb-dancer'));
    const bustY = (morph.landmarks.breastL[1] + morph.landmarks.breastR[1]) * 0.5;

    const tunic = drapePatternTunic(morph, mpfb.skinTri, {
      style: 'tunic',
      fit: 0.45,
      belted: true,
      runCoverage: false,
    });
    expect(tunic.stats.insideCount).toBe(0);
    expect(tunic.beltBandY).not.toBeNull();
    // Upper edge of belt band must stay below the bust apex height
    expect(tunic.beltBandY![1]).toBeLessThan(bustY - 0.04);
  });

  test('expanded 2D wardrobe pieces (trousers, breeches, skirt, shirt, jerkin, tabard, belt, boots) drape cleanly', () => {
    const mpfb = loadMpfbMesh();
    const rogueMorph = evaluateMpfbMorph(presetParams('mpfb-rogue'));
    const field = new BodyField(rogueMorph.skinPositions, mpfb.skinTri, 0.018, 0.14);

    // 4-panel trousers & breeches: 0 inside verts, legSplit mask with both L & R populated, UVs in [0,1]^2
    const breeches = drapePatternTrousers(rogueMorph, mpfb.skinTri, {
      style: 'breeches',
      fit: 0.55,
      field,
      runCoverage: false,
    });
    expect(breeches.stats.insideCount).toBe(0);
    expect(breeches.weightMode).toBe('legSplit');
    expect(breeches.legSide).toBeDefined();
    expect(Array.from(breeches.legSide!).some((v) => v === 1)).toBe(true);
    expect(Array.from(breeches.legSide!).some((v) => v === -1)).toBe(true);
    for (let i = 0; i < breeches.uvs.length; i++) {
      expect(breeches.uvs[i]).toBeGreaterThanOrEqual(0);
      expect(breeches.uvs[i]).toBeLessThanOrEqual(1);
    }

    // Sleeveless jerkin layered over breeches
    field.addLayer(breeches.positions, 0.006, 0.018);
    field.smoothLayers(0.65);
    const jerkin = drapePatternTunic(rogueMorph, mpfb.skinTri, {
      style: 'jerkin',
      fit: 0.55,
      belted: true,
      field,
      runCoverage: false,
    });
    expect(jerkin.stats.insideCount).toBe(0);
    expect(jerkin.name).toBe('garment.jerkin');

    // Belt wraps torso strictly (never stretches to hanging forearms)
    const belt = buildPatternBelt(rogueMorph, field, 'cinched', jerkin.beltBandY, [breeches.positions, jerkin.positions]);
    let beltMaxX = 0;
    for (let i = 0; i < belt.positions.length; i += 3) {
      beltMaxX = Math.max(beltMaxX, Math.abs(belt.positions[i]));
    }
    expect(beltMaxX).toBeLessThan(0.24);
    expect(belt.weightMode).toBe('torso');

    // Riding boots cover full foot (grounded near y=0) through shin with L/R legSplit
    const boots = buildPatternBoots(rogueMorph, { bootHeight: 1.0, bootCuffHeight: 0.22, bootFlare: 0.25, underLayer: breeches.positions });
    let bootMinY = Infinity, bootMaxY = -Infinity;
    for (let i = 1; i < boots.positions.length; i += 3) {
      bootMinY = Math.min(bootMinY, boots.positions[i]);
      bootMaxY = Math.max(bootMaxY, boots.positions[i]);
    }
    expect(bootMinY).toBeGreaterThanOrEqual(0);
    expect(bootMinY).toBeLessThan(0.01);
    expect(bootMaxY).toBeGreaterThan(0.28);
    expect(boots.weightMode).toBe('legSplit');

    // Flared A-line skirt & open-sided tabard
    const skirt = drapePatternSkirt(rogueMorph, mpfb.skinTri, { fit: 0.45, runCoverage: false });
    expect(skirt.stats.insideCount).toBe(0);
    expect(skirt.name).toBe('garment.skirt');

    const tabard = drapePatternTabard(rogueMorph, mpfb.skinTri, { fit: 0.45, belted: true, runCoverage: false });
    expect(tabard.stats.insideCount).toBe(0);
    expect(tabard.name).toBe('garment.tabard');
    expect(tabard.weightMode).toBe('torso');

    // Unified wardrobe LRU cache hit
    const req = {
      bottomStyle: 'breeches' as const,
      topStyle: 'jerkin' as const,
      cloakStyle: 'short' as const,
      beltStyle: 'cinched' as const,
      bootStyle: 'riding-boots' as const,
      fit: 0.55,
      bootHeight: 1.0,
      bootCuffHeight: 0.22,
      bootFlare: 0.25,
      runCoverage: false,
    };
    const w1 = drapeFullWardrobe(rogueMorph, mpfb.skinTri, req);
    const w2 = drapeFullWardrobe(rogueMorph, mpfb.skinTri, req);
    expect(w2).toBe(w1);
    expect(w1.garments).toHaveLength(5);
  });

  test('dressed MPFB presets build full multi-layer outfits, step through Edit Line, and survive poses', () => {
    const cases = [
      { preset: 'mpfb-paladin' as const, firstKey: 'garment.trousers', expectedKeys: ['garment.trousers', 'garment.tunic', 'garment.cloak', 'garment.belt', 'garment.boots'] },
      { preset: 'mpfb-mage' as const, firstKey: 'garment.robe', expectedKeys: ['garment.robe', 'garment.cloak', 'garment.belt', 'garment.boots'] },
      { preset: 'mpfb-crusader' as const, firstKey: 'garment.trousers', expectedKeys: ['garment.trousers', 'garment.shirt', 'garment.tabard', 'garment.belt', 'garment.boots'] },
      { preset: 'mpfb-wayfarer' as const, firstKey: 'garment.breeches', expectedKeys: ['garment.breeches', 'garment.jerkin', 'garment.cloak', 'garment.belt', 'garment.boots'] },
      { preset: 'mpfb-dancer-clad' as const, firstKey: 'garment.skirt', expectedKeys: ['garment.skirt', 'garment.jerkin', 'garment.belt', 'garment.boots'] },
    ];
    for (const { preset, firstKey, expectedKeys } of cases) {
      const h = build({ params: presetParams(preset) });
      for (const key of expectedKeys) {
        const mesh = h.meshes[key] as SkinnedMesh;
        expect(mesh).toBeDefined();
        expect(mesh.isSkinnedMesh).toBe(true);
      }

      // Edit Line records one 'garment' step per draped layer
      const garmentSteps = h.editLine!.steps.filter((s) => s.stage === 'garment');
      expect(garmentSteps.length).toBe(expectedKeys.length);

      // Stepping back to body-only step 6 hides all garments; step 7 shows first layer only; null restores all
      h.setEditLineStep(6);
      for (const key of expectedKeys) expect(h.meshes[key]).toBeUndefined();
      h.setEditLineStep(7);
      expect(h.meshes[firstKey]).toBeDefined();
      expect(h.meshes[expectedKeys[expectedKeys.length - 1]]).toBeUndefined();
      h.setEditLineStep(null);
      for (const key of expectedKeys) expect(h.meshes[key]).toBeDefined();

      // Material-only recolor updates in place without rebuilding meshes
      const bootsBefore = h.meshes['garment.boots'];
      h.set('outfit.shoeColor', '#221a16');
      expect(h.meshes['garment.boots']).toBe(bootsBefore);

      // Zero inspection issues across rest and exaggerated poses
      for (const pose of ['a-pose', 'wave', 'guard', 'sit'] as const) {
        h.setPose(pose);
        expect(inspectHuman(h).issues).toEqual([]);
      }
    }
  });

  test('skirt back-panel glute leveling and per-ring contoured hourglass sash stay snug and level', () => {
    const mpfb = loadMpfbMesh();
    const dancerMorph = evaluateMpfbMorph(presetParams('mpfb-dancer'));
    const skirt = drapePatternSkirt(dancerMorph, mpfb.skinTri, { fit: 0.48, runCoverage: false });
    let frontMinY = Infinity, backMinY = Infinity;
    for (let i = 0; i < skirt.positions.length / 3; i++) {
      const y = skirt.positions[i * 3 + 1];
      if (skirt.panelSide[i] === 1 && y < frontMinY) frontMinY = y;
      if (skirt.panelSide[i] === -1 && y < backMinY) backMinY = y;
    }
    // Front and back hem should hang level within 4 cm even over heavy glutes
    expect(Math.abs(frontMinY - backMinY)).toBeLessThan(0.04);

    // Heroic Fae sash must hug her hourglass waist tightly (not balloon into a wide cylinder)
    const faeMorph = evaluateMpfbMorph(presetParams('mpfb-mage'));
    const faeField = new BodyField(faeMorph.skinPositions, mpfb.skinTri, 0.018, 0.14);
    const robe = drapePatternTunic(faeMorph, mpfb.skinTri, { style: 'robe', fit: 0.4, belted: true, field: faeField, runCoverage: false });
    const sash = buildPatternBelt(faeMorph, faeField, 'sash', robe.beltBandY, [robe.positions]);
    let sashMaxX = 0;
    for (let i = 0; i < sash.positions.length; i += 3) sashMaxX = Math.max(sashMaxX, Math.abs(sash.positions[i]));
    expect(sashMaxX).toBeLessThan(0.185);
  });

  test('draped garments respond continuously across body.chestDepth=1.0 and body.belly without cache aliasing or cloak jumps', () => {
    const framing: Framing = { size: 360, frames: 1, orthoScale: 1.9, target: [0, 0.83, 0], pitch: 0 };
    const stance = { ...PORTRAIT_STANCE, arms: -14, legs: -5, profile: 'portrait' as const };
    const renderSide = (params: Record<string, unknown>) => {
      const h = build({ params: params as any, quality: 'low', surfaceMode: 'styled' });
      h.setPose(poseToSpec(stancePose(stance)));
      const surf = snapshot(h, true);
      let minZ = Infinity;
      for (let i = 2; i < surf.points.length; i += 3) if (surf.points[i] < minZ) minZ = surf.points[i];
      const r = raster(surf, framing, -103, 360, false);
      return { mask: r.mask, minZ, verts: surf.points.length / 3 };
    };

    // Wayfarer jerkin + short cloak: sub-pixel continuous (>= 0.999 IoU) at ±0.001, invariant vertex count, strictly monotonic
    const wayfarerBase = { ...presetParams('mpfb-wayfarer'), 'frame.height': 1.66 };
    const w0930 = renderSide({ ...wayfarerBase, 'body.chestDepth': 0.93 });
    const w0999 = renderSide({ ...wayfarerBase, 'body.chestDepth': 0.999 });
    const w1000 = renderSide({ ...wayfarerBase, 'body.chestDepth': 1.0 });
    const w1001 = renderSide({ ...wayfarerBase, 'body.chestDepth': 1.001 });
    const w1010 = renderSide({ ...wayfarerBase, 'body.chestDepth': 1.01 });
    const w1035 = renderSide({ ...wayfarerBase, 'body.chestDepth': 1.035 });
    const w1105 = renderSide({ ...wayfarerBase, 'body.chestDepth': 1.105 });

    // Constant topology across all chestDepth edits
    for (const s of [w0930, w0999, w1001, w1010, w1035, w1105]) {
      expect(s.verts).toBe(w1000.verts);
    }

    const iou0930 = overlap(w1000.mask, w0930.mask);
    const iou0999 = overlap(w1000.mask, w0999.mask);
    const iou1001 = overlap(w1000.mask, w1001.mask);
    const iou1010 = overlap(w1000.mask, w1010.mask);
    const iou1035 = overlap(w1000.mask, w1035.mask);
    const iou1105 = overlap(w1000.mask, w1105.mask);

    expect(iou0999).toBeGreaterThanOrEqual(0.999);
    expect(iou1001).toBeGreaterThanOrEqual(0.999);
    expect(Math.abs(w1001.minZ - w1000.minZ)).toBeLessThan(0.002);
    expect(iou0930).toBeLessThan(iou0999);
    expect(iou1001).toBeGreaterThan(iou1010);
    expect(iou1010).toBeGreaterThan(iou1035);
    expect(iou1035).toBeGreaterThan(iou1105);

    // Tunic belly sweep: monotonic, constant vertex count, no cache aliasing
    const tunicBase = { ...wayfarerBase, 'outfit.top': 'tunic', 'outfit.cloak': 'none' };
    const b020 = renderSide({ ...tunicBase, 'body.belly': 0.20 });
    const b026 = renderSide({ ...tunicBase, 'body.belly': 0.26 });
    const b032 = renderSide({ ...tunicBase, 'body.belly': 0.32 });
    const b038 = renderSide({ ...tunicBase, 'body.belly': 0.38 });
    expect(b026.verts).toBe(b020.verts);
    const i26 = overlap(b020.mask, b026.mask);
    const i32 = overlap(b020.mask, b032.mask);
    const i38 = overlap(b020.mask, b038.mask);
    expect(i26).toBeLessThan(1.0);
    expect(i26).toBeGreaterThan(i32);
    expect(i32).toBeGreaterThan(i38);
  }, 60000);
});

describe('Track 2 external mesh fitting & rigid plate armor', () => {
  test('parseObjMesh and fitExternalGarment support rigid, cloth, and conform fitting modes', () => {
    const obj = `
      # Simple quad shield / breastplate slab
      v -0.15 -0.15 -0.10
      v  0.15 -0.15 -0.10
      v  0.15  0.15 -0.10
      v -0.15  0.15 -0.10
      v -0.15 -0.15  0.10
      v  0.15 -0.15  0.10
      v  0.15  0.15  0.10
      v -0.15  0.15  0.10
      vt 0 0
      vt 1 0
      vt 1 1
      vt 0 1
      f 1/1 2/2 3/3 4/4
      f 5/1 6/2 7/3 8/4
      f 1/1 5/2 8/3 4/4
      f 2/1 6/2 7/3 3/4
      f 4/1 3/2 7/3 8/4
      f 1/1 2/2 6/3 5/4
    `;
    const parsed = parseObjMesh(obj, 'armor.imported');
    expect(parsed.indices.length).toBe(12 * 3); // 6 quads -> 12 tris
    expect(parsed.uvs).toBeDefined();

    const mpfb = loadMpfbMesh();
    const neutral = evaluateMpfbMorph(presetParams('mpfb-neutral'));
    const warrior = evaluateMpfbMorph(presetParams('mpfb-warrior'));

    const rigid = fitExternalGarment(warrior, mpfb.skinTri, parsed, {
      mode: 'rigid',
      anchor: 'chest',
      clearance: 0.008,
      runCoverage: true,
    });
    expect(rigid.kind).toBe('armor');
    expect(rigid.weightMode).toBe('rigid');
    expect(rigid.rigidBones?.length).toBeGreaterThan(0);
    expect(rigid.stats.coverage).toBeDefined();

    const conformed = fitExternalGarment(warrior, mpfb.skinTri, parsed, {
      mode: 'conform',
      anchor: 'chest',
      referenceSkinPositions: neutral.skinPositions,
      clearance: 0.008,
      runCoverage: false,
    });
    expect(conformed.kind).toBe('external');
    expect(conformed.stats.insideCount).toBe(0);

    const clothFit = fitExternalGarment(warrior, mpfb.skinTri, parsed, {
      mode: 'cloth',
      anchor: 'chest',
      clearance: 0.008,
      settleSecs: 0.25,
      runCoverage: false,
    });
    expect(clothFit.stats.insideCount).toBe(0);
  });

  test('Track 2 armored presets (mpfb-knight, mpfb-valkyrie, mpfb-merc) bind rigidly and survive poses', () => {
    const plateKeys = [
      'armor.cuirass',
      'armor.pauldron.L',
      'armor.pauldron.R',
      'armor.bracer.L',
      'armor.bracer.R',
      'armor.greave.L',
      'armor.greave.R',
    ];
    const scoutKeys = ['armor.pauldron.L', 'armor.pauldron.R', 'armor.bracer.L', 'armor.bracer.R'];

    const cases = [
      { preset: 'mpfb-knight' as const, armorKeys: plateKeys },
      { preset: 'mpfb-valkyrie' as const, armorKeys: plateKeys },
      { preset: 'mpfb-merc' as const, armorKeys: scoutKeys },
    ];

    for (const { preset, armorKeys } of cases) {
      const h = build({ params: presetParams(preset) });
      for (const key of armorKeys) {
        const mesh = h.meshes[key] as SkinnedMesh;
        expect(mesh).toBeDefined();
        expect(mesh.isSkinnedMesh).toBe(true);
      }

      // Material-only armor recolor updates without rebuilding SkinnedMeshes
      const pauldronBefore = h.meshes['armor.pauldron.L'];
      h.set('outfit.armorColor', '#c8d1dc');
      expect(h.meshes['armor.pauldron.L']).toBe(pauldronBefore);

      // Build plate kit directly also yields expected count, with pauldrons seated tightly on deltoids
      const mpfb = loadMpfbMesh();
      const morph = evaluateMpfbMorph(presetParams(preset));
      const directKit = buildPlateArmorKit(morph, mpfb.skinTri, preset === 'mpfb-merc' ? 'scout' : 'plate', {
        runCoverage: false,
      });
      expect(directKit).toHaveLength(armorKeys.length);
      const pauldronL = directKit.find((p) => p.name === 'armor.pauldron.L')!;
      let maxPauldronY = -Infinity;
      for (let i = 1; i < pauldronL.positions.length; i += 3) {
        if (pauldronL.positions[i] > maxPauldronY) maxPauldronY = pauldronL.positions[i];
      }
      // Pauldron crown must sit tightly on the deltoid (never floating > 9.5 cm above shoulder joint)
      expect(maxPauldronY - morph.landmarks.shoulderL[1]).toBeLessThan(0.095);

      // Zero inspection issues across rest & exaggerated poses
      for (const pose of ['a-pose', 'wave', 'guard', 'sit'] as const) {
        h.setPose(pose);
        expect(inspectHuman(h).issues).toEqual([]);
      }
    }
  });
});
