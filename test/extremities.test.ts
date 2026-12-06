import { describe, expect, test, vi } from 'vitest';
import { AnimationClip, AnimationMixer, Group, LoopOnce, Matrix4, Quaternion, QuaternionKeyframeTrack, SkinnedMesh, Vector3, type BufferGeometry } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createHuman, handBones, inspectAnkle, inspectFistSilhouette, inspectHand, inspectHuman, readMeasuredRecipe, SIDES, type Side } from '../src/core';
import { hm08 } from '../src/core/recipes/hm08';
import { legacyFixture } from './helpers/legacy-fixtures';

/** A palm or sole with five capped branches is a disk with one open limb
 * rim. Isolated digit tubes can pass bounds, skin-weight and seam-distance
 * checks, so inspect indexed connectivity and edge winding directly. */
function expectDisk(geometry: BufferGeometry, rim: number[]) {
  const index = geometry.index!, count = geometry.getAttribute('position').count;
  const edges = new Map<number, { uses: number; direction: number }>();
  const neighbors = Array.from({ length: count }, () => [] as number[]);
  const key = (a: number, b: number) => Math.min(a, b) * count + Math.max(a, b);
  for (let t = 0; t < index.count; t += 3) for (let j = 0; j < 3; j++) {
    const a = index.getX(t + j), b = index.getX(t + (j + 1) % 3), k = key(a, b);
    const edge = edges.get(k) ?? { uses: 0, direction: 0 };
    edge.uses++; edge.direction += a < b ? 1 : -1;
    edges.set(k, edge); neighbors[a].push(b);
  }
  const boundary = new Set(rim.map((v, i) => key(v, rim[(i + 1) % rim.length])));
  let incorrect = 0;
  for (const [id, e] of edges) {
    if (boundary.delete(id) ? e.uses !== 1 : e.uses !== 2 || e.direction !== 0) incorrect++;
  }
  const visited = new Set<number>(), queue = [0];
  while (queue.length) {
    const v = queue.pop()!;
    if (visited.has(v)) continue;
    visited.add(v); queue.push(...neighbors[v]);
  }
  expect({ incorrect, missingEdges: boundary.size, connected: visited.size, euler: count - edges.size + index.count / 3 })
    .toEqual({ incorrect: 0, missingEdges: 0, connected: count, euler: 1 });
}

const options = { surfaceMode: 'blockout' as const, params: legacyFixture('measured-hm08'), textures: false };

describe('hands and feet', () => {
  test('each digit shares the palm or forefoot all the way to its single stitched limb rim', () => {
    const h = createHuman(options);
    try {
      for (const quality of ['high', 'low'] as const) {
        h.setQuality(quality);
        for (const side of SIDES) for (const part of ['hand','foot']) {
          const name = `body.${part}.${side}`, g = h.meshes[name].geometry;
          const seam = h.seams.find(s => s.sourcePart === name)!;
          expectDisk(g, seam.sourceIndices);
          expect(g.groups.find(group => group.materialIndex === 1)!.count).toBeGreaterThan(30);
          const tips = Object.keys(g.userData.surfaceSamples).filter(k => k.endsWith('.tip'));
          expect(tips).toHaveLength(5);
        }
      }
      const foot = h.meshes['body.foot.L'];
      const tip = (i: number) => foot.getVertexPosition(foot.geometry.userData.surfaceSamples['toe' + i + '.tip'], new Vector3());
      expect(tip(1).z - tip(5).z).toBeGreaterThan(0.030);
      const toes = h.anatomy.extremities.toes;
      const girth = (i: number) => Math.max(...toes[i].profile.bands[0].radii);
      expect(girth(0)).toBeGreaterThan(girth(4) * 1.5);
    } finally { h.dispose(); }
  });

  test('one scalar folds each hand continuously, reversibly and independently on a posed body', () => {
    const h = createHuman(options), parent = new Group();
    parent.position.set(2, 3, -1); parent.rotation.set(-0.2, 0.7, 0.3); parent.add(h.root);
    try {
      h.setPose('wave');
      const body = h.getPose().rotations, rig = h.skeleton.skeleton, mesh = h.meshes['body.hand.L'];
      const open = inspectHand(h, 'L');
      for (const side of SIDES) {
        const other: Side = side === 'L' ? 'R' : 'L';
        const readings = [0, 0.25, 0.5, 0.75, 1].map(v => {
          h.setHandCurl(side, v); expect(h.getHandCurl(other)).toBe(0);
          return inspectHand(h, side);
        });
        const fist = readings[4];
        for (const [j, f] of fist.fingers.entries()) {
          const reach = readings.map(s => s.fingers[j].tipReachMm);
          // Late flexion sometimes rolls the tip slightly outward along the
          // palm after it passes the deepest point of its arc.
          expect(reach[0]).toBeGreaterThan(reach[1]); expect(reach[1]).toBeGreaterThan(reach[2]);
          expect(reach[2]).toBeGreaterThan(reach[3]);
          const plan = h.anatomy.hands[side];
          const knuckle = plan.fingers[j].base.clone().sub(plan.wrist).dot(plan.direction) * 1000;
          expect(reach[4]).toBeGreaterThan(knuckle * 0.60);
          expect(reach[4]).toBeLessThan(knuckle * 0.92);
          const clearance = Math.min(f.tipToPalmMm, f.padToPalmMm);
          expect(clearance).toBeGreaterThan(-0.2); expect(clearance).toBeLessThan(2);
        }
        expect(fist.thumb.radialPositionMm).toBeLessThan(readings[0].thumb.radialPositionMm * 0.1);
        const thumb = Math.min(fist.thumb.padToFingersMm, fist.thumb.tipToFingersMm);
        expect(thumb).toBeGreaterThan(-0.2); expect(thumb).toBeLessThan(2);
        h.setHandCurl(side, 0.5);
        expect(inspectHand(h, side)).toEqual(readings[2]); h.setHandCurl(side, 0);
      }
      expect(inspectHand(h, 'L')).toEqual(open);
      expect(h.getPose().rotations).toEqual(body); expect(h.skeleton.skeleton).toBe(rig); expect(h.meshes['body.hand.L']).toBe(mesh);
      expect(inspectHuman(h).issues).toEqual([]);
    } finally { h.dispose(); }
  });

  test('agent poses round-trip compactly and coexist with individual bone animation and shape refits', () => {
    const h = createHuman(options), mixer = new AnimationMixer(h.root);
    try {
      h.setPose({ handCurl: { L: 0.42, R: 1 } });
      const pose = h.getPose(); expect(pose.rotations).toEqual({}); expect(pose.handCurl).toEqual({ L: 0.42, R: 1 });
      h.resetPose(); h.setPose(JSON.parse(JSON.stringify(pose))); expect(h.getPose()).toEqual(pose);
      h.update({ 'frame.height': 1.9 }); h.setQuality('medium');
      expect(h.getPose().handCurl).toEqual(pose.handCurl);
      const q = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), 0.3);
      mixer.clipAction(new AnimationClip('finger edit', 1, [
        new QuaternionKeyframeTrack('index.02.R.quaternion', [0, 1], [0, 0, 0, 1, ...q.toArray()]),
      ])).play();
      mixer.setTime(0.5);
      expect(h.getHandCurl('R')).toBeNull(); expect(h.getHandCurl('L')).toBe(0.42);
      const manual = h.getPose(), joint = h.getBoneRotation('index.02.R');
      expect(manual.handCurl).toEqual({ L: 0.42 }); expect(manual.rotations['index.02.R']).toEqual(joint);
      h.setQuality('low'); expect(h.getBoneRotation('index.02.R')).toEqual(joint);
      h.setPose(manual); expect(h.getBoneRotation('index.02.R')[0]).toBeCloseTo(joint[0], 8);
      expect(() => h.setHandCurl('R', NaN)).toThrow(/finite/);
      expect(h.getHandCurl('R')).toBeNull();
      h.setPose('guard'); expect(h.getPose().handCurl).toEqual({ L: 1, R: 1 });
    } finally { mixer.stopAllAction(); mixer.uncacheRoot(h.root); h.dispose(); }
  });

  test('previous recipes inherit the measured extremities and errors identify an incomplete digit', () => {
    const legacy = structuredClone(hm08); delete legacy.extremities;
    const h = createHuman({ ...options, recipe: readMeasuredRecipe(legacy) });
    try {
      h.setHandCurl('R', 1);
      expect(inspectHand(h, 'R').fingers.every(f => Number.isFinite(f.tipToPalmMm))).toBe(true);
      const edit = structuredClone(hm08); edit.extremities!.fingers.ring.bands[1].radii[0] = 0;
      expect(() => readMeasuredRecipe(edit)).toThrow(/extremities.fingers.ring/);
    } finally { h.dispose(); }
  });

  test('the two exportable clips reproduce the scalar handle on their own bones', () => {
    const h = createHuman(options), mixer = new AnimationMixer(h.root);
    try {
      h.setPose('wave'); h.setHandCurl('R', 1);
      const body = h.getBoneRotation('forearm.R'), targets = handBones('L');
      h.setHandCurl('L', 0.5);
      const expected = targets.map(id => h.skeleton.bones.get(id)!.quaternion.clone());
      const clip = h.getHandCurlClip('L');
      expect(clip.name).toBe('hand.close.L'); expect(h.getHandCurlClip('R').name).toBe('hand.close.R');
      expect(clip.duration).toBe(1);
      expect(clip.tracks.map(t => t.name).sort()).toEqual([...targets.map(id => id + '.quaternion'), 'body.hand.L.morphTargetInfluences'].sort());
      expect(h.getHandCurl('L')).toBe(0.5);
      h.setHandCurl('L', 0); mixer.clipAction(clip).play(); mixer.setTime(0.5);
      targets.forEach((id, i) => expect(Math.abs(expected[i].dot(h.skeleton.bones.get(id)!.quaternion))).toBeCloseTo(1, 6));
      expect(h.getHandCurl('R')).toBe(1); expect(h.getBoneRotation('forearm.R')).toEqual(body);
    } finally { mixer.stopAllAction(); mixer.uncacheRoot(h.root); h.dispose(); }
  });

  test('the ankle skin stays outward across the join in extension, flexion and lateral roll', () => {
    const h = createHuman(options);
    try {
      for (const quality of ['high','low'] as const) {
        h.setQuality(quality);
        for (const side of SIDES) for (const angle of [0,-22,22]) {
          h.setBoneRotation(`foot.${side}`, [angle, 0, angle * (side === 'L' ? 0.38 : -0.38)]);
          const ankle = inspectAnkle(h, side);
          expect(ankle.edges).toBeGreaterThan(150);
          expect(ankle.foldedEdges).toBe(0);
          expect(ankle.maxTurnDeg).toBeLessThan(80);
        }
      }
      const edit = structuredClone(hm08);
      edit.extremities!.foot = edit.extremities!.foot.filter(b => b.height <= edit.extremities!.ankleHeight * 0.90);
      for (const b of edit.extremities!.foot) delete b.outline;
      const legacy = createHuman({ ...options, recipe: edit });
      try { expect(inspectAnkle(legacy,'L').foldedEdges).toBe(0); } finally { legacy.dispose(); }
    } finally { h.dispose(); }
  });

  test('the closed thumb bears on the fingers and the fist silhouettes stay packed', () => {
    const h = createHuman(options);
    try {
      for (const side of SIDES) {
        for (const amount of [0.65,0.8,0.9,0.95]) {
          h.setHandCurl(side, amount);
          expect(inspectHand(h, side).thumb.minimumSkinMm).toBeGreaterThan(-0.8);
        }
        h.setHandCurl(side, 1);
        const fist = inspectHand(h,side), projected = inspectFistSilhouette(h,side);
        expect(fist.thumb.minimumSkinMm).toBeGreaterThan(-0.8);
        expect(fist.thumb.closestPadMm).toBeLessThan(1.6);
        expect(projected.radial.largestPocketMm2).toBeLessThan(9);
        expect(projected.distal.largestPocketMm2).toBeLessThan(12);
        expect(h.meshes[`body.hand.${side}`].morphTargetInfluences![0]).toBe(1);
        h.setHandCurl(side, 0);
        expect(h.meshes[`body.hand.${side}`].morphTargetInfluences![0]).toBe(0);
      }
    } finally { h.dispose(); }
  });

  test.each([
    ['measured-hm08', 'high'], ['willow', 'medium'], ['heavy', 'low'],
  ] as const)('%s keeps the proximal thumb shaft supported at %s density', (preset, quality) => {
    const h = createHuman({ ...options, params: legacyFixture(preset), quality });
    try {
      h.setPose('wave');
      for (const side of SIDES) {
        for (const amount of [0, 0.5, 0.75, 0.9, 1, 0]) {
          h.setHandCurl(side, amount);
          const { thumb } = inspectHand(h, side);
          expect(thumb.shaft.some(s => s.t === 0.52)).toBe(true);
          for (const s of thumb.shaft) {
            expect(s.widthMm / s.openWidthMm).toBeGreaterThan(0.83);
            if (amount === 0) expect(s.widthMm).toBeCloseTo(s.openWidthMm, 3);
          }
          expect(thumb.minimumSkinMm).toBeGreaterThan(-1);
        }
      }
    } finally { h.dispose(); }
  });

  test('each wrist-local GLB replays the same skinned surface and correction as the full rig', async () => {
    // Three's GLB writer reads browser Blobs. Node supplies Blob.arrayBuffer.
    vi.stubGlobal('FileReader', class {
      result?: ArrayBuffer; onloadend?: () => void;
      async readAsArrayBuffer(blob: Blob) { this.result = await blob.arrayBuffer(); this.onloadend?.(); }
    });
    const h = createHuman(options);
    try {
      h.setPose('wave');
      for (const side of SIDES) {
        h.setHandCurl(side, 0.35);
        const before = h.getPose(), data = await h.exportHandGLB(side);
        expect(h.getPose()).toEqual(before);
        const loaded = await new GLTFLoader().parseAsync(data, '');
        const clip = loaded.animations[0], meshes: SkinnedMesh[] = [];
        loaded.scene.traverse(o => { if (o instanceof SkinnedMesh) meshes.push(o); });
        expect(loaded.animations.map(a => a.name)).toEqual(['hand.close.' + side]);
        expect(meshes.length).toBeGreaterThan(0);
        expect(meshes[0].skeleton.bones).toHaveLength(16);
        expect(meshes[0].skeleton.bones[0].position.length()).toBeLessThan(1e-7);
        const mixer = new AnimationMixer(loaded.scene), action = mixer.clipAction(clip);
        const plan = h.anatomy.hands[side], wrist = h.skeleton.bones.get(`hand.${side}`)!;
        const toLocal = new Matrix4().makeBasis(plan.direction.clone().cross(plan.palmNormal), plan.direction, plan.palmNormal).invert();
        const live = h.meshes[`body.hand.${side}`];
        action.setLoop(LoopOnce, 1); action.clampWhenFinished = true; action.play(); action.paused = true;
        for (const curl of [0, 0.35, 0.5, 1]) {
          action.time = curl; mixer.update(0); loaded.scene.updateMatrixWorld(true); h.setHandCurl(side, curl);
          const xform = toLocal.clone().multiply(wrist.matrixWorld.clone().invert()).multiply(live.matrixWorld);
          const mesh = meshes[0], p = new Vector3(), q = new Vector3();
          expect(mesh.morphTargetInfluences![0]).toBeCloseTo(live.morphTargetInfluences![0], 2);
          // Each material primitive uses the same position/skin accessor.
          for (const id of Object.values(live.geometry.userData.surfaceSamples) as number[]) {
            mesh.getVertexPosition(id, p).applyMatrix4(mesh.matrixWorld);
            live.getVertexPosition(id, q).applyMatrix4(xform);
            expect(p.distanceTo(q)).toBeLessThan(0.0003);
          }
        }
        mixer.stopAllAction();
        for (const mesh of meshes) { mesh.geometry.dispose(); mesh.skeleton.dispose(); }
      }
    } finally { h.dispose(); vi.unstubAllGlobals(); }
  }, 20000);

  test('styled soles and boot shafts follow their own ankle and flex over the toes', () => {
    const h = createHuman({ ...options, surfaceMode: 'styled', params: { ...options.params, 'outfit.shoes': 'boots' } });
    try {
      for (const side of SIDES) {
        const foot = h.anatomy.feet[side], sole = h.meshes[`outfit.sole.${side}`], boot = h.meshes[`outfit.shoe.${side}`];
        // The outsole follows the measured, asymmetric foot. The base of the
        // shaft is centred on its own ankle and the cuff tracks the calf axis.
        expect(Math.abs(sole.geometry.boundingBox!.getCenter(new Vector3()).x - foot.ankle.x)).toBeLessThan(foot.width * 0.18);
        const samples=boot.geometry.userData.surfaceSamples, positions=boot.geometry.getAttribute('position');
        expect(positions.getX(samples.shaftBase)).toBeCloseTo(foot.ankle.x,5);
        const {knee}=h.anatomy.legs[side], height=positions.getY(samples.shaftTop);
        const t=(height-foot.ankle.y)/(knee.y-foot.ankle.y);
        expect(positions.getX(samples.shaftTop)).toBeCloseTo(foot.ankle.x+(knee.x-foot.ankle.x)*t,5);
        const p = new Vector3(), pos = sole.geometry.getAttribute('position');
        let front = 0;
        for (let i = 1; i < pos.count; i++) if (pos.getZ(i) > pos.getZ(front)) front = i;
        const start = sole.getVertexPosition(front, p).clone();
        h.setBoneRotation(`toe.${side}`, [-18, 0, 0]);
        expect(sole.getVertexPosition(front, p).distanceTo(start)).toBeGreaterThan(0.008);
      }
    } finally { h.dispose(); }
  });
});
