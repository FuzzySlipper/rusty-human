import { afterEach, describe, expect, test } from 'vitest';
import type { SkinnedMesh } from 'three';
import {
  createHuman,
  evaluateMpfbMorph,
  fitExternalWig,
  fitMhcloHair,
  inspectHuman,
  parseMhcloHair,
  presetParams,
  type HumanModel,
} from '../src/core';

const owned: HumanModel[] = [];
function build(options: Parameters<typeof createHuman>[0] = {}) {
  const h = createHuman({ surfaceMode: 'styled', textures: false, ...options });
  owned.push(h);
  return h;
}
afterEach(() => {
  owned.splice(0).forEach((h) => h.dispose());
});

describe('MPFB Hybrid Sculpted Hair, 1D Strand Draping, Eyebrows & Facial Hair', () => {
  test('builds all 12 sculpted hairstyles, eyebrows, and 3 facial hair styles with zero structural issues', () => {
    const styles = [
      'buzz', 'crop', 'bob', 'long', 'half-up', 'ponytail',
      'braid', 'twin-braids', 'bun', 'topknot', 'curly', 'mohawk',
    ] as const;
    for (const style of styles) {
      const h = build({
        params: { ...presetParams('mpfb-dancer'), 'style.hairStyle': style, 'style.facialHair': 'none' },
      });
      const rep = inspectHuman(h);
      expect(rep.issues).toEqual([]);
      expect(h.meshes['hair.eyebrows']).toBeDefined();
      expect(h.meshes['hair.main']).toBeDefined();
      const hairTris = rep.parts
        .filter((p) => p.name.startsWith('hair.'))
        .reduce((s, p) => s + p.triangles, 0);
      expect(hairTris).toBeGreaterThan(500);

      // Posing head turn & wave keeps hair cleanly skinned with zero issues
      h.setPose({ rotations: { head: [0, 24, 0], neck: [0, 10, 0] } });
      expect(inspectHuman(h).issues).toEqual([]);
    }

    for (const fh of ['stubble', 'moustache', 'beard'] as const) {
      const h = build({
        params: { ...presetParams('mpfb-warrior'), 'style.hairStyle': 'crop', 'style.facialHair': fh },
      });
      const rep = inspectHuman(h);
      expect(rep.issues).toEqual([]);
      expect(h.meshes[`hair.${fh}`]).toBeDefined();
    }
  });

  test('1D BodyField-draped long hair and ponytail clear clothes & plate armor and blend skinning onto upper torso', () => {
    const valkyrie = build({ params: presetParams('mpfb-valkyrie') });
    const rep = inspectHuman(valkyrie);
    expect(rep.issues).toEqual([]);
    const hair = valkyrie.meshes['hair.main'] as SkinnedMesh;
    expect(hair).toBeDefined();

    // Draped long hair must span below shoulder height and include blended spine_03 / neck_01 skinning weights
    const pos = hair.geometry.getAttribute('position');
    const si = hair.geometry.getAttribute('skinIndex');
    const sw = hair.geometry.getAttribute('skinWeight');
    const rig = valkyrie.skeleton.mpfbRig!;
    const headIdx = rig.indexByName.get('head')!;
    const chestIdx = rig.indexByName.get('spine_03')!;

    let minY = Infinity;
    let hasHeadVert = false;
    let hasTorsoBlendVert = false;
    for (let i = 0; i < pos.count; i++) {
      if (pos.getY(i) < minY) minY = pos.getY(i);
      for (let k = 0; k < 4; k++) {
        if (si.getComponent(i, k) === headIdx && sw.getComponent(i, k) > 0.99) hasHeadVert = true;
        if (si.getComponent(i, k) === chestIdx && sw.getComponent(i, k) > 0.05) hasTorsoBlendVert = true;
      }
    }
    const shY = valkyrie.getLandmarkWorld('shoulder.L').y;
    expect(minY).toBeLessThan(shY - 0.08);
    expect(hasHeadVert).toBe(true);
    expect(hasTorsoBlendVert).toBe(true);

    // Quality LOD strictly scales hair triangle count: low < medium < high
    const medTris = hair.geometry.index!.count / 3;
    valkyrie.setQuality('low');
    const lowTris = (valkyrie.meshes['hair.main'] as SkinnedMesh).geometry.index!.count / 3;
    valkyrie.setQuality('high');
    const highTris = (valkyrie.meshes['hair.main'] as SkinnedMesh).geometry.index!.count / 3;
    expect(lowTris).toBeLessThan(medTris);
    expect(medTris).toBeLessThan(highTris);
    expect(inspectHuman(valkyrie).issues).toEqual([]);
  });

  test('clay blockout mode omits hair so bare anatomy crown height matches frame.height', () => {
    const h = createHuman({
      params: { ...presetParams('mpfb-neutral'), 'style.hairStyle': 'long' },
      surfaceMode: 'blockout',
      textures: false,
    });
    owned.push(h);
    expect(h.meshes['hair.main']).toBeUndefined();
    const rep = inspectHuman(h);
    expect(rep.issues).toEqual([]);
    expect(rep.bounds.max[1]).toBeCloseTo(h.params['frame.height'], 2);
  });

  test('Phase 2 styling controls: mix-and-match bangs, parting, and hairLength scale cleanly', () => {
    for (const bangs of ['wispy', 'curtain', 'full'] as const) {
      const h = build({
        params: { ...presetParams('mpfb-dancer'), 'style.hairStyle': 'ponytail', 'style.hairBangs': bangs },
      });
      expect(inspectHuman(h).issues).toEqual([]);
      expect(h.meshes['hair.bangs']).toBeDefined();
      expect((h.meshes['hair.bangs'] as SkinnedMesh).geometry.index!.count).toBeGreaterThan(100);
    }

    // hairLength visibly extends draped braid / ponytail drop
    const shortBraid = build({
      params: { ...presetParams('mpfb-dancer'), 'style.hairStyle': 'braid', 'style.hairLength': 0.60 },
    });
    const longBraid = build({
      params: { ...presetParams('mpfb-dancer'), 'style.hairStyle': 'braid', 'style.hairLength': 1.35 },
    });
    const minYOf = (h: HumanModel) => {
      const pos = (h.meshes['hair.main'] as SkinnedMesh).geometry.getAttribute('position');
      let m = Infinity;
      for (let i = 0; i < pos.count; i++) m = Math.min(m, pos.getY(i));
      return m;
    };
    expect(minYOf(longBraid)).toBeLessThan(minYOf(shortBraid) - 0.15);

    // Parting enum works cleanly on parted styles
    for (const part of ['left', 'center', 'right', 'swept'] as const) {
      const h = build({
        params: { ...presetParams('mpfb-fae'), 'style.hairStyle': 'half-up', 'style.hairPart': part },
      });
      expect(inspectHuman(h).issues).toEqual([]);
    }
  });

  test('Track 2 external OBJ wig fitter & MakeHuman .mhclo barycentric fitter adapt to morphed MPFB heads', () => {
    // 1. Minimal sculpted dome OBJ auto-aligned onto both warrior & fae skulls
    const domeObj = [
      'v -1 0 -1', 'v 1 0 -1', 'v 1 0 1', 'v -1 0 1', 'v 0 1.4 0',
      'f 1 2 5', 'f 2 3 5', 'f 3 4 5', 'f 4 1 5',
    ].join('\n');
    const warriorMorph = evaluateMpfbMorph(presetParams('mpfb-warrior'));
    const faeMorph = evaluateMpfbMorph(presetParams('mpfb-fae'));
    const fittedW = fitExternalWig(warriorMorph, domeObj, { name: 'hair.custom-wig' });
    const fittedF = fitExternalWig(faeMorph, domeObj, { name: 'hair.custom-wig' });
    expect(fittedW.indices.length).toBe(12);
    expect(fittedW.positions.every(Number.isFinite)).toBe(true);
    expect(fittedW.normals.every(Number.isFinite)).toBe(true);
    // Taller warrior crown places the auto-aligned wig higher than fae
    const maxY = (p: Float32Array) => {
      let m = -Infinity;
      for (let i = 1; i < p.length; i += 3) m = Math.max(m, p[i]);
      return m;
    };
    expect(maxY(fittedW.positions)).toBeGreaterThan(maxY(fittedF.positions) + 0.10);

    // 2. Self-contained .mhclo + .obj barycentric hair patch bound to HM08 brow/crown vertices
    const mhcloObj = [
      'v 0 7.5 0', 'v 0.4 7.5 0', 'v 0.2 7.8 0.1',
      'vt 0 0', 'vt 1 0', 'vt 0.5 1',
      'f 1/1 2/2 3/3',
    ].join('\n');
    const mhcloTxt = [
      'name test_hair',
      'x_scale 5399 11998 1.4160',
      'y_scale 791 881 2.3073',
      'z_scale 962 5320 1.9231',
      'verts 0',
      '6983 6980 6996 0.5 0.3 0.2 0.00 0.05 0.05',
      '208 205 222 0.4 0.4 0.2 0.00 0.05 0.05',
      '6983',
    ].join('\n');
    const parsed = parseMhcloHair(mhcloTxt, mhcloObj);
    const fitM = fitMhcloHair(faeMorph, parsed);
    expect(fitM.name).toBe('hair.test_hair');
    expect(fitM.indices.length).toBe(3);
    expect(fitM.positions.every(Number.isFinite)).toBe(true);
    // Fitted vertices should track near the morphed brow height (~1.66m on fae)
    expect(fitM.positions[1]).toBeGreaterThan(1.55);
    expect(fitM.positions[1]).toBeLessThan(1.80);
  });
});
