import { Vector3 } from 'three';
import { describe, expect, test } from 'vitest';
import { createHuman, inspectBodyBuild, inspectHuman } from '../src/core';
import { legacyFixture } from './helpers/legacy-fixtures';

describe('continuous RPG builds', () => {
  test.each(['everyday', 'measured-hm08'] as const)('%s interpolates shoulder, chest, waist, hip and upper-arm measurements', preset => {
    const human = createHuman({ params: legacyFixture(preset), quality: 'medium', surfaceMode: 'blockout' });
    try {
      const base = inspectBodyBuild(human).rest;
      expect(human.params['body.heroicMuscle']).toBe(0);
      expect(human.params['body.hourglass']).toBe(0);
      const indices = human.meshes['body.neck'].geometry.index!.array;
      for (const control of ['body.heroicMuscle', 'body.hourglass'] as const) {
        let previous = base;
        for (const value of [0.25, 0.5, 0.75, 1]) {
          human.set(control, value);
          const report = inspectBodyBuild(human), shape = report.rest;
          expect(report.neck.foldedEdges).toBe(0);
          expect(report.shoulders.map(s => s.foldedEdges)).toEqual([0, 0]);
          if (control === 'body.heroicMuscle') {
            expect(shape.bicepsGirthMm).toBeGreaterThan(previous.bicepsGirthMm);
            expect(shape.shoulderJointWidthMm).toBeGreaterThan(previous.shoulderJointWidthMm);
            expect(shape.chest.widthMm / shape.waist.widthMm).toBeGreaterThan(previous.chest.widthMm / previous.waist.widthMm);
          } else {
            expect(shape.hips.widthMm).toBeGreaterThan(previous.hips.widthMm);
            expect(shape.waist.widthMm).toBeLessThan(previous.waist.widthMm);
            expect(shape.chest.depthMm).toBeGreaterThan(previous.chest.depthMm);
          }
          previous = shape;
        }
        if (control === 'body.heroicMuscle') expect(previous.bicepsGirthMm).toBeGreaterThan(base.bicepsGirthMm * 1.30);
        else expect(previous.hips.widthMm / previous.waist.widthMm).toBeGreaterThan(1.45);
        expect(human.meshes['body.neck'].geometry.index!.array).toEqual(indices);
        human.set(control, 0);
      }
      expect(inspectBodyBuild(human).rest).toEqual(base);
    } finally { human.dispose(); }
  });

  test.each(['everyday', 'measured-hm08'] as const)('%s keeps the jaw and shoulder skin continuous with the width and build controls stacked', preset => {
    const human = createHuman({ quality: 'low', surfaceMode: 'blockout', params: { ...legacyFixture(preset),
      'body.heroicMuscle': 1, 'body.hourglass': 1, 'body.muscle': 1, 'body.armGirth': 1.15, 'body.shoulderWidth': 1.18 } });
    try {
      for (const pose of ['a-pose', 'wave'] as const) {
        human.setPose(pose);
        human.setBoneRotation('head', [-8, 24, -5]);
        const report = inspectBodyBuild(human);
        expect([report.neck, ...report.shoulders].map(s => s.foldedEdges)).toEqual([0, 0, 0]);
        expect(inspectHuman(human).seams.every(s => s.maxGapMetres !== null && s.maxGapMetres < 1e-6)).toBe(true);
      }
    } finally { human.dispose(); }
  });

  test('the shirt, sleeve and trousers share their fitted edges when the joints move', () => {
    const human = createHuman({ quality: 'medium', surfaceMode: 'styled', textures: false,
      params: { ...legacyFixture('heroic-feminine'), 'body.heroicMuscle': 0.75 } });
    try {
      for (const [bodyPart, limbPart, pose] of [['top', 'sleeve.R', 'wave'], ['bottom', 'pant.L', 'sit']] as const) {
        const body = human.meshes['outfit.' + bodyPart], limb = human.meshes['outfit.' + limbPart];
        const a = body.geometry.getAttribute('position'), b = limb.geometry.getAttribute('position');
        const point = new Vector3(), keys = new Map<string, number>();
        const key = (p: Vector3) => p.toArray().map(n => n.toFixed(6)).join('/');
        for (let i = 0; i < a.count; i++) keys.set(key(point.fromBufferAttribute(a, i)), i);
        human.setPose(pose);
        let shared = 0;
        for (let i = 0; i < b.count; i++) {
          const match = keys.get(key(point.fromBufferAttribute(b, i)));
          if (match === undefined) continue;
          expect(body.getVertexPosition(match, new Vector3()).distanceTo(limb.getVertexPosition(i, point))).toBeLessThan(1e-6);
          shared++;
        }
        expect(shared).toBeGreaterThanOrEqual(14);
      }
    } finally { human.dispose(); }
  });
});
