import { afterEach, describe, expect, test } from 'vitest';
import { AnimationMixer, Object3D, Vector3 } from 'three';
import {
  BLOCKOUT_PRESETS, createHuman, elbowTestClip, inspectHuman, parameterIssues, validateBlockout,
  type HumanModel, type HumanOptions,
} from '../src/core';
import { legacyFixture } from './helpers/legacy-fixtures';

const owned: HumanModel[] = [];
function build(options: HumanOptions = {}) {
  const h = createHuman({
    surfaceMode: 'blockout',
    ...options,
    params: { 'frame.basis': 'procedural', ...options.params },
  });
  owned.push(h);
  return h;
}
afterEach(() => { owned.splice(0).forEach(h => h.dispose()); });

describe('blockout factory', () => {
  test.each(BLOCKOUT_PRESETS)('%s deforms the same measured rims and grounds the seated soles', preset => {
    const result = validateBlockout({ params: legacyFixture(preset) });
    expect(result.issues).toEqual([]);
    expect(result.poses.map(p => p.pose)).toEqual(['a-pose', 'wave', 'sit']);
    for (const pose of result.poses) {
      expect(pose.seams).toHaveLength(10);
      expect(pose.seams.every(s => s.pairs > 8 && s.maxGapMetres !== null && s.maxGapMetres < 1e-6)).toBe(true);
    }
    expect(result.clip.degrees).toBeCloseTo(-45);
    for (const y of result.poses.find(p => p.pose === 'sit')!.soleHeights) expect(y).toBeCloseTo(0, 5);
  });

  test('preserves current local pose, bones, sockets and active mixer bindings through edits', () => {
    const h = build({ surfaceMode: 'styled' });
    const savedBone = h.skeleton.bones.get('forearm.L')!;
    const prop = new Object3D();
    h.sockets['hand.L'].add(prop);
    h.root.position.set(2, 3, -1);
    h.root.rotation.y = 0.43;
    h.setPose('wave');
    const upperArm = h.getBoneRotation('upperarm.R');
    const skin = h.meshes['body.hand.L'].geometry;
    const mixer = new AnimationMixer(h.root);
    mixer.clipAction(elbowTestClip()).play();
    mixer.setTime(0.5);
    h.set('outfit.topColor', '#763da1');
    expect(h.materials.top.color.getHexString()).toBe('763da1');
    expect(h.meshes['body.hand.L'].geometry).toBe(skin);
    h.set('frame.height', 2.03);
    h.setQuality('medium');
    h.setSurfaceMode('blockout');
    mixer.setTime(0.75);
    expect(h.skeleton.bones.get('forearm.L')).toBe(savedBone);
    expect(prop.parent).toBe(h.sockets['hand.L']);
    expect(h.getBoneRotation('forearm.L')[0]).toBeCloseTo(-67.5);
    expect(h.getBoneRotation('upperarm.R')).toEqual(upperArm);
    expect(inspectHuman(h).issues).toEqual([]);
    mixer.stopAllAction(); mixer.uncacheRoot(h.root);
    h.resetPose();
    const report = inspectHuman(h);
    for (const joint of report.joints) {
      expect(new Vector3(...joint.current).distanceTo(new Vector3(...joint.rest))).toBeLessThan(0.000001);
    }
    expect(report.bounds.max[1]).toBeCloseTo(2.03, 2);
    expect(report.bounds.min[1]).toBeCloseTo(0, 5);
  });

  test('blockout has a uniform surface policy and records the same rig and topology across builds', () => {
    const a = build({ params: legacyFixture('heavy') }), b = build({ params: legacyFixture('willow') });
    expect([...a.skeleton.bones.keys()]).toEqual([...b.skeleton.bones.keys()]);
    expect(a.rigProfile).toBe(b.rigProfile);
    expect(a.root.getObjectByName('hair')).toBeUndefined();
    expect(Object.keys(a.meshes).some(name => name.startsWith('outfit.'))).toBe(false);
    expect(a.materials.skin.map).toBeNull();
    for (const name of Object.keys(a.meshes)) {
      expect(a.meshes[name].geometry.index!.array).toEqual(b.meshes[name].geometry.index!.array);
    }
    const again = build({ params: legacyFixture('heavy') });
    expect(again.meshes['body.head'].geometry.getAttribute('position').array)
      .toEqual(a.meshes['body.head'].geometry.getAttribute('position').array);
    expect(again.skeleton.rootBone).not.toBe(a.skeleton.rootBone);
  });

  test('measures a displaced limb rim and names the affected part', () => {
    const h = build();
    h.setPose('wave');
    const seam = h.seams.find(s => s.targetPart === 'body.arm.R' && s.sourcePart === 'body.torso')!;
    const pos = h.meshes[seam.targetPart].geometry.getAttribute('position');
    const vertex = seam.targetIndices[0], arm = h.meshes[seam.targetPart];
    const before = arm.getVertexPosition(vertex, new Vector3());
    pos.setX(vertex, pos.getX(vertex) + 0.015);
    const posedGap = before.distanceTo(arm.getVertexPosition(vertex, new Vector3()));
    const report = inspectHuman(h);
    const seamName = seam.sourcePart + ' / ' + seam.targetPart;
    expect(posedGap).toBeGreaterThan(0.005);
    expect(report.seams.find(s => s.part === seamName)!.maxGapMetres).toBeCloseTo(posedGap, 5);
    expect(report.issues).toContainEqual(expect.objectContaining({ check: 'seam', part: seamName }));
  });

  test('keeps the seated human on the floor after a change of leg length', () => {
    const h = build({ params: legacyFixture('heavy') });
    h.setPose('sit');
    const knee = h.getBoneRotation('shin.L');
    h.update({ 'frame.height': 2.02, 'frame.legLength': 1.11 });
    expect(inspectHuman(h).bounds.min[1]).toBeCloseTo(0, 5);
    expect(h.getBoneRotation('shin.L')).toEqual(knee);
    h.setSurfaceMode('styled');
    expect(inspectHuman(h).bounds.min[1]).toBeCloseTo(0, 5);
  });

  test('malformed input identifies the field and retains the previous shape and pose', () => {
    const h = build();
    h.setPose('sit');
    const before = h.getPose(), stored = h.serialize();
    expect(parameterIssues({ 'frame.heigth': 1.7, 'body.fat': 'high' })).toHaveLength(2);
    expect(() => h.update({ 'frame.height': 1.8, 'body.fat': NaN })).toThrow('body.fat');
    expect(() => h.setPose({ rotations: { 'thigh.L': [0, NaN, 0] } })).toThrow('thigh.L');
    expect(h.getPose()).toEqual(before);
    expect(h.serialize()).toEqual(stored);
  });

  test('inspection reports a live bone that no longer matches its profile', () => {
    const h = build();
    h.skeleton.bones.get('hand.R')!.name = 'unexpected';
    expect(inspectHuman(h).issues).toContainEqual(expect.objectContaining({ check: 'rig', part: 'hand.R' }));
  });
});
