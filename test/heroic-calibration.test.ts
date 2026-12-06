import { BoxGeometry, Mesh, Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { compareHeroicBuild, createHuman, inspectBodyBuild, inspectHuman } from '../src/core';
import { legacyFixture } from './helpers/legacy-fixtures';
import { measureWarriorRelief } from '../authoring/warrior-relief';
import { footFrame } from '../authoring/heroic-calibration';
import { surfaceFromMeshes, type SurfaceMesh } from '../src/core/mesh/sections';

describe('reference-calibrated heroic controls', () => {
  test('the warrior matches the cap, waist and paired front muscle probes in its registered stance', () => {
    const report = compareHeroicBuild('warrior');
    expect(report.referenceForward[2]).toBeLessThan(-0.99);
    expect(report.toeToHeelReachRatio).toBeGreaterThan(2);
    for (const m of report.measurements) {
      const tolerance = m.id === 'shoulderToWaist' ? 0.06 : 0.013;
      expect(Math.abs(m.generated - m.reference), m.id).toBeLessThan(tolerance);
    }
  });

  test('the dancer setting matches the bust, exposed waist, lateral seat and thigh profiles', () => {
    const report = compareHeroicBuild('dancer', { params: { 'body.chestShape': 0.18 } });
    expect(report.referenceForward[2]).toBeGreaterThan(0.99);
    for (const m of report.measurements) {
      const tolerance = m.id === 'waistLevel' ? 0.035 : m.id === 'outerThighPerFemur' ? 0.008 : 0.045;
      expect(Math.abs(m.generated - m.reference), m.id).toBeLessThan(tolerance);
    }
  });

  test('sole reach identifies forward after a scene rotation even when the upper body points backward', () => {
    const boxes: Mesh[] = [];
    const box = (x: number, y: number, z: number, width: number, height: number, depth: number) => {
      const m = new Mesh(new BoxGeometry(width, height, depth));
      m.position.set(x, y, z); m.updateMatrixWorld(true); boxes.push(m);
    };
    for (const side of [-1, 1]) {
      box(side * 0.13, 0.025, -0.05, 0.07, 0.05, 0.20);
      box(side * 0.13, 0.16, 0, 0.06, 0.22, 0.07);
    }
    box(0, 0.80, 0.12, 0.35, 0.40, 0.5);
    const surface = surfaceFromMeshes(boxes), up = new Vector3(0, 1, 0);
    for (const point of surface.points) point.applyAxisAngle(up, 0.73).add(new Vector3(33, 9, 60));
    expect(footFrame(surface).forward.dot(new Vector3(0, 0, -1).applyAxisAngle(up, 0.73))).toBeGreaterThan(0.9999);
    for (const mesh of boxes) mesh.geometry.dispose();
  });

  test('even a sculpted duplicate torso on the back cannot enter the anterior field', () => {
    const points: Vector3[] = [], faces: SurfaceMesh['faces'] = [];
    const n = 12;
    for (const rear of [false, true]) {
      const start = points.length;
      for (let y = 0; y <= n; y++) for (let x = 0; x <= n; x++) {
        points.push(new Vector3(-200 + x * 400 / n, 100 + y * 500 / n, rear ? -50 : 80 + 8 * Math.cos(x) * Math.sin(y)));
        if (y && x) {
          const i = start + y * (n + 1) + x;
          faces.push([i - n - 2, i - 1, i], [i - n - 2, i, i - n - 1]);
        }
      }
    }
    const measure = () => measureWarriorRelief({ points, faces }, 300, 450, 180, 320, 0);
    const original = measure();
    expect(original.rows.flat().some(v => Math.abs(v) > 0.01)).toBe(true);
    for (const p of points.slice((n + 1) ** 2)) p.z -= 90 * (1 + Math.cos(p.x / 17) * Math.sin(p.y / 23));
    expect(measure()).toEqual(original);
  });

  test.each(['low', 'medium'] as const)('the calibrated warrior keeps the inner shoulder open at %s density', quality => {
    const human = createHuman({ params: legacyFixture('heroic-masculine'), quality, surfaceMode: 'blockout' });
    try {
      for (const pose of ['a-pose', 'wave'] as const) {
        human.setPose(pose);
        expect(inspectBodyBuild(human).shoulders.map(s => s.foldedEdges)).toEqual([0, 0]);
      }
    } finally { human.dispose(); }
  });

  test('the refined front is welded, and both high controls can be posed together', () => {
    const h = createHuman({ params: { ...legacyFixture('heroic-masculine'), 'body.hourglass': 1 }, quality: 'medium', surfaceMode: 'blockout' });
    try {
      const skin = h.meshes['body.torso'].geometry, faces = skin.index!, n = skin.getAttribute('position').count;
      const incidences = new Map<number, number>(), expectedBoundary = new Set<number>();
      const key = (a: number, b: number) => Math.min(a, b) * n + Math.max(a, b);
      for (let i = 0; i < faces.count; i += 3) for (let j = 0; j < 3; j++) {
        const edge = key(faces.getX(i + j), faces.getX(i + (j + 1) % 3));
        incidences.set(edge, (incidences.get(edge) ?? 0) + 1);
      }
      for (const seam of h.seams) {
        const rim = seam.sourcePart === 'body.torso' ? seam.sourceIndices : seam.targetPart === 'body.torso' ? seam.targetIndices : [];
        rim.forEach((id, i) => expectedBoundary.add(key(id, rim[(i + 1) % rim.length])));
      }
      expect(new Set([...incidences].filter(([, count]) => count === 1).map(([id]) => id))).toEqual(expectedBoundary);
      expect(Math.max(...incidences.values())).toBe(2);
      h.setPose('wave');
      expect(inspectHuman(h).issues).toEqual([]);
    } finally { h.dispose(); }
  });
});
