import { AnimationClip, AnimationMixer, Quaternion, QuaternionKeyframeTrack, Vector3 } from 'three';
import { createHuman, type HumanOptions } from './human';
import { inspectHuman, type Diagnostic } from './inspection';
import { inspectHand } from './hand-inspection';
import { inspectBodyBuild } from './build-inspection';
import { inspectAnkle } from './ankle-inspection';
import { inspectFistSilhouette } from './hand-silhouette';
import { SIDES } from './rig/bones';

export const BLOCKOUT_PRESETS = ['heavy', 'willow', 'measured-hm08', 'heroic-masculine', 'heroic-feminine'] as const;
export const BLOCKOUT_POSES = ['a-pose', 'wave', 'sit'] as const;
export const MPFB_VALIDATE_POSES = ['a-pose', 'portrait', 'wave', 'sit'] as const;

export function validateMpfbHuman(options: HumanOptions = {}) {
  const human = createHuman({ surfaceMode: 'styled', textures: false, ...options });
  const h = human.anatomy.height;
  const issues: Diagnostic[] = [];
  try {
    const poses = MPFB_VALIDATE_POSES.map((pose) => {
      human.setPose(pose);
      const report = inspectHuman(human);
      issues.push(...report.issues.map((issue) => ({ ...issue, part: `${pose}/${issue.part}` })));
      const soleParts = report.parts.filter(
        (p) => p.name.startsWith('outfit.shoe.') || p.name.startsWith('outfit.sole.'),
      );
      const floorParts = soleParts.length
        ? soleParts
        : report.parts.filter((p) => p.name === 'body.skin');
      const soleMinY = floorParts.length
        ? Math.min(...floorParts.map((p) => p.bounds.min[1]))
        : report.bounds.min[1];
      if (Math.abs(soleMinY) > 0.008) {
        issues.push({
          check: 'pose',
          part: `${pose}/soles`,
          message: `sole height at ${(soleMinY * 1000).toFixed(1)} mm (expected within ±8 mm of floor)`,
        });
      }
      const totalVerts = report.parts.reduce((acc, p) => acc + p.vertices, 0);
      const totalTris = report.parts.reduce((acc, p) => acc + p.triangles, 0);
      return {
        pose,
        bounds: report.bounds,
        soleMinY,
        parts: report.parts.length,
        vertices: totalVerts,
        triangles: totalTris,
      };
    });
    human.resetPose();
    return {
      rigProfile: human.rigProfile,
      basis: 'mpfb' as const,
      archetype: human.params['body.archetype'],
      heightMetres: h,
      bones: human.skeleton.skeleton.bones.length,
      poses,
      issues,
    };
  } finally {
    human.dispose();
  }
}

export function elbowTestClip(): AnimationClip {
  const end = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  return new AnimationClip('elbow-flexion', 1, [
    new QuaternionKeyframeTrack('forearm.L.quaternion', [0, 1], [0, 0, 0, 1, ...end.toArray()]),
  ]);
}

/** Each run owns and disposes its subject. Live studio inspection never
 * changes the character's current pose or mixer time. */
export function validateBlockout(options: HumanOptions = {}) {
  const human = createHuman({ surfaceMode: 'blockout', ...options });
  const h = human.anatomy.height;
  const issues: Diagnostic[] = [];
  const hand = human.meshes['body.hand.R'], foot = human.meshes['body.foot.L'];
  const restHand = hand.getVertexPosition(0, new Vector3()), restFoot = foot.getVertexPosition(0, new Vector3());
  const at = (name: 'hand.R' | 'upperarm.R' | 'shin.L' | 'thigh.L') =>
    human.skeleton.bones.get(name)!.getWorldPosition(new Vector3());
  const mixer = new AnimationMixer(human.root);
  try {
    const poses = BLOCKOUT_POSES.map(pose => {
      human.setPose(pose);
      const report = inspectHuman(human);
      issues.push(...report.issues.map(issue => ({ ...issue, part: pose + '/' + issue.part })));
      const wristAboveShoulder = at('hand.R').y - at('upperarm.R').y;
      const kneeForwardOfHip = at('shin.L').z - at('thigh.L').z;
      const handTravel = hand.getVertexPosition(0, new Vector3()).distanceTo(restHand);
      const footTravel = foot.getVertexPosition(0, new Vector3()).distanceTo(restFoot);
      const soleHeights = report.parts.filter(part => part.name.startsWith('body.foot.')).map(part => part.bounds.min[1]);
      if (pose === 'wave' && (wristAboveShoulder < h * 0.05 || handTravel < h * 0.2)) {
        issues.push({ check: 'pose', part: 'wave/hand.R', message: 'raised hand did not clear the shoulder' });
      }
      if (pose === 'sit' && (kneeForwardOfHip < h * 0.12 || footTravel < h * 0.08 || soleHeights.some(y => Math.abs(y) > 0.002))) {
        issues.push({ check: 'pose', part: 'sit/foot.L', message: 'seated leg did not flex and reach the floor' });
      }
      return { pose, wristAboveShoulder, kneeForwardOfHip, handTravel, footTravel, soleHeights, bounds: report.bounds, seams: report.seams };
    });
    human.resetPose();
    const bodyBuild = (['rest', 'look-and-lift', 'wave'] as const).map(pose => {
      if (pose === 'wave') human.setPose('wave');
      if (pose === 'look-and-lift') human.setPose({ rotations: { head: [-8, 24, -5], neck: [0, 8, 2], 'upperarm.L': [0, 0, 32] } });
      const report = inspectBodyBuild(human);
      if (report.jawJoin.p95TurnDeg > 25) {
        issues.push({ check: 'seam', part: pose + '/jaw', message: `jaw-to-neck rim turns ${report.jawJoin.p95TurnDeg.toFixed(1)}° at the 95th percentile` });
      }
      for (const [part, turns] of [['neck', report.neck], ...report.shoulders.map(s => [`shoulder.${s.side}`, s] as const)] as const) {
        if (turns.foldedEdges) issues.push({ check: 'seam', part: `${pose}/${part}`,
          message: `${turns.foldedEdges} skin edges folded past 90°, maximum turn ${turns.maxTurnDeg.toFixed(1)}°` });
      }
      return { pose, ...report };
    });
    human.resetPose();
    const hands = SIDES.map(side => {
      const sweep = [0, 0.5, 1].map(curl => {
        human.setHandCurl(side, curl);
        return inspectHand(human, side);
      });
      const [open, half, fist] = sweep;
      for (const [i, finger] of fist.fingers.entries()) {
        const reach = [open.fingers[i].tipReachMm, half.fingers[i].tipReachMm, finger.tipReachMm];
        const gap = Math.min(finger.tipToPalmMm, finger.padToPalmMm);
        const plan = human.anatomy.hands[side];
        const knuckle = plan.fingers[i].base.clone().sub(plan.wrist).dot(plan.direction) * 1000;
        if (!(reach[0] > reach[1] && reach[1] > reach[2] && reach[2] > knuckle * 0.55 && reach[2] < knuckle * 0.96
          && gap > -0.003 * open.palmLengthMm && gap < 0.035 * open.palmLengthMm)) {
          issues.push({ check: 'hand', part: `hand.${side}/${finger.name}`,
            message: `open/half/fist reach ${reach.map(v => v.toFixed(1)).join('/')} mm, fist clearance ${gap.toFixed(2)} mm` });
        }
      }
      const thumbGap = fist.thumb.closestPadMm;
      for (const row of fist.thumb.shaft) {
        if (row.widthMm < row.openWidthMm * 0.83) {
          issues.push({ check: 'hand', part: `hand.${side}/thumb`,
            message: `thumb shaft at ${Math.round(100 * row.t)}% narrows from ${row.openWidthMm.toFixed(1)} to ${row.widthMm.toFixed(1)} mm` });
          break;
        }
      }
      if (!(fist.thumb.minimumSkinMm > -0.012 * open.palmLengthMm && thumbGap < 0.020 * open.palmLengthMm
        && Math.min(fist.thumb.tipToFingersMm, fist.thumb.padToFingersMm) < 0.08 * open.palmLengthMm
        && fist.thumb.radialPositionMm < open.thumb.radialPositionMm * 0.5)) {
        issues.push({ check: 'hand', part: `hand.${side}/thumb`, message: `opposed thumb clearance ${thumbGap.toFixed(2)} mm` });
      }
      const silhouette = inspectFistSilhouette(human, side);
      human.setHandCurl(side, 0);
      return { side, sweep, silhouette };
    });
    const ankles = SIDES.map(side => {
      const sweep = [0, -22, 22].map(pitchDegrees => {
        human.setBoneRotation(`foot.${side}`, [pitchDegrees, 0, 0]);
        const report = inspectAnkle(human, side);
        if (report.foldedEdges) issues.push({ check: 'seam', part: `ankle.${side}`,
          message: `${report.foldedEdges} edges fold past 90° at ${pitchDegrees}° ankle pitch` });
        return { pitchDegrees, ...report };
      });
      human.setBoneRotation(`foot.${side}`, [0,0,0]);
      return { side, sweep };
    });
    const left = human.meshes['body.hand.L'];
    const before = left.getVertexPosition(0, new Vector3());
    mixer.clipAction(elbowTestClip()).play();
    mixer.setTime(0.5);
    human.root.updateMatrixWorld(true);
    const degrees = human.getBoneRotation('forearm.L')[0];
    const travel = left.getVertexPosition(0, new Vector3()).distanceTo(before);
    if (Math.abs(degrees + 45) > 0.001 || !(travel > h * 0.05)) {
      issues.push({ check: 'clip', part: 'forearm.L', message: 'named track did not bend the elbow and move the skinned hand' });
    }
    return { rigProfile: human.rigProfile, basis: human.anatomy.measured?.recipe.id ?? 'procedural',
      heightMetres: h, poses, bodyBuild, hands, ankles, clip: { degrees, handTravel: travel }, issues };
  } finally {
    mixer.stopAllAction();
    mixer.uncacheRoot(human.root);
    human.dispose();
  }
}
