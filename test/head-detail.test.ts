import { describe, expect, test } from 'vitest';
import { Vector3 } from 'three';
import { createHuman, inspectBodyBuild, readMeasuredRecipe } from '../src/core';
import { hm08 } from '../src/core/recipes/hm08';
import { legacyFixture } from './helpers/legacy-fixtures';

describe('jaw and ear surfaces', () => {
  test.each([['heroic-feminine', 'high'], ['heavy', 'low']] as const)(
    '%s spreads the turn across the jaw even when the head tilts and rotates', (preset, quality) => {
      const h = createHuman({ params: legacyFixture(preset), quality, surfaceMode: 'blockout' });
      try {
        const seam = h.seams.find(s => s.targetPart === 'body.head')!;
        for (const pose of ['rest', 'turned']) {
          if (pose === 'turned') h.setPose({ rotations: { head: [-12, 30, -7], neck: [3, 12, 3] } });
          const { jawJoin } = inspectBodyBuild(h);
          expect(jawJoin.edges).toBe(seam.targetIndices.length);
          expect(jawJoin.p95TurnDeg).toBeLessThan(18);
          const p = new Vector3(), q = new Vector3();
          for (let i = 0; i < seam.sourceIndices.length; i++) {
            const a = h.meshes[seam.sourcePart].getVertexPosition(seam.sourceIndices[i], p);
            const b = h.meshes[seam.targetPart].getVertexPosition(seam.targetIndices[i], q);
            expect(a.distanceTo(b)).toBeLessThan(1e-6);
          }
        }
      } finally { h.dispose(); }
    });

  test.each(['heroic-feminine', 'everyday'] as const)('%s keeps the folded ear attached throughout the size range', preset => {
    const h = createHuman({ params: legacyFixture(preset), quality: 'medium', surfaceMode: 'blockout' });
    try {
      const skull = h.skeleton.bones.get('head');
      const topology = h.meshes['body.head'].geometry.index!.array;
      let previous = 0;
      for (const size of [0.8, 1, 1.2]) {
        h.set('head.earSize', size);
        h.setPose({ rotations: { neck: [0, 10, 0], head: [6, 27, -3] } });
        const { ears } = inspectBodyBuild(h);
        expect(ears).toHaveLength(2);
        expect(ears[0].upperRimToLobeMm).toBeGreaterThan(previous + 5);
        for (const ear of ears) {
          expect(ear.rimToBowlMm).toBeGreaterThan(7 * size);
          expect(ear.posteriorReturnMm).toBeGreaterThan(0.6 * size);
          expect(ear.tragusToBowlMm).toBeGreaterThan(0.4 * size);
        }
        expect(Math.abs(ears[0].upperRimToLobeMm - ears[1].upperRimToLobeMm)).toBeLessThan(1);
        expect(h.skeleton.bones.get('head')).toBe(skull);
        expect(h.meshes['body.head'].geometry.index!.array).toEqual(topology);
        previous = ears[0].upperRimToLobeMm;
      }

      // A patch that merely lies against the head leaves a second boundary.
      const edges = new Map<number, number>();
      const geom = h.meshes['body.head'].geometry, count = geom.getAttribute('position').count;
      for (let i = 0; i < topology.length; i += 3) for (let j = 0; j < 3; j++) {
        const a = topology[i + j], b = topology[i + (j + 1) % 3];
        const key = Math.min(a, b) * count + Math.max(a, b);
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
      const actualBoundary = [...edges].filter(([, incidence]) => incidence !== 2).map(([key]) => key);
      const rim = h.seams.find(s => s.targetPart === 'body.head')!.targetIndices;
      const jawBoundary = rim.map((a, i) => {
        const b = rim[(i + 1) % rim.length];
        return Math.min(a, b) * count + Math.max(a, b);
      });
      expect(new Set(actualBoundary)).toEqual(new Set(jawBoundary));
    } finally { h.dispose(); }
  });

  test('a saved depth-only ear recipe still responds to its original size control', () => {
    const legacy = structuredClone(hm08);
    delete legacy.auricleMm;
    const h = createHuman({ recipe: readMeasuredRecipe(legacy), quality: 'low', surfaceMode: 'blockout' });
    try {
      const before = h.meshes['body.head'].geometry.getAttribute('position');
      h.set('head.earSize', 1.2);
      const after = h.meshes['body.head'].geometry.getAttribute('position');
      let change = 0;
      for (let i = 0; i < before.count; i++) change = Math.max(change, Math.abs(before.getX(i) - after.getX(i)));
      expect(change).toBeGreaterThan(0.003);
      expect(inspectBodyBuild(h).ears).toEqual([]);
    } finally { h.dispose(); }
  });
});
