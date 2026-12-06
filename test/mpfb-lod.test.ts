import { afterEach, describe, expect, test } from 'vitest';
import type { SkinnedMesh } from 'three';
import {
  createHuman,
  inspectHuman,
  presetParams,
  type HumanModel,
  type HumanQuality,
} from '../src/core';

const owned: HumanModel[] = [];
function build(options: Parameters<typeof createHuman>[0] = {}) {
  const h = createHuman({ surfaceMode: 'blockout', textures: false, ...options });
  owned.push(h);
  return h;
}
afterEach(() => {
  owned.splice(0).forEach((h) => h.dispose());
});

describe('MPFB Mesh Density LODs (low / medium / high)', () => {
  test('MPFB defaults to medium (canonical 26,756 tris) and legacy bases keep high default', () => {
    const mpfb = build({ params: presetParams('mpfb-neutral') });
    expect(mpfb.quality).toBe('medium');
    expect((mpfb.meshes['body.skin'] as SkinnedMesh).geometry.index!.count).toBe(26756 * 3);

    const legacy = build({ params: { 'frame.basis': 'procedural' } });
    expect(legacy.quality).toBe('high');
  });

  test('strictly increases triangle count low < medium < high for male and female builds with clean UVs and poses', () => {
    for (const [preset, expectedLowTris] of [
      ['mpfb-warrior', 3140],
      ['mpfb-dancer', 3168],
    ] as const) {
      const counts: Record<HumanQuality, number> = { low: 0, medium: 0, high: 0 };

      for (const quality of ['low', 'medium', 'high'] as const) {
        const h = build({ params: presetParams(preset), quality });
        const skin = h.meshes['body.skin'] as SkinnedMesh;
        const pos = skin.geometry.getAttribute('position');
        const uv = skin.geometry.getAttribute('uv');
        const triCount = skin.geometry.index!.count / 3;
        counts[quality] = triCount;

        // Every UV stays inside [0, 1]^2
        for (let i = 0; i < uv.count; i++) {
          const u = uv.getX(i);
          const v = uv.getY(i);
          expect(u).toBeGreaterThanOrEqual(0);
          expect(u).toBeLessThanOrEqual(1);
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
        expect(pos.count).toBe(uv.count);

        // Rest A-pose report + exact floor grounding
        const restReport = inspectHuman(h);
        expect(restReport.issues).toEqual([]);
        expect(Math.abs(restReport.bounds.min[1])).toBeLessThan(0.002);

        // Exaggerated poses remain issue-free and grounded when seated
        for (const pose of ['wave', 'guard', 'sit'] as const) {
          h.setPose(pose);
          const rep = inspectHuman(h);
          expect(rep.issues).toEqual([]);
          if (pose === 'sit') {
            expect(Math.abs(rep.bounds.min[1])).toBeLessThan(0.005);
          }
        }
      }

      expect(counts.low).toBe(expectedLowTris);
      expect(counts.medium).toBe(26756);
      expect(counts.high).toBe(107024);
      expect(counts.low).toBeLessThan(counts.medium);
      expect(counts.medium).toBeLessThan(counts.high);
    }
  });

  test('live setQuality rebuilds body, draped garments, and rigid plate armor cleanly across all densities', () => {
    const h = build({
      params: presetParams('mpfb-valkyrie'),
      quality: 'low',
      surfaceMode: 'styled',
    });

    const measure = () => {
      const rep = inspectHuman(h);
      const skinTris = rep.parts.find((p) => p.name === 'body.skin')!.triangles;
      const outfitTris = rep.parts
        .filter((p) => p.name.startsWith('garment.') || p.name.startsWith('armor.'))
        .reduce((acc, p) => acc + p.triangles, 0);
      return { skinTris, outfitTris, issues: rep.issues };
    };

    const low = measure();
    expect(low.issues).toEqual([]);
    expect(low.skinTris).toBe(3168);
    expect(low.outfitTris).toBeGreaterThan(500);

    h.setQuality('medium');
    const med = measure();
    expect(med.issues).toEqual([]);
    expect(med.skinTris).toBe(26756);
    expect(med.outfitTris).toBeGreaterThan(low.outfitTris);

    h.setQuality('high');
    const high = measure();
    expect(high.issues).toEqual([]);
    expect(high.skinTris).toBe(107024);
    expect(high.outfitTris).toBeGreaterThan(med.outfitTris);

    // Switching back down to low works cleanly and preserves zero issues under pose
    h.setQuality('low');
    h.setPose('wave');
    expect(inspectHuman(h).issues).toEqual([]);
  });
});
