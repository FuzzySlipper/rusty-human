import { Vector3 } from 'three';
import type { HumanModel } from './human';
import { FINGERS, type Side } from './rig/bones';
import { digitClearance, skinClearance } from './rig/skin-contact';
import { thumbShaftWidths } from './rig/thumb-shaft';

/** Measure the posed skin in wrist space. Rigid scene, wrist and arm transforms
 * cancel. Distances are measured to triangles on the actual palmar surface. */
export function inspectHand(human: HumanModel, side: Side) {
  human.root.updateWorldMatrix(true, false); human.root.updateMatrixWorld(true);
  const mesh = human.meshes[`body.hand.${side}`], hand = human.anatomy.hands[side];
  const toWrist = human.skeleton.bones.get(`hand.${side}`)!.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const samples = mesh.geometry.userData.surfaceSamples as Record<string, number>;
  const sample = (name: string) => mesh.getVertexPosition(samples[name], new Vector3());
  const palm = skinClearance(mesh, ['pad']), folded = digitClearance(mesh, ['index', 'middle']);
  const fingers = FINGERS.filter(id => id !== 'thumb').map(name => {
    const tip = sample(name + '.tip'), pad = sample(name + '.pad');
    return { name, tipReachMm: tip.clone().applyMatrix4(toWrist).dot(hand.direction) * 1000,
      tipToPalmMm: palm(tip) * 1000, padToPalmMm: palm(pad) * 1000 };
  });
  const tip = sample('thumb.tip'), pad = sample('thumb.pad');
  const witnesses = Object.keys(samples).filter(key => key.startsWith('thumb.contact.'));
  const distances = witnesses.map(key => ({ key, mm: folded(sample(key)) * 1000 }));
  const distalPad = distances.filter(({key}) => {
    const [, ,percent,lane] = key.split('.');
    return Number(percent) >= 75 && Number(lane) >= 5;
  });
  return { side, curl: human.getHandCurl(side), palmLengthMm: hand.palmLength * 1000, fingers,
    thumb: { shaft: thumbShaftWidths(mesh), radialPositionMm: tip.clone().applyMatrix4(toWrist).dot(hand.widthAxis) * 1000,
      tipToFingersMm: folded(tip) * 1000, padToFingersMm: folded(pad) * 1000,
      closestPadMm: Math.min(...distalPad.map(p => p.mm)), minimumSkinMm: Math.min(...distances.map(p => p.mm)) } };
}
