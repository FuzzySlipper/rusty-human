import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { createHuman, inspectBodyBuild, inspectHuman } from '../src/core';
import { surfaceTurns } from '../src/core/surface-turns';
import { legacyFixture } from './helpers/legacy-fixtures';

describe('bust volume on the fitted torso', () => {
  test.each(['hm08', 'procedural'] as const)('%s grows continuously with a neutral waist and hips', basis => {
    const human = createHuman({ quality: 'medium', surfaceMode: 'blockout', params: {
      ...legacyFixture('heroic-feminine'), 'frame.basis': basis, 'body.hourglass': 0, 'body.chestShape': 0,
    } });
    try {
      const original = inspectBodyBuild(human).rest;
      const topology = human.meshes['body.torso'].geometry.index!.array;
      let previous = original.bust.sides[0].peak!.projectionMm;
      for (const volume of [0.18, 0.5, 0.75, 1]) {
        human.set('body.chestShape', volume);
        const shape = inspectBodyBuild(human).rest;
        const [left, right] = shape.bust.sides.map(s => s.peak!);
        expect(left.projectionMm).toBeGreaterThan(previous + 3);
        expect(Math.abs(left.projectionMm - right.projectionMm)).toBeLessThan(3);
        expect(Math.abs(shape.waist.widthMm - original.waist.widthMm)).toBeLessThan(1);
        expect(Math.abs(shape.waist.depthMm - original.waist.depthMm)).toBeLessThan(1);
        // The trunk fairing is a global pass, so the hips may move by far less than a micron.
        expect(Math.abs(shape.hips.widthMm - original.hips.widthMm)).toBeLessThan(0.01);
        expect(Math.abs(shape.hips.depthMm - original.hips.depthMm)).toBeLessThan(0.01);
        const indices = human.meshes['body.torso'].geometry.index!.array;
        expect(indices.length === topology.length && indices.every((v, i) => v === topology[i])).toBe(true);
        if (volume === 1) {
          expect(left.projectionMm - original.bust.sides[0].peak!.projectionMm).toBeGreaterThan(90);
          expect(left.sternumSetbackMm).toBeGreaterThan(45);
        }
        previous = left.projectionMm;
      }
      human.set('body.chestShape', 0);
      expect(inspectBodyBuild(human).rest.bust).toEqual(original.bust);
    } finally { human.dispose(); }
  });

  for (const basis of ['hm08', 'procedural'] as const) {
    test.each(['low', 'high'] as const)(basis + ' poses the maximum chest, muscle and hourglass at %s density', quality => {
      const h = createHuman({ quality, surfaceMode: 'blockout', params: { ...legacyFixture('heroic-feminine'),
        'frame.basis': basis, 'body.chestShape': 1, 'body.heroicMuscle': 1, 'body.muscle': 1,
        'body.chestWidth': 1.15, 'body.chestDepth': 1.15, 'body.fat': 1 } });
      try {
        const a = h.anatomy, width = a.torsoCage[a.shoulderOpening.bottom].halfWidth;
        for (const pose of ['a-pose', 'wave'] as const) {
          h.setPose(pose);
          const chest = surfaceTurns(h, ['body.torso'], (x, y, z) => z > 0.025 && Math.abs(x) < width * 0.93
            && y > a.hipY + 0.435 * (a.shoulderY - a.hipY) && y < a.shoulderY - 0.01);
          expect(chest.edges).toBeGreaterThan(1000);
          expect(chest.foldedEdges).toBe(0);
          expect(inspectBodyBuild(h).shoulders.map(s => s.foldedEdges)).toEqual([0, 0]);
          expect(inspectHuman(h).seams.every(s => s.maxGapMetres !== null && s.maxGapMetres < 1e-6)).toBe(true);
        }
      } finally { h.dispose(); }
    });
  }

  test.each(['tee', 'tank'] as const)('the fitted %s covers the projected bust in a wave', top => {
    const h = createHuman({ quality: 'medium', surfaceMode: 'styled', textures: false,
      params: { ...legacyFixture('heroic-feminine'), 'outfit.top': top, 'body.chestShape': 1 } });
    try {
      h.setPose('wave');
      const { hipY, shoulderY } = h.anatomy, span = shoulderY - hipY;
      const front = (part: string) => {
        const mesh = h.meshes[part], p = new Vector3();
        let maxZ = -Infinity;
        for (let i = 0; i < mesh.geometry.getAttribute('position').count; i++) {
          mesh.getVertexPosition(i, p);
          if (p.y > hipY + 0.50 * span && p.y < hipY + 0.87 * span && p.x > 0.045 && p.x < 0.15) maxZ = Math.max(maxZ, p.z);
        }
        return maxZ;
      };
      const clearanceMm = (front('outfit.top') - front('body.torso')) * 1000;
      expect(clearanceMm).toBeGreaterThan(4);
      expect(clearanceMm).toBeLessThan(30);
    } finally { h.dispose(); }
  });
});
