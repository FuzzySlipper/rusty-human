import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { Vector3 } from 'three';
import { createHuman, inspectHuman, readMeasuredRecipe, validateBlockout } from '../src/core';
import { legacyFixture } from './helpers/legacy-fixtures';
import { hm08 } from '../src/core/recipes/hm08';
import { readReferenceObj } from '../authoring/reference-mesh';
import { measureHm08 } from '../authoring/measure-hm08';
import { formatRecipe } from '../authoring/recipe-file';
import { compareFit } from '../authoring/compare-fit';

const source = readReferenceObj(readFileSync(new URL('../authoring/references/hm08.obj', import.meta.url), 'utf8'));

describe('reference-to-recipe', () => {
  test('the pinned skin and landmark groups reproduce the checked-in recipe', () => {
    const measured = measureHm08(source);
    expect(source.points.length).toBe(13380);
    expect(source.faces.length).toBe(26756);
    expect(formatRecipe(readMeasuredRecipe(measured)))
      .toBe(readFileSync(new URL('../src/core/recipes/hm08.json', import.meta.url), 'utf8'));
  });

  test('measured forms improve held-out skin probes independently of global forward placement', () => {
    const report = compareFit(source, hm08);
    for (const region of ['head', 'trunk', 'arm', 'leg'] as const) {
      const before = report.original[region], after = report.measured[region];
      expect(after.commonHits).toBe(before.commonHits);
      expect(after.commonHits).toBeGreaterThan(after.probes * 0.80);
      expect(after.meanMm!).toBeLessThan(before.meanMm! / 2);
      expect(after.p90Mm!).toBeLessThan(before.p90Mm!);
      expect(after.misses).toBeLessThanOrEqual(before.misses);
    }
    for (const region of ['hand', 'foot'] as const) {
      const score = report.measured[region];
      expect(score.commonHits).toBe(384);
      expect(score.meanMm!).toBeLessThan(region === 'hand' ? 1.5 : 2.5);
      expect(score.p90Mm!).toBeLessThan(region === 'hand' ? 3 : 6);
    }
  });

  test('a recipe edit changes generated geometry using the factory rig', () => {
    const edit = structuredClone(hm08);
    const armSection = edit.arm.find(row => row.t === 0.52)!;
    armSection.radii = armSection.radii.map(r => 1.3 * r);
    const opts = { params: { 'frame.height': 1.75 }, surfaceMode: 'blockout' as const };
    const original = createHuman({ ...opts, recipe: hm08 }), edited = createHuman({ ...opts, recipe: edit });
    try {
      const mesh = (h: typeof original) => h.meshes['body.arm.L'].geometry;
      const pos = (h: typeof original) => mesh(h).getAttribute('position');
      const a = new Vector3(), b = new Vector3();
      let displacement = 0;
      for (let i = 0; i < pos(original).count; i++) {
        displacement = Math.max(displacement, a.fromBufferAttribute(pos(original), i).distanceTo(b.fromBufferAttribute(pos(edited), i)));
      }
      expect(displacement).toBeGreaterThan(0.01);
      expect(mesh(edited).index!.array).toEqual(mesh(original).index!.array);
      expect(edited.rigProfile).toBe(original.rigProfile);
      expect(edited.anatomy.joints.get('hand.L')!.distanceTo(new Vector3(...hm08.landmarksMm.wrist).multiplyScalar(0.001))).toBeLessThan(0.0001);
      const saved = edited.skeleton.bones.get('upperarm.R');
      edited.setPose('wave');
      edited.update({ 'body.shoulderWidth': 1.12, 'head.width': 1.08, 'frame.height': 1.9 });
      expect(edited.skeleton.bones.get('upperarm.R')).toBe(saved);
      expect(edited.getBoneRotation('upperarm.R')[2]).toBeCloseTo(-112);
      expect(inspectHuman(edited).issues).toEqual([]);
    } finally { original.dispose(); edited.dispose(); }
  });

  test('the normal preset and pose suite work at all three mesh densities', () => {
    const params = legacyFixture('measured-hm08');
    expect(params['frame.basis']).toBe('hm08');
    for (const quality of ['low','medium','high'] as const) {
      const result = validateBlockout({ params, quality });
      expect(result.issues).toEqual([]);
      expect(result.poses[2].seams.every(s => s.maxGapMetres !== null && s.maxGapMetres < 1e-6)).toBe(true);
    }
  });

  test('a face patch cannot project a chin row across the throat', () => {
    const human = createHuman({ params: legacyFixture('measured-hm08'), surfaceMode: 'blockout' });
    try {
      let largest = 0;
      const head = human.anatomy.head;
      for (let i = 0; i < 24; i++) {
        const a = head.sectionAt(0.84 + i / 150), b = head.sectionAt(0.84 + (i + 1) / 150);
        for (let j = 0; j <= 64; j++) {
          const theta = j * Math.PI / 64;
          const first = a.outline!(theta), next = b.outline!(theta);
          largest = Math.max(largest, Math.hypot(first.x - next.x, a.y + (first.y ?? 0) - b.y - (next.y ?? 0),
            a.centerZ + first.z - b.centerZ - next.z));
        }
      }
      expect(largest).toBeLessThan(0.018);
    } finally { human.dispose(); }
  });
});
