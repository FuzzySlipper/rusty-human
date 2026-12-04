import { Vector3 } from 'three';
import type { FingerSpec, HandSpec } from './anatomy';
import { hingeFractions, pathFromPoints } from './digits';
import { FINGERS, type Side } from './rig/bones';
import type { ExtremityRecipe } from './recipes/extremities';
import type { MeasuredRecipe } from './recipes/measured';

/** Fit the same five metacarpal lanes to the current wrist. The procedural
 * body retains its palm-forward rest convention; a measured body uses its
 * own knuckle plane and the recorded bend of each phalanx. */
export function makeHandPlan(wrist: Vector3, forearm: Vector3, side: Side, height: number, fat: number,
  reference: MeasuredRecipe, measured: boolean, shape: ExtremityRecipe): HandSpec {
  const sign = side === 'L' ? 1 : -1;
  const refWrist = new Vector3(...reference.landmarksMm.wrist);
  const refDistal = new Vector3(...reference.fingerJointsMm.middle[0]).sub(refWrist);
  const refLength = refDistal.length();
  refDistal.normalize();
  const refRadial = new Vector3(...reference.fingerJointsMm.index[0]).sub(new Vector3(...reference.fingerJointsMm.pinky[0]));
  const refSpan = refRadial.addScaledVector(refDistal, -refRadial.dot(refDistal)).length();
  refRadial.normalize();
  const refPalmar = refDistal.clone().cross(refRadial).normalize();
  const mirror = (p: Vector3) => new Vector3(sign * p.x, p.y, p.z);
  const direction = measured ? mirror(refDistal) : forearm.clone();
  let palmNormal = measured ? mirror(refPalmar) : new Vector3(-sign * 0.22, 0, 1);
  palmNormal = palmNormal.addScaledVector(direction, -palmNormal.dot(direction)).normalize();
  const widthAxis = measured ? mirror(refRadial) : palmNormal.clone().cross(direction).multiplyScalar(sign).normalize();
  const unit = height / reference.heightMm;
  const palmLength = measured ? refLength * unit : height * 0.053;
  const knuckleSpan = measured ? refSpan * unit : height * 0.0365 * (1 + fat * 0.08);
  const sx = knuckleSpan / refSpan, sy = palmLength / refLength, sz = measured ? unit : sx * (1 + (fat - 0.3) * 0.14);
  const scale = { across: knuckleSpan / shape.knuckleSpan, along: palmLength / shape.palmLength, depth: sz };
  const point = (p: number[]) => {
    const v = new Vector3().fromArray(p).sub(refWrist);
    return wrist.clone().addScaledVector(widthAxis, v.dot(refRadial) * sx)
      .addScaledVector(direction, v.dot(refDistal) * sy).addScaledVector(palmNormal, v.dot(refPalmar) * sz);
  };
  const fingers = FINGERS.map(id => {
    const path = pathFromPoints(reference.fingerJointsMm[id].map(point));
    const band = shape.fingers[id].bands[Math.floor(shape.fingers[id].bands.length / 2)];
    const radius = band.radii.reduce((sum, n) => sum + n, 0) / band.radii.length * scale.across;
    return { ...path, id, side, radius, hinges: hingeFractions(reference.fingerJointsMm[id]), direction: path.tip.clone().sub(path.base).normalize(),
      splay: path.base.clone().sub(wrist).dot(widthAxis) / knuckleSpan } satisfies FingerSpec;
  });
  const atKnuckles = shape.palm[shape.palm.length - 1];
  const center = Math.floor(atKnuckles.dorsal.length / 2);
  return { side, wrist, direction, widthAxis, palmNormal, palmLength, scale,
    palmWidth: (atKnuckles.max - atKnuckles.min) * scale.across / 2,
    palmThickness: (atKnuckles.dorsal[center] - atKnuckles.pad[center]) * scale.depth / 2,
    knuckleCenter: fingers[2].base.clone(), thumb: fingers[0], fingers: fingers.slice(1) };
}
