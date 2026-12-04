import { Group, Matrix4, Mesh, type Material } from 'three';
import { meshGeometry, type ReferenceMesh } from '../../authoring/reference-mesh';
import type { HumanModel } from '../core/human';

export type Frame = 'body' | 'head' | 'hand' | 'foot';

/** Match each subject at its own wrist or ankle so rotation and placement
 * of the arm or leg cannot masquerade as a difference in surface shape. */
export function detailTransform(human: HumanModel, frame: Frame) {
  const transform = new Matrix4();
  if (frame === 'hand') {
    const hand = human.anatomy.hands.L;
    const y = hand.direction.clone().negate(), z = hand.palmNormal;
    transform.makeBasis(y.clone().cross(z), y, z).setPosition(hand.wrist).invert();
  }
  if (frame === 'foot') {
    const foot = human.anatomy.feet.L;
    transform.makeTranslation(-foot.ankle.x, -foot.soleY, -foot.ankle.z);
  }
  return transform;
}

export function referenceParts(source: ReferenceMesh, human: HumanModel, clay: Material) {
  const model = new Group();
  const complete = new Group();
  complete.add(new Mesh(meshGeometry(source), clay), new Mesh(meshGeometry(source.eyes), clay));
  model.add(complete);
  function crop(frame: 'hand' | 'foot') {
    const matrix = detailTransform(human, frame);
    const inside = source.points.map(point => {
      const p = point.clone().multiplyScalar(0.001).applyMatrix4(matrix);
      if (frame === 'hand') return Math.abs(p.x) < 0.16 && Math.abs(p.z) < 0.15 && p.y < 0.26 && p.y > -0.24;
      return Math.abs(p.x) < 0.16 && p.y < 0.48;
    });
    const geometry = meshGeometry({ points: source.points, faces: source.faces.filter(tri => tri.every(i => inside[i])) });
    const part = new Mesh(geometry, clay);
    model.add(part);
    return part;
  }
  const hand = crop('hand'), foot = crop('foot');
  return { model, select(frame: Frame) {
    hand.visible = frame === 'hand'; foot.visible = frame === 'foot'; complete.visible = !hand.visible && !foot.visible;
  } };
}

export function frameGenerated(human: HumanModel, frame: Frame) {
  const allowed = frame === 'hand' ? ['body.arm.L', 'body.hand.L'] : frame === 'foot' ? ['body.leg.L', 'body.foot.L'] : undefined;
  human.root.traverse(part => { if (part instanceof Mesh) part.visible = !allowed || allowed.includes(part.name); });
}
