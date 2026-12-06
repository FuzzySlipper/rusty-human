import { describe, expect, test } from 'vitest';
import { snapshot } from '../authoring/orbit/surface';
import { captureOutfit, createHuman, readCapturedOutfit, registerRaw, type HumanModel, type RawMesh } from '../src/core';

// A dressed figure stands in for a mesher's output: only its outer hull, in a
// frame that has drifted from ours (meshers return their own scale and yaw).
const params = { 'frame.basis': 'procedural', 'outfit.top': 'longsleeve', 'outfit.bottom': 'jeans', 'outfit.shoes': 'boots', 'outfit.fit': 0.6,
  'style.hairStyle': 'buzz' } as const;
const COVERED = ['body.torso', 'body.arm.L', 'body.arm.R', 'body.leg.L', 'body.leg.R', 'body.foot.L', 'body.foot.R'];

function outerHull(h: HumanModel, drift = { scale: 1, yawDeg: 0, translation: [0, 0, 0] }): RawMesh {
  const hidden = COVERED.filter(n => h.meshes[n]?.visible);
  for (const n of hidden) h.meshes[n].visible = false;
  const surface = snapshot(h, false);
  for (const n of hidden) h.meshes[n].visible = true;
  // body = scale * R(yaw) * raw + translation, so raw = R(-yaw) (body - translation) / scale.
  const [tx, ty, tz] = drift.translation, c = Math.cos(-drift.yawDeg * Math.PI / 180), s = Math.sin(-drift.yawDeg * Math.PI / 180);
  const positions = new Float32Array(surface.points.length);
  for (let i = 0; i < positions.length; i += 3) {
    const x = (surface.points[i] - tx) / drift.scale, y = (surface.points[i + 1] - ty) / drift.scale, z = (surface.points[i + 2] - tz) / drift.scale;
    positions[i] = c * x + s * z; positions[i + 1] = y; positions[i + 2] = -s * x + c * z;
  }
  return { positions, indices: surface.faces };
}

const median = (values: number[]) => [...values].sort((a, b) => a - b)[values.length >> 1];

describe('clothing capture', () => {
  test('registers a drifted hull, measures the clothes, wears them and grades them onto another build', () => {
    const dressed = createHuman({ params, quality: 'low', surfaceMode: 'styled', textures: false });
    // The shod body: its feet are the toe-less ones the boots enclose.
    const body = createHuman({ params, quality: 'low', surfaceMode: 'styled', textures: false });
    const drift = { scale: 1.04, yawDeg: 3, translation: [0.02, -0.01, 0.03] };
    const { outfit, report } = captureOutfit(body, outerHull(dressed, drift), { covered: ['body.foot.L', 'body.foot.R'] });
    try {
      const r = report.registration;
      expect(Math.abs(r.scale - drift.scale)).toBeLessThan(1e-3);
      expect(Math.abs(r.yawDeg - drift.yawDeg)).toBeLessThan(0.1);
      r.translation.forEach((v, i) => expect(Math.abs(v - drift.translation[i])).toBeLessThan(1e-3));

      // Shirt, jeans and boots cover their parts; the neck stays bare.
      expect(report.parts['body.torso'].coverage).toBeGreaterThan(0.95);
      for (const part of ['body.arm.L', 'body.arm.R', 'body.leg.L', 'body.leg.R', 'body.foot.L', 'body.foot.R']) {
        expect(report.parts[part].coverage).toBeGreaterThan(0.99);
      }
      expect(report.parts['body.neck'].coverage).toBe(0);
      for (const part of Object.values(report.parts)) expect(part.hangingFraction).toBe(0);
      expect(outfit.toes).toBe(false);
      const stored = readCapturedOutfit(JSON.parse(JSON.stringify(outfit)));

      // Worn, the rebuilt garment reads back as the same heights it was built from.
      const worn = createHuman({ params, quality: 'low', surfaceMode: 'styled', textures: false, outfit: stored });
      try {
        expect(Object.keys(worn.meshes).filter(n => n.startsWith('outfit.')).sort())
          .toEqual(COVERED.map(n => 'outfit.capture.' + n.slice(5)).sort());
        const again = captureOutfit(body, outerHull(worn), { registered: true, covered: ['body.foot.L', 'body.foot.R'] }).outfit;
        for (const part of ['body.torso', 'body.arm.L', 'body.leg.R'] as const) {
          const a = outfit.parts[part]!.heights, b = again.parts[part]!.heights;
          expect(median(a.map((h, i) => Math.abs(h - b[i])))).toBeLessThan(0.003);
        }
      } finally { worn.dispose(); }

      // The outfit is indexed by skin vertex, so it grades onto a heavier build
      // and still stands off that build's skin.
      const heavy = createHuman({ params: { ...params, 'body.heroicMuscle': 0.5, 'body.fat': 0.6 },
        quality: 'low', surfaceMode: 'styled', textures: false, outfit: stored });
      try {
        const graded = captureOutfit(heavy, outerHull(heavy), { registered: true }).report.parts;
        for (const part of ['body.torso', 'body.arm.L', 'body.leg.L'] as const) {
          expect(graded[part].coverage).toBeGreaterThan(0.95);
          expect(graded[part].meanHeightMm).toBeGreaterThan(outfit.ease * 1000);
        }
      } finally { heavy.dispose(); }
    } finally { dressed.dispose(); body.dispose(); }
  }, 120_000);

  test('registration holds under surface jitter', () => {
    const dressed = createHuman({ params, quality: 'low', surfaceMode: 'styled', textures: false });
    try {
      const drift = { scale: 0.95, yawDeg: -6, translation: [-0.03, 0.02, 0.05] };
      const raw = outerHull(dressed, drift);
      // 3 mm of jitter per welded point, the grain of a mesher's surface.
      let seed = 11;
      const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.003;
      const offsets = new Map<string, number[]>();
      for (let i = 0; i < raw.positions.length; i += 3) {
        const key = Array.from(raw.positions.subarray(i, i + 3), v => v.toFixed(5)).join();
        if (!offsets.has(key)) offsets.set(key, [random(), random(), random()]);
        offsets.get(key)!.forEach((d, k) => { raw.positions[i + k] += d; });
      }
      const r = registerRaw(dressed, raw).report;
      expect(Math.abs(r.scale - drift.scale)).toBeLessThan(0.003);
      expect(Math.abs(r.yawDeg - drift.yawDeg)).toBeLessThan(0.3);
      r.translation.forEach((v, i) => expect(Math.abs(v - drift.translation[i])).toBeLessThan(0.004));
    } finally { dressed.dispose(); }
  }, 60_000);

  test('a captured outfit refuses a body at another quality', () => {
    const low = createHuman({ params, quality: 'low', surfaceMode: 'styled', textures: false });
    try {
      const { outfit } = captureOutfit(low, outerHull(low), { registered: true });
      expect(() => createHuman({ params, quality: 'medium', surfaceMode: 'styled', textures: false, outfit }))
        .toThrow(/captured at/);
    } finally { low.dispose(); }
  }, 60_000);
});
