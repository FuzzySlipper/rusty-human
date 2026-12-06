import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import {
  createHuman,
  exportVdtmProfile,
  inspectHuman,
  mapSourceBoneToVdtmRuntime,
  PORTRAIT_STANCE,
  presetParams,
  VDTM_GARMENT_IDS,
  VDTM_RUNTIME_BONES,
} from '../src/core';
import { loadMpfbSkeleton } from '../src/core/kernel/pack-reader';
import { buildSubject, featureId, PART_ID, raster, snapshot, type BodyRecipe, type Framing } from '../authoring/orbit/surface';
import { analyzeGarmentBoundaries, findAtBoundHandles } from '../authoring/orbit/garment-boundaries';
import { fitBody } from '../authoring/orbit/fit';
import { image, type Pixels } from '../authoring/orbit/images';

function renderSyntheticPainting(recipe: BodyRecipe, framing: Framing, size: number): Pixels {
  const h = buildSubject(recipe, 'low', 'styled');
  const surf = snapshot(h, true);
  h.dispose();
  const linToSrgb = (c: number) => Math.min(255, Math.max(0, Math.round(Math.pow(Math.max(0, c), 1 / 2.2) * 255)));
  const vertexRgb = new Float32Array(surf.points.length);
  for (const part of surf.parts) {
    const mat = Array.isArray(part.mesh.material) ? part.mesh.material[0] : part.mesh.material;
    const col = (mat as { color?: { r: number; g: number; b: number } } | undefined)?.color;
    const r0 = linToSrgb(col?.r ?? 0.5);
    const g0 = linToSrgb(col?.g ?? 0.45);
    const b0 = linToSrgb(col?.b ?? 0.4);
    for (let v = 0; v < part.count; v++) {
      const idx = (part.start + v) * 3;
      vertexRgb[idx] = r0;
      vertexRgb[idx + 1] = g0;
      vertexRgb[idx + 2] = b0;
    }
  }
  const r = raster(surf, framing, 0, size, true, vertexRgb);
  const png = image(size, size, (i) => {
    if (!r.mask[i] || !r.rgb) return [0, 220, 0, 255];
    const sh = 0.72 + 0.35 * (r.shade[i] / 255);
    return [
      Math.min(255, Math.round(r.rgb[i * 3] * sh)),
      Math.min(255, Math.round(r.rgb[i * 3 + 1] * sh)),
      Math.min(255, Math.round(r.rgb[i * 3 + 2] * sh)),
      255,
    ];
  });
  return { width: size, height: size, data: png.data };
}

describe('Garment extents, part-ID boundary report, unified fitter, and VDTM export profile', () => {
  it('drives hem length, sleeve length, neckline depth, and hem flare continuously with zero inspection issues', () => {
    const baseParams = {
      'frame.basis': 'mpfb' as const,
      'outfit.top': 'tunic' as const,
      'outfit.bottom': 'breeches' as const,
      'outfit.belt': 'cinched' as const,
      'outfit.shoes': 'riding-boots' as const,
      'style.hairStyle': 'crop' as const,
    };

    const base = createHuman({ params: baseParams, quality: 'low', textures: false });
    const extended = createHuman({
      params: {
        ...baseParams,
        'outfit.hemLength': 0.18,
        'outfit.sleeveLength': 1.32,
        'outfit.neckDepth': 0.075,
        'outfit.hemFlare': 0.45,
      },
      quality: 'low',
      textures: false,
    });

    const boundsY = (mesh: { geometry: { getAttribute: (n: string) => { count: number; getY: (i: number) => number } } }) => {
      const pos = mesh.geometry.getAttribute('position');
      let lo = Infinity, hi = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < lo) lo = y;
        if (y > hi) hi = y;
      }
      return { lo, hi };
    };
    const wristDist = (h: ReturnType<typeof createHuman>): number => {
      h.root.updateMatrixWorld(true);
      const wPos = h.skeleton.bones.get('hand.L')!.getWorldPosition(new Vector3());
      const pos = h.meshes['garment.tunic'].geometry.getAttribute('position');
      let best = Infinity;
      const p = new Vector3();
      for (let i = 0; i < pos.count; i++) {
        p.set(pos.getX(i), pos.getY(i), pos.getZ(i));
        const d = p.distanceTo(wPos);
        if (d < best) best = d;
      }
      return best;
    };
    const frontNeckY = (mesh: { geometry: { getAttribute: (n: string) => { count: number; getX: (i: number) => number; getY: (i: number) => number; getZ: (i: number) => number } } }): number => {
      const pos = mesh.geometry.getAttribute('position');
      let zMin = Infinity, zMax = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getX(i)) < 0.04 && pos.getY(i) > 1.25) {
          const z = pos.getZ(i);
          if (z < zMin) zMin = z;
          if (z > zMax) zMax = z;
        }
      }
      const midZ = 0.5 * (zMin + zMax);
      let maxY = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        if (Math.abs(pos.getX(i)) < 0.035 && pos.getZ(i) > midZ) {
          const y = pos.getY(i);
          if (y > maxY) maxY = y;
        }
      }
      return maxY;
    };

    // Hem extends significantly lower
    const bY = boundsY(base.meshes['garment.tunic']);
    const eY = boundsY(extended.meshes['garment.tunic']);
    expect(bY.lo - eY.lo).toBeGreaterThan(0.10);

    // Sleeve extends smoothly toward the wrist
    expect(wristDist(extended)).toBeLessThan(wristDist(base) - 0.12);

    // Front neckline dips lower
    expect(frontNeckY(base.meshes['garment.tunic']) - frontNeckY(extended.meshes['garment.tunic'])).toBeGreaterThan(0.02);

    expect(inspectHuman(extended).issues).toEqual([]);
    base.dispose();
    extended.dispose();
  });

  it('tags garment.* part IDs in raster(), reports cm boundary offsets, and flags at-bound handles', () => {
    const recipe: BodyRecipe = {
      params: {
        ...presetParams('mpfb-neutral'),
        'outfit.top': 'tunic',
        'outfit.topColor': '#2b6cb0',
        'outfit.bottom': 'breeches',
        'outfit.bottomColor': '#2d3748',
        'outfit.belt': 'cinched',
        'outfit.accentColor': '#d69e2e',
        'outfit.shoes': 'riding-boots',
        'outfit.shoeColor': '#744210',
        'outfit.bootFlare': 1.25, // intentionally at max bound!
        'style.skinTone': '#e2b595',
        'style.hairColor': '#3b2416',
        'style.hairStyle': 'crop',
      },
      stance: { ...PORTRAIT_STANCE, arms: -18, armPitch: 2, elbowFlex: -50, profile: 'portrait' },
    };

    const framing: Framing = { target: [0, 0.90, 0], orthoScale: 2.08, pitch: 0, size: 192, frames: 1 };
    const painting = renderSyntheticPainting(recipe, framing, 192);

    const h = buildSubject(recipe, 'low', 'styled');
    expect(featureId(h.meshes['garment.tunic'])).toBe(PART_ID.top);
    expect(featureId(h.meshes['garment.breeches'])).toBe(PART_ID.bottom);
    expect(featureId(h.meshes['garment.belt'])).toBe(PART_ID.belt);
    expect(featureId(h.meshes['garment.boots'])).toBe(PART_ID.shoeL);
    const surf = snapshot(h, false);
    h.dispose();

    const selfRep = analyzeGarmentBoundaries(surf, framing, painting, recipe, 192, 0);
    expect(selfRep.silhouetteIoU).toBeGreaterThan(0.95);
    expect(selfRep.boundaryScore).toBeGreaterThan(0.75);

    const hemSelf = selfRep.boundaries.find((b) => b.name === 'hem')!;
    expect(hemSelf.absOffsetCm).not.toBeNull();
    expect(hemSelf.absOffsetCm!).toBeLessThan(4.0);

    // Flagging at-bound handles catches bootFlare=1.25 (max) while ignoring untouched defaults
    const boundHits = findAtBoundHandles(recipe);
    expect(boundHits.some((b) => b.handle === 'outfit.bootFlare' && b.bound === 'max')).toBe(true);

    // Shifting hemLength +0.16m shifts the model hem downward (negative offsetCm vs painting)
    const longRecipe: BodyRecipe = {
      ...recipe,
      params: { ...recipe.params, 'outfit.hemLength': 0.16 },
    };
    const hLong = buildSubject(longRecipe, 'low', 'styled');
    const surfLong = snapshot(hLong, false);
    hLong.dispose();
    const shiftRep = analyzeGarmentBoundaries(surfLong, framing, painting, longRecipe, 192, 0);
    const hemShift = shiftRep.boundaries.find((b) => b.name === 'hem')!;
    expect(hemShift.offsetCm!).toBeLessThan(-8.0);
  });

  it('scores garment extents on boundary lines in fitBody() and recovers perturbed hem length', () => {
    const targetRecipe: BodyRecipe = {
      params: {
        ...presetParams('mpfb-neutral'),
        'outfit.top': 'tunic',
        'outfit.topColor': '#2b6cb0',
        'outfit.bottom': 'breeches',
        'outfit.bottomColor': '#2d3748',
        'outfit.belt': 'cinched',
        'outfit.accentColor': '#d69e2e',
        'outfit.shoes': 'riding-boots',
        'outfit.shoeColor': '#744210',
        'outfit.hemLength': 0.14,
        'style.skinTone': '#e2b595',
        'style.hairColor': '#3b2416',
        'style.hairStyle': 'crop',
      },
      stance: { ...PORTRAIT_STANCE, arms: -18, armPitch: 2, elbowFlex: -50, profile: 'portrait' },
    };
    const framing: Framing = { target: [0, 0.90, 0], orthoScale: 2.08, pitch: 0, size: 160, frames: 1 };
    const painting = renderSyntheticPainting(targetRecipe, framing, 160);

    const seedRecipe: BodyRecipe = {
      ...targetRecipe,
      params: { ...targetRecipe.params, 'outfit.hemLength': -0.08 },
    };
    const res = fitBody(
      seedRecipe,
      framing,
      [{ yaw: 0, role: 'fit', image: painting }],
      'front',
      painting,
      {
        fitGarmentExtents: true,
        useBoundaryScore: true,
        fitElbowFlex: false,
        quality: 'low',
        boundaryPainting: painting,
        onlyAxes: ['arms', 'outfit.hemLength', 'outfit.hemFlare'],
      },
    );

    expect(res.status).toBe('promoted');
    expect(res.boundaryAfter!.boundaryScore).toBeGreaterThan(res.boundaryBefore!.boundaryScore);
    // Recovered hemLength moves meaningfully toward the +0.14m target from -0.08m seed
    expect((res.recipe.params['outfit.hemLength'] ?? -1)).toBeGreaterThan(-0.04);
  });

  it('exports a VDTM outer-shell profile with culled skin, closed openings, garment IDs, 123->14 weights, and cloth labels', async () => {
    // Every one of the 121 packed MPFB skeleton bones maps cleanly into [0..13]
    const skel = loadMpfbSkeleton();
    for (const b of skel.bones) {
      const idx = mapSourceBoneToVdtmRuntime(b.name);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(VDTM_RUNTIME_BONES.length);
    }

    const h = createHuman({
      params: {
        ...presetParams('mpfb-paladin'),
        'outfit.cloak': 'long',
        'style.hairStyle': 'long',
        'outfit.fullness': 0.85,
      },
      quality: 'low',
      surfaceMode: 'styled',
      textures: false,
    });
    h.setPose('portrait');

    const res = await exportVdtmProfile(h);
    h.dispose();

    // Valid binary GLB header ("glTF")
    expect(res.glb.byteLength).toBeGreaterThan(50_000);
    const magic = new DataView(res.glb).getUint32(0, true);
    expect(magic).toBe(0x46546c67);

    // Outer shell only: covered skin culled, open garment loops capped without doubling
    const st = res.metadata.stats;
    expect(st.skinTrisCulled).toBeGreaterThan(400);
    expect(st.skinCullPct).toBeGreaterThan(12);
    expect(st.garmentOpenLoopsClosed).toBeGreaterThanOrEqual(4);
    expect(st.garmentCapTris).toBeGreaterThan(0);

    // Backwards-compatible 4-part IDs + rich per-triangle garment IDs
    expect(res.triPartIds.length).toBe(st.totalTris);
    expect(res.triGarmentIds.length).toBe(st.totalTris);
    const seenParts = new Set(res.triPartIds);
    expect(seenParts.has(0)).toBe(true); // body
    expect(seenParts.has(1)).toBe(true); // head
    expect(seenParts.has(2)).toBe(true); // hand_r
    expect(seenParts.has(3)).toBe(true); // hand_l

    const seenGarments = new Set(res.triGarmentIds);
    expect(seenGarments.has(VDTM_GARMENT_IDS.top)).toBe(true);
    expect(seenGarments.has(VDTM_GARMENT_IDS.bottom)).toBe(true);
    expect(seenGarments.has(VDTM_GARMENT_IDS.boots)).toBe(true);
    expect(seenGarments.has(VDTM_GARMENT_IDS.cloak)).toBe(true);
    expect(seenGarments.has(VDTM_GARMENT_IDS.hair)).toBe(true);
    expect(seenGarments.has(VDTM_GARMENT_IDS.garment_cap)).toBe(true);

    // 123 -> 14 runtime bone weight collapse: all indices in [0..13] and weights sum to 1.0
    expect(res.metadata.bone_names.length).toBe(14);
    const nV = res.positions.length / 3;
    for (let v = 0; v < nV; v++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const bi = res.runtimeBoneIds[v * 4 + k];
        const w = res.runtimeBoneWeights[v * 4 + k];
        expect(bi).toBeLessThan(14);
        expect(w).toBeGreaterThanOrEqual(0);
        sum += w;
      }
      expect(sum).toBeCloseTo(1.0, 3);
    }

    // Explicit cloth pieces labeled for orbit_cloth
    const clothTypes = new Set(res.metadata.cloth_pieces.map((p) => p.type));
    expect(clothTypes.has('cape')).toBe(true);
    expect(clothTypes.has('robe_skirt')).toBe(true);
    expect(clothTypes.has('long_hair_hood')).toBe(true);
    for (const p of res.metadata.cloth_pieces) {
      expect(p.vertexIndices.length).toBe(p.looseness.length);
      expect(p.triIndices.length).toBeGreaterThan(0);
      for (const l of p.looseness) {
        expect(l).toBeGreaterThanOrEqual(0);
        expect(l).toBeLessThanOrEqual(1);
      }
    }
  });

  it('exports closed-finger mitten hand proxy cleanly when mittenHands: true', async () => {
    const h = createHuman({
      params: { ...presetParams('mpfb-wayfarer'), 'outfit.shoes': 'riding-boots' },
      quality: 'medium',
      textures: false,
    });
    h.setPose('portrait');
    const base = await exportVdtmProfile(h, { mittenHands: false });
    const mit = await exportVdtmProfile(h, { mittenHands: true });
    h.dispose();

    expect(mit.metadata.stats.mittenHands).toBe(true);
    expect(mit.metadata.stats.mittenHandTris).toBeGreaterThan(600);
    // Replacing 5 detailed MPFB fingers with mitten blades reduces triangle count significantly.
    expect(mit.metadata.stats.totalTris).toBeLessThan(base.metadata.stats.totalTris - 2000);
    // Both left and right mitten parts carry exact skin_hand_l/r garment IDs and 4-part hand IDs (2/3).
    const ranges = mit.metadata.part_ranges;
    expect(ranges.some((r) => r.name === 'hand.mitten.L' && r.garmentId === VDTM_GARMENT_IDS.skin_hand_l)).toBe(true);
    expect(ranges.some((r) => r.name === 'hand.mitten.R' && r.garmentId === VDTM_GARMENT_IDS.skin_hand_r)).toBe(true);
    expect(mit.triPartIds.includes(2)).toBe(true);
    expect(mit.triPartIds.includes(3)).toBe(true);
    // Every vertex position and normal is finite.
    for (let i = 0; i < mit.positions.length; i++) {
      expect(Number.isFinite(mit.positions[i])).toBe(true);
      expect(Number.isFinite(mit.normals[i])).toBe(true);
    }
  }, 30000);

  it('sweeps outfit.hemLength smoothly without discontinuous jumps on a fitted belted tunic over breeches', () => {
    const baseParams = {
      ...presetParams('mpfb-wayfarer'),
      'body.gender': 0.05,
      'body.waistWidth': 1.08,
      'outfit.top': 'tunic' as const,
      'outfit.bottom': 'breeches' as const,
      'outfit.belt': 'cinched' as const,
      'outfit.cloak': 'none' as const,
      'outfit.fit': 0.88,
      'outfit.fullness': 0.2,
      'outfit.topColor': '#3c6e47',
      'outfit.bottomColor': '#2c3d59',
      'outfit.shoeColor': '#6b3e26',
    };
    const framing: Framing = { size: 256, frames: 1, orthoScale: 1.95, target: [0, 0.85, 0], pitch: 0 };
    const hemValues = [0, -0.04, -0.06, -0.07, -0.08, -0.10, -0.12];
    const hemsCm: number[] = [];

    for (const hl of hemValues) {
      const recipe: BodyRecipe = {
        params: { ...baseParams, 'outfit.hemLength': hl },
        stance: PORTRAIT_STANCE,
      };
      const h = buildSubject(recipe, 'medium', 'styled');
      const surf = snapshot(h, true);
      h.dispose();
      // Measure hem via the same part-ID rasteriser used by phm boundaries
      const r = raster(surf, framing, 0, 256, false, undefined, true);
      let floorRow = 255;
      for (let y = 255; y >= 0; y--) {
        let any = false;
        for (let x = 0; x < 256; x++) if (r.mask[y * 256 + x]) { any = true; break; }
        if (any) { floorRow = y; break; }
      }
      let hemRow = 0;
      for (let y = floorRow; y >= 0; y--) {
        let count = 0;
        for (let x = 100; x <= 156; x++) {
          if (r.mask[y * 256 + x] && r.ids![y * 256 + x] === PART_ID.top) count++;
        }
        if (count >= 4) { hemRow = y; break; }
      }
      hemsCm.push((floorRow - hemRow) * ((framing.orthoScale / 256) * 100));
    }

    // Must rise smoothly without any discontinuous cliff jump (e.g. old 13.4 cm cliff at -0.06 -> -0.07)
    for (let i = 1; i < hemsCm.length; i++) {
      const stepInputCm = Math.abs(hemValues[i] - hemValues[i - 1]) * 100;
      const stepDeltaCm = hemsCm[i] - hemsCm[i - 1];
      expect(stepDeltaCm).toBeGreaterThanOrEqual(-1.5);
      expect(stepDeltaCm).toBeLessThan(Math.max(4.0, stepInputCm * 2.8));
    }
    // Overall range from 0 to -0.12 should shorten the tunic by roughly 10-18 cm
    expect(hemsCm[hemsCm.length - 1] - hemsCm[0]).toBeGreaterThan(9.0);
    expect(hemsCm[hemsCm.length - 1] - hemsCm[0]).toBeLessThan(20.0);
  }, 60000);

  it('closes a >= 18 cm garment hem perturbation in a single fitBody run via the offset-guided extent jump', () => {
    const baseParams = {
      ...presetParams('mpfb-wayfarer'),
      'outfit.top': 'tunic' as const,
      'outfit.bottom': 'breeches' as const,
      'outfit.belt': 'cinched' as const,
      'outfit.cloak': 'none' as const,
      'outfit.fit': 0.78,
      'outfit.fullness': 0.35,
      'outfit.topColor': '#3c6e47',
      'outfit.bottomColor': '#2c3d59',
      'outfit.shoeColor': '#6b3e26',
    };
    const framing: Framing = { size: 256, frames: 1, orthoScale: 1.95, target: [0, 0.85, 0], pitch: 0 };
    const targetRecipe: BodyRecipe = {
      params: { ...baseParams, 'outfit.hemLength': -0.11 },
      stance: { ...PORTRAIT_STANCE, profile: 'portrait' },
    };
    const painting = renderSyntheticPainting(targetRecipe, framing, 256);

    // Perturb hemLength by +0.19 m (+0.08 vs -0.11 -> ~19-22 cm too long, well beyond ±1.5 * 0.06 fixed steps)
    const perturbed: BodyRecipe = {
      ...targetRecipe,
      params: { ...baseParams, 'outfit.hemLength': 0.08 },
    };
    const res = fitBody(
      perturbed,
      framing,
      [{ yaw: 0, role: 'fit', image: painting }],
      'front',
      painting,
      {
        fitGarmentExtents: true,
        useBoundaryScore: true,
        onlyAxes: ['outfit.hemLength'],
      },
    );

    const beforeOff = Math.abs(res.boundaryBefore?.boundaries.find((b) => b.name === 'hem')?.offsetCm ?? 99);
    const afterOff = Math.abs(res.boundaryAfter?.boundaries.find((b) => b.name === 'hem')?.offsetCm ?? 99);
    expect(beforeOff).toBeGreaterThan(15);
    expect(res.status).toBe('promoted');
    expect(afterOff).toBeLessThan(3.5);
    expect(res.recipe.params['outfit.hemLength']).toBeLessThan(-0.07);
  }, 30000);

  it('forwards sourceBuild provenance into VdtmMetadata.source_build', async () => {
    const h = createHuman({
      params: presetParams('mpfb-wayfarer'),
      quality: 'low',
      surfaceMode: 'styled',
      textures: false,
    });
    h.setPose('portrait');
    const res = await exportVdtmProfile(h, {
      sourceBuild: { commit: 'deadbeef1234', dirty: false },
    });
    h.dispose();
    expect(res.metadata.source_build).toEqual({ commit: 'deadbeef1234', dirty: false });
  });
});
