import { Quaternion, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { createHuman, inspectHand, readWigSurface, type WigSurface } from '../src/core';
import { legacyFixture } from './helpers/legacy-fixtures';
import { portraitAxes } from '../authoring/orbit/portrait-review';
import { readRegions } from '../authoring/orbit/regions';
import { carveWig } from '../authoring/orbit/wig';

describe('portrait correspondence', () => {
  test('the exported low-density portrait rig can bring its distal thumb into fist contact', () => {
    const h = createHuman({ params: { 'frame.basis': 'procedural', 'frame.height': 1.72 }, quality: 'low', textures: false });
    try {
      h.setPose('portrait');
      for (const side of ['L','R'] as const) {
        h.setHandCurl(side,1);
        const { thumb, palmLengthMm } = inspectHand(h,side);
        expect(thumb.closestPadMm).toBeLessThan(0.020 * palmLengthMm);
        expect(Math.min(thumb.padToFingersMm,thumb.tipToFingersMm)).toBeLessThan(0.08 * palmLengthMm);
        expect(thumb.minimumSkinMm).toBeGreaterThan(-0.012 * palmLengthMm);
      }
    } finally { h.dispose(); }
  });
  test.each(['everyday', 'measured-hm08'] as const)('%s faces the palms medially and plants both turned-out soles', (preset) => {
    const h = createHuman({
      params: { ...legacyFixture(preset), 'outfit.shoes': 'boots' },
      surfaceMode: 'styled',
      quality: 'low',
      textures: false,
    });
    try {
      h.setPose('portrait');
      for (const a of portraitAxes(h).sides) {
        expect(a.palmInwardAngleDeg).toBeLessThan(20);
        expect(a.thumbForward).toBeGreaterThan(0.45);
        expect(a.toeOutDeg).toBeCloseTo(14, 3);
        expect(Math.abs(a.soleFloorMm)).toBeLessThan(0.01);
        expect(h.getHandCurl(a.side)).toBeCloseTo(0.18, 4);
      }
      h.setHandCurl('R', 1);
      h.update({ 'body.armGirth': 1.12, 'frame.basis': preset === 'everyday' ? 'hm08' : 'procedural' });
      expect(h.getHandCurl('R')).toBeCloseTo(1, 4);
      expect(Math.max(...portraitAxes(h).sides.map((a) => a.palmInwardAngleDeg))).toBeLessThan(20);
      h.setBoneRotation('hand.L', [7, 12, -5]);
      h.setQuality('medium');
      expect(h.getBoneRotation('hand.L')[1]).toBeCloseTo(12, 4);
    } finally {
      h.dispose();
    }
  });
  test('shaft height, cuff drop and cuff flare control different parts of the boot', () => {
    const h = createHuman({
      quality: 'low',
      surfaceMode: 'styled',
      textures: false,
      params: { 'frame.basis': 'procedural', 'outfit.shoes': 'boots' },
    });
    try {
      const get = () => {
        const g = h.meshes['outfit.shoe.L'].geometry,
          ids = g.userData.surfaceSamples,
          p = g.getAttribute('position');
        return { height: p.getY(ids.shaftTop), edge: p.getY(ids.cuffEdge), front: p.getZ(ids.cuffEdge) };
      };
      const start = get();
      h.set('outfit.bootFlare', 0.44);
      const wide = get();
      expect(wide.front - start.front).toBeGreaterThan(0.008);
      expect(wide.height).toBe(start.height);
      h.set('outfit.bootCuffHeight', 0.32);
      expect(get().edge).toBeLessThan(start.edge - 0.025);
      h.set('outfit.bootHeight', 0.72);
      expect(get().height).toBeLessThan(start.height - 0.05);
    } finally {
      h.dispose();
    }
  });
  test('visible hand IDs distinguish a missing hand even in a filled silhouette', () => {
    const mask = new Uint8Array(16).fill(1),
      ids = new Uint8Array(16),
      skin = new Uint8Array(16);
    skin[5] = skin[6] = 1;
    const [r] = readRegions(
      mask,
      mask,
      4,
      [{ id: 'hand.image-left', x0: 0, x1: 3, y0: 0, y1: 3, paintMask: skin, meshId: 2 }],
      ids,
    );
    expect(r.iou).toBe(0);
    expect(r.meshCenter).toBeNull();
    ids[5] = ids[6] = 2;
    expect(
      readRegions(mask, mask, 4, [{ id: r.id, x0: 0, x1: 3, y0: 0, y1: 3, paintMask: skin, meshId: 2 }], ids)[0].iou,
    ).toBe(1);
  });
  test('an accessory follows the head and can be replaced by the original hair', () => {
    const wig: WigSurface = {
      schema: 'parahuman-wig/1',
      positions: [0, 0.53, 0, -0.6, 0.3, 0.45, 0.6, 0.3, 0.45, 0, 0.3, -0.7],
      indices: [0, 1, 2, 0, 2, 3, 0, 3, 1, 1, 3, 2],
    };
    const h = createHuman({ params: { 'frame.basis': 'procedural' }, wig: readWigSurface(wig), quality: 'low', textures: false });
    try {
      const mesh = h.meshes.hair,
        bone = h.skeleton.bones.get('head')!,
        p = new Vector3().fromBufferAttribute(mesh.geometry.getAttribute('position'), 0);
      const local = bone.worldToLocal(mesh.localToWorld(p.clone()));
      h.setBoneRotation('head', [10, 30, 0]);
      expect(bone.worldToLocal(mesh.localToWorld(p.clone())).distanceTo(local)).toBeLessThan(1e-6);
      expect(mesh.getWorldQuaternion(new Quaternion()).angleTo(bone.getWorldQuaternion(new Quaternion()))).toBeLessThan(
        1e-5,
      );
      expect(carveWig(h, { target: [0, 0.8, 0], orthoScale: 2, pitch: 12, size: 256, frames: 73 }, [])).toBeUndefined();
      h.setWig(null);
      expect(h.meshes.hair?.name).not.toBe('wig');
    } finally {
      h.dispose();
    }
  });
});
