import { Euler, MathUtils, Quaternion, Vector3 } from 'three';
import type { BoneRotation, PoseSpec } from '../pose';
import type { BoneId } from './bones';
import { SIDES } from './bones';
import type { BuiltSkeleton } from './skeleton';
import type { HumanParams } from '../params';

/** First-generation study files carried exactly two stance angles. Preserve
 * the straight boot geometry used to generate their camera guides. */
export function legacyStudyStance(stance: unknown) {
  if (!stance || typeof stance !== 'object') return false;
  const s = stance as Record<string, unknown>;
  return (
    Number.isFinite(s.arms) && Number.isFinite(s.legs) && Object.keys(s).every((k) => k === 'arms' || k === 'legs')
  );
}
export function studyParameters(params: Partial<HumanParams>, stance: unknown): Partial<HumanParams> {
  return legacyStudyStance(stance) ? { 'outfit.bootCuffHeight': 0, 'outfit.bootFlare': 0, ...params } : params;
}

export interface PortraitStance {
  /** Left/right limb spread from the anatomical bind pose, in degrees. */
  arms: number;
  legs: number;
  forearms: number;
  /** Zero faces the thigh. Positive angles expose the palm toward the front. */
  palmFacing: number;
  /** Angle of each shoe's long axis away from straight ahead, in degrees. */
  toeOut: number;
  handCurl: number;
}
export const PORTRAIT_STANCE: Readonly<PortraitStance> = {
  arms: -5,
  legs: 4,
  forearms: 0,
  palmFacing: 0,
  toeOut: 14,
  handCurl: 0.18,
};

const degrees = (q: Quaternion): BoneRotation => {
  const e = new Euler().setFromQuaternion(q, 'XYZ');
  return [MathUtils.radToDeg(e.x), MathUtils.radToDeg(e.y), MathUtils.radToDeg(e.z)];
};

/** Rotate about each actual forearm axis, taking the palm plane from the
 * wrist and knuckles. Both measured and procedural hands use the same target. */
export function portraitRotations(rig: BuiltSkeleton, overrides: Partial<PortraitStance>): PoseSpec {
  const stance = { ...PORTRAIT_STANCE, ...overrides };
  const rotations: NonNullable<PoseSpec['rotations']> = {};
  const point = (key: BoneId) => new Vector3().copy(rig.restPositions.get(key)!);
  for (const side of SIDES) {
    const sign = side === 'L' ? 1 : -1;
    const wrist = point(`hand.${side}`),
      axis = wrist
        .clone()
        .sub(point(`forearm.${side}`))
        .normalize();
    const palm = point(`middle.01.${side}`)
      .sub(wrist)
      .cross(point(`index.01.${side}`).sub(point(`pinky.01.${side}`)))
      .multiplyScalar(sign);
    palm.addScaledVector(axis, -palm.dot(axis)).normalize();
    const facing = MathUtils.degToRad(stance.palmFacing);
    const target = new Vector3(-sign * Math.cos(facing), 0, Math.sin(facing));
    target.applyAxisAngle(new Vector3(0, 0, 1), -sign * MathUtils.degToRad(stance.arms + stance.forearms));
    target.addScaledVector(axis, -target.dot(axis)).normalize();
    const twist = Math.atan2(axis.dot(palm.clone().cross(target)), palm.dot(target));
    rotations[`upperarm.${side}`] = [0, 0, sign * stance.arms];
    const lowerArm = new Quaternion().setFromAxisAngle(
      new Vector3(0, 0, 1),
      sign * MathUtils.degToRad(stance.forearms),
    );
    rotations[`forearm.${side}`] = degrees(lowerArm.multiply(new Quaternion().setFromAxisAngle(axis, 0.76 * twist)));
    rotations[`hand.${side}`] = degrees(new Quaternion().setFromAxisAngle(axis, 0.24 * twist));
    rotations[`thigh.${side}`] = [0, 0, sign * stance.legs];
    const level = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), -sign * MathUtils.degToRad(stance.legs));
    const turnout = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), sign * MathUtils.degToRad(stance.toeOut));
    rotations[`foot.${side}`] = degrees(level.multiply(turnout));
  }
  return { rotations, handCurl: { L: stance.handCurl, R: stance.handCurl } };
}
