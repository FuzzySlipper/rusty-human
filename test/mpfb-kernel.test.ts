import { afterEach, describe, expect, test } from 'vitest';
import { Vector3, type SkinnedMesh } from 'three';
import {
  MPFB_RIG_PROFILE,
  MPFB_SKIN_VERTS,
  bindGarmentToBody,
  createHuman,
  deformBoundGarment,
  evaluateMpfbMorph,
  foldGarmentWeights,
  getSkinnedVertex8,
  inspectHuman,
  loadMpfbMesh,
  presetParams,
  transferGarmentWeights,
  type HumanModel,
} from '../src/core';

const owned: HumanModel[] = [];
function build(options: Parameters<typeof createHuman>[0] = {}) {
  const h = createHuman({ surfaceMode: 'blockout', textures: false, ...options });
  owned.push(h);
  return h;
}
afterEach(() => { owned.splice(0).forEach((h) => h.dispose()); });

describe('MPFB morph kernel & 123-bone rig', () => {
  test('defaults to the MPFB kernel with watertight canonical UVs, 123 bones, and zero issues', () => {
    const h = build();
    expect(h.params['frame.basis']).toBe('mpfb');
    expect(h.rigProfile).toBe(MPFB_RIG_PROFILE);
    expect(h.skeleton.skeleton.bones).toHaveLength(123);
    expect(h.skeleton.mpfbRig?.bonesByName.has('breast_l')).toBe(true);
    expect(h.skeleton.mpfbRig?.bonesByName.has('breast_r')).toBe(true);
    expect(h.skeleton.mpfbRig?.bonesByName.has('h_deltoid_l')).toBe(true);
    expect(h.skeleton.mpfbRig?.bonesByName.has('upperarm_twist_01_l')).toBe(true);

    const skin = h.meshes['body.skin'] as SkinnedMesh;
    expect(skin).toBeDefined();
    expect(skin.geometry.getAttribute('position').count).toBe(14517);
    expect(skin.geometry.getAttribute('uv').count).toBe(14517);
    expect(skin.geometry.getAttribute('JOINTS_1').count).toBe(14517);
    expect(skin.geometry.getAttribute('WEIGHTS_1').count).toBe(14517);
    expect(skin.geometry.index!.count).toBe(26756 * 3);

    const report = inspectHuman(h);
    expect(report.issues).toEqual([]);
    expect(report.basis).toBe('mpfb');
    expect(report.totals.bones).toBe(123);
    expect(report.bounds.min[1]).toBeCloseTo(0, 4);
    expect(report.bounds.max[1]).toBeCloseTo(h.params['frame.height'], 2);
  });

  test('Edit Line is deterministic and step-auditable from step 0 (base) through step 5 (proportions)', () => {
    const params = presetParams('mpfb-warrior');
    const full = evaluateMpfbMorph(params);
    expect(full.editLine.kernel).toBe('mpfb-morph-v1');
    expect(full.editLine.steps.map((s) => s.stage)).toEqual([
      'base', 'archetype', 'macro', 'bust', 'details', 'proportions',
    ]);
    // Archetype, macro, and detail steps should all have recorded nonzero displacements on mpfb-warrior
    expect(full.editLine.steps[1].maxDisplacementMm).toBeGreaterThan(10);
    expect(full.editLine.steps[2].maxDisplacementMm).toBeGreaterThan(20);
    expect(full.editLine.steps[4].maxDisplacementMm).toBeGreaterThan(10);

    // Step-through cutoff evaluates exact prefix deterministically
    const step2 = evaluateMpfbMorph(params, { maxStep: 2 });
    expect(step2.editLine.evaluatedSteps).toBe(3);
    expect(step2.editLine.steps.map((s) => s.stage)).toEqual(['base', 'archetype', 'macro']);

    // Identical inputs yield bit-identical positions
    const replay = evaluateMpfbMorph(params);
    expect(replay.skinPositions).toEqual(full.skinPositions);

    // HumanModel supports live step-through
    const h = build({ params });
    expect(h.editLine?.steps.length).toBe(7); // 6 morph steps + rigFit
    h.setEditLineStep(0);
    expect(h.editLine?.steps.length).toBe(2); // base + rigFit
    h.setEditLineStep(null);
    expect(h.editLine?.steps.length).toBe(7);
  });

  test('structural breast bones activate on curvy female builds and stay inactive on flat male builds', () => {
    const warrior = build({ params: presetParams('mpfb-warrior') });
    const dancer = build({ params: presetParams('mpfb-dancer') });

    expect(warrior.skeleton.mpfbRig!.fitted.breastInfluence).toBe(0);
    expect(dancer.skeleton.mpfbRig!.fitted.breastInfluence).toBeGreaterThan(0.7);

    // Verify breast_l bone index actually carries nonzero skin weight on dancer and zero on warrior
    const bLIdx = dancer.skeleton.mpfbRig!.indexByName.get('breast_l')!;
    const countWeight = (h: HumanModel) => {
      const f = h.skeleton.mpfbRig!.fitted;
      let total = 0;
      for (let i = 0; i < f.skinIdx8.length; i++) if (f.skinIdx8[i] === bLIdx) total += f.skinW8[i];
      return total;
    };
    expect(countWeight(warrior)).toBe(0);
    expect(countWeight(dancer)).toBeGreaterThan(50);

    // Heroic warrior should have wider shoulders than heroic dancer
    const spanX = (h: HumanModel) =>
      h.getLandmarkWorld('shoulder.L').distanceTo(h.getLandmarkWorld('shoulder.R'));
    expect(spanX(warrior)).toBeGreaterThan(spanX(dancer) + 0.04);
  });

  test('twist and corrective helper bones respond cleanly to exaggerated poses and preserve floor grounding', () => {
    const warrior = build({ params: presetParams('mpfb-warrior') });
    const rig = warrior.skeleton.mpfbRig!;
    const restDeltPos = rig.bonesByName.get('h_deltoid_r')!.position.clone();
    const restTwistQuat = rig.bonesByName.get('upperarm_twist_01_r')!.quaternion.clone();

    // Pure Z abduction must NOT suffer Euler gimbal-lock candy-wrapper twist (~110 deg before fix);
    // only the small (~10 deg) geometric component from the resting humerus's slight forward tilt remains.
    warrior.setPose({ rotations: { 'upperarm.R': [0, 0, -112] } });
    const pureTwistBone = rig.bonesByName.get('upperarm_twist_01_r')!;
    const pureTwistDelta = pureTwistBone.quaternion.clone().multiply(restTwistQuat.clone().invert());
    const pureTwistDeg = (2 * Math.acos(Math.min(1, Math.abs(pureTwistDelta.w))) * 180) / Math.PI;
    expect(pureTwistDeg).toBeLessThan(15);

    // Wave pose must deform shoulder smoothly with zero collapsed triangles
    warrior.setPose('wave');
    const posedDeltPos = rig.bonesByName.get('h_deltoid_r')!.position.clone();
    const posedTwistQuat = rig.bonesByName.get('upperarm_twist_01_r')!.quaternion.clone();

    // Helper & twist bones must actively respond when the heroic right arm is raised
    expect(posedDeltPos.distanceTo(restDeltPos)).toBeGreaterThan(0.001);
    expect(posedTwistQuat.angleTo(restTwistQuat)).toBeGreaterThan(0.01);
    expect(inspectHuman(warrior).issues).toEqual([]);

    // Verify zero collapsed shoulder triangles around upperarm_r in wave pose
    const skin = warrior.meshes['body.skin'] as SkinnedMesh;
    const uaRest = rig.restWorldCol.get('upperarm_r')!;
    const uaPos = new Vector3(uaRest[12], uaRest[13], uaRest[14]);
    const posAttr = skin.geometry.getAttribute('position');
    const idxAttr = skin.geometry.index!;
    let collapsedShoulderTris = 0;
    const r0 = new Vector3(), r1 = new Vector3(), r2 = new Vector3();
    const p0 = new Vector3(), p1 = new Vector3(), p2 = new Vector3();
    for (let t = 0; t < idxAttr.count; t += 3) {
      const a = idxAttr.getX(t), b = idxAttr.getX(t + 1), c = idxAttr.getX(t + 2);
      r0.fromBufferAttribute(posAttr, a);
      if (r0.distanceTo(uaPos) > 0.14) continue;
      r1.fromBufferAttribute(posAttr, b);
      r2.fromBufferAttribute(posAttr, c);
      getSkinnedVertex8(skin, a, p0);
      getSkinnedVertex8(skin, b, p1);
      getSkinnedVertex8(skin, c, p2);
      const aRest = r1.clone().sub(r0).cross(r2.clone().sub(r0)).length();
      const aPose = p1.clone().sub(p0).cross(p2.clone().sub(p0)).length();
      if (aRest > 1e-8 && aPose / aRest < 0.15) collapsedShoulderTris++;
    }
    expect(collapsedShoulderTris).toBe(0);

    // Seated pose grounds soles cleanly
    const dancer = build({ params: presetParams('mpfb-dancer') });
    dancer.setPose('sit');
    const report = inspectHuman(dancer);
    expect(report.issues).toEqual([]);
    expect(report.bounds.min[1]).toBeCloseTo(0, 2);

    // Hand curl folds fingers cleanly without issues
    dancer.setHandCurl('L', 1);
    expect(dancer.getHandCurl('L')).toBe(1);
    expect(dancer.getHandCurlClip('L').tracks.length).toBe(15);
    expect(inspectHuman(dancer).issues).toEqual([]);

    // Reset pose returns all joints to rest
    warrior.resetPose();
    const afterReset = warrior.skeleton.mpfbRig!.bonesByName.get('h_deltoid_r')!.position;
    expect(afterReset.distanceTo(restDeltPos)).toBeLessThan(1e-5);
  });

  test('switches live between MPFB and legacy bases while preserving public API', () => {
    const h = build({ params: presetParams('mpfb-neutral') });
    expect(h.rigProfile).toBe(MPFB_RIG_PROFILE);
    expect(h.skeleton.skeleton.bones).toHaveLength(123);

    h.set('frame.basis', 'hm08');
    expect(h.skeleton.skeleton.bones).toHaveLength(52);
    expect(h.meshes['body.torso']).toBeDefined();

    h.set('frame.basis', 'mpfb');
    expect(h.rigProfile).toBe(MPFB_RIG_PROFILE);
    expect(h.skeleton.skeleton.bones).toHaveLength(123);
    expect(h.meshes['body.skin']).toBeDefined();
    expect(inspectHuman(h).issues).toEqual([]);
  });

  test('barycentric garment binding and weight transfer grade cleanly from neutral to heroic builds', () => {
    const mesh = loadMpfbMesh();
    const neutral = evaluateMpfbMorph(presetParams('mpfb-neutral'));
    const warrior = evaluateMpfbMorph(presetParams('mpfb-warrior'));
    const warriorHuman = build({ params: presetParams('mpfb-warrior') });

    // Create a simple 3-vertex belt patch offset 1 cm outward from torso vertices
    const sampleVerts: number[] = [];
    for (let i = 0; i < MPFB_SKIN_VERTS && sampleVerts.length < 24; i += 17) {
      if (mesh.regions[i] === 0 && Math.abs(neutral.skinPositions[i * 3 + 1] - 1.1) < 0.08) {
        sampleVerts.push(i);
      }
    }
    const garmentPos = new Float32Array(sampleVerts.length * 3);
    for (let j = 0; j < sampleVerts.length; j++) {
      const vi = sampleVerts[j];
      garmentPos[j * 3] = neutral.skinPositions[vi * 3] + neutral.skinNormals[vi * 3] * 0.01;
      garmentPos[j * 3 + 1] = neutral.skinPositions[vi * 3 + 1] + neutral.skinNormals[vi * 3 + 1] * 0.01;
      garmentPos[j * 3 + 2] = neutral.skinPositions[vi * 3 + 2] + neutral.skinNormals[vi * 3 + 2] * 0.01;
    }

    const binding = bindGarmentToBody(neutral.skinPositions, mesh.skinTri, garmentPos);
    const graded = deformBoundGarment(binding, warrior.skinPositions);
    // Graded garment points should track the warrior's skin with ~1 cm outward clearance
    for (let j = 0; j < sampleVerts.length; j++) {
      const vi = sampleVerts[j];
      const d = Math.hypot(
        graded[j * 3] - warrior.skinPositions[vi * 3],
        graded[j * 3 + 1] - warrior.skinPositions[vi * 3 + 1],
        graded[j * 3 + 2] - warrior.skinPositions[vi * 3 + 2],
      );
      expect(d).toBeGreaterThan(0.004);
      expect(d).toBeLessThan(0.025);
    }

    // Weight transfer + foldWeights onto pelvis
    const rig = warriorHuman.skeleton.mpfbRig!;
    const transferred = transferGarmentWeights(
      { P: warrior.skinPositions, T: mesh.skinTri, idx: rig.fitted.skinIdx8, w: rig.fitted.skinW8, k: 8 },
      graded,
    );
    const thighL = rig.indexByName.get('thigh_l')!;
    const thighR = rig.indexByName.get('thigh_r')!;
    const folded = foldGarmentWeights(transferred, rig.fitted.bones, [thighL, thighR]);
    for (let j = 0; j < sampleVerts.length; j++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        sum += folded.w[j * 4 + k];
        expect(folded.idx[j * 4 + k]).not.toBe(thighL);
        expect(folded.idx[j * 4 + k]).not.toBe(thighR);
      }
      expect(sum).toBeCloseTo(1, 4);
    }

    // Verify 8-weight CPU skinning matches rest position when unposed
    const skin = warriorHuman.meshes['body.skin'] as SkinnedMesh;
    const p8 = getSkinnedVertex8(skin, 0, new Vector3());
    expect(p8.x).toBeCloseTo(warrior.renderPositions[0], 4);
    expect(p8.y).toBeCloseTo(warrior.renderPositions[1], 4);
    expect(p8.z).toBeCloseTo(warrior.renderPositions[2], 4);
  });

  test('all 6 calibrated archetypes produce distinct anatomical signatures and deform cleanly across poses', () => {
    const presets = [
      'mpfb-warrior',
      'mpfb-innkeeper',
      'mpfb-soldier',
      'mpfb-dancer',
      'mpfb-fae',
      'mpfb-rogue',
    ] as const;

    const mesh = loadMpfbMesh();
    const sliceDepth = (P: Float32Array, yFrac: number, xLim = 0.16, halfBand = 0.018) => {
      let y0 = Infinity, y1 = -Infinity;
      for (let i = 1; i < P.length; i += 3) { if (P[i] < y0) y0 = P[i]; if (P[i] > y1) y1 = P[i]; }
      const h = y1 - y0;
      let z0 = Infinity, z1 = -Infinity, x0 = Infinity, x1 = -Infinity;
      for (let i = 0; i < P.length; i += 3) {
        const yn = (P[i + 1] - y0) / h;
        if (Math.abs(yn - yFrac) > halfBand || Math.abs(P[i]) / h > xLim) continue;
        if (P[i] < x0) x0 = P[i]; if (P[i] > x1) x1 = P[i];
        if (P[i + 2] < z0) z0 = P[i + 2]; if (P[i + 2] > z1) z1 = P[i + 2];
      }
      return { width: (x1 - x0) / h, depth: (z1 - z0) / h };
    };
    const minTorsoWaistWidth = (P: Float32Array) => {
      let y0 = Infinity, y1 = -Infinity;
      for (let i = 1; i < P.length; i += 3) { if (P[i] < y0) y0 = P[i]; if (P[i] > y1) y1 = P[i]; }
      const h = y1 - y0;
      let best = Infinity;
      for (let yf = 0.58; yf <= 0.70; yf += 0.01) {
        let x0 = Infinity, x1 = -Infinity;
        for (let v = 0; v < mesh.regions.length; v++) {
          if (mesh.regions[v] !== 0) continue; // torso region only (excludes hanging arms)
          const yn = (P[v * 3 + 1] - y0) / h;
          if (Math.abs(yn - yf) > 0.012) continue;
          const x = P[v * 3];
          if (x < x0) x0 = x; if (x > x1) x1 = x;
        }
        const w = (x1 - x0) / h;
        if (w < best) best = w;
      }
      return best;
    };

    const metrics: Record<string, { bellyD: number; chestD: number; waistW: number; hipW: number; shSpan: number }> = {};

    for (const id of presets) {
      const params = presetParams(id);
      const morph = evaluateMpfbMorph(params);
      expect(morph.editLine.steps[1].maxDisplacementMm).toBeGreaterThan(8);

      const h = build({ params });
      for (const pose of ['a-pose', 'wave', 'sit'] as const) {
        h.setPose(pose);
        expect(inspectHuman(h).issues).toEqual([]);
      }
      h.resetPose();
      metrics[id] = {
        bellyD: sliceDepth(morph.skinPositions, 0.59, 0.18).depth,
        chestD: sliceDepth(morph.skinPositions, 0.71, 0.16, 0.035).depth,
        waistW: minTorsoWaistWidth(morph.skinPositions),
        hipW: sliceDepth(morph.skinPositions, 0.50, 0.18).width,
        shSpan: h.getLandmarkWorld('shoulder.L').distanceTo(h.getLandmarkWorld('shoulder.R')) / morph.heightM,
      };
    }

    // Distinctness invariants verified against examples/bodies/ targets
    expect(metrics['mpfb-innkeeper'].bellyD).toBeGreaterThan(metrics['mpfb-soldier'].bellyD + 0.05);
    expect(metrics['mpfb-warrior'].shSpan).toBeGreaterThan(metrics['mpfb-soldier'].shSpan + 0.01);
    expect(metrics['mpfb-warrior'].chestD).toBeGreaterThan(metrics['mpfb-soldier'].chestD + 0.015);
    expect(metrics['mpfb-dancer'].chestD).toBeGreaterThan(metrics['mpfb-rogue'].chestD + 0.025);
    expect(metrics['mpfb-fae'].waistW).toBeLessThan(metrics['mpfb-dancer'].waistW - 0.01);
    expect(metrics['mpfb-fae'].hipW).toBeGreaterThan(metrics['mpfb-rogue'].hipW + 0.015);
  });

  test('body.nippleProjection smoothly flattens bust apex at 0% without dimpling flat chests and accentuates at 100%', () => {
    const maxNipZ = (preset: string, val: number): number => {
      const ev = evaluateMpfbMorph({ ...presetParams(preset), 'body.nippleProjection': val });
      let z = -Infinity;
      for (let v = 1778; v <= 1793; v++) z = Math.max(z, ev.skinPositions[v * 3 + 2]);
      return z;
    };

    // Monotonic linear progression across 0% -> 25% -> 50% -> 100% on heroic female bust
    const d0 = maxNipZ('mpfb-dancer', 0.0);
    const d25 = maxNipZ('mpfb-dancer', 0.25);
    const d50 = maxNipZ('mpfb-dancer', 0.5);
    const d100 = maxNipZ('mpfb-dancer', 1.0);
    expect(d50 - d0).toBeGreaterThan(0.004);
    expect(d25).toBeGreaterThan(d0 + 0.0015);
    expect(d50).toBeGreaterThan(d25 + 0.0015);
    expect(d100 - d50).toBeGreaterThan(0.005);

    // Zero concave dimpling on flat muscular chest when smoothed to 0%
    const w0 = maxNipZ('mpfb-warrior', 0.0);
    const w50 = maxNipZ('mpfb-warrior', 0.5);
    expect(Math.abs(w0 - w50)).toBeLessThan(0.002);

    // Full build stays clean across extremes
    for (const val of [0.0, 1.0]) {
      const h = build({ params: { ...presetParams('mpfb-dancer'), 'body.nippleProjection': val } });
      expect(inspectHuman(h).issues).toEqual([]);
    }
  });
});
