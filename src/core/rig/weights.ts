import type { Anatomy } from '../anatomy';
import type { Side } from './bones';
import type { BoneId } from './bones';
import { fingerBone } from './bones';
import type { WeightEntry } from '../mesh/geometry';
import { clamp01, smoothstep } from '../mesh/geometry';

const pair = (bone: BoneId, weight: number): WeightEntry => ({ bone, weight });

/** Smooth two-bone blend; returns a single bone at the endpoints. */
export function blend(a: BoneId, b: BoneId, t: number): WeightEntry[] {
  const k = clamp01(t);
  if (k <= 0.0001) return [pair(a, 1)];
  if (k >= 0.9999) return [pair(b, 1)];
  return [pair(a, 1 - k), pair(b, k)];
}

export function blend3(a: BoneId, b: BoneId, c: BoneId, wa: number, wb: number, wc: number): WeightEntry[] {
  return [pair(a, wa), pair(b, wb), pair(c, wc)].filter((entry) => entry.weight > 0);
}

/** Spine chain weights for the torso, by world height. */
export function torsoWeights(y: number, anatomy: Anatomy): WeightEntry[] {
  const { hipY, waistY, chestY, neckBaseY } = anatomy;
  const anchors: Array<{ bone: BoneId; y: number }> = [
    { bone: 'hips', y: hipY - anatomy.height * 0.04 },
    { bone: 'spine', y: waistY },
    { bone: 'chest', y: chestY },
    { bone: 'chest', y: neckBaseY - anatomy.height * 0.014 },
    { bone: 'neck', y: neckBaseY + anatomy.height * 0.018 },
  ];
  if (y <= anchors[0].y) return [pair('hips', 1)];
  for (let i = 0; i < anchors.length - 1; i += 1) {
    const a = anchors[i];
    const b = anchors[i + 1];
    if (y <= b.y) {
      const k = smoothstep(a.y, b.y, y);
      return blend(a.bone, b.bone, k);
    }
  }
  return [pair('neck', 1)];
}

/** Torso weights with a little clavicle influence at the shoulder corners. */
export function torsoWeightsWithShoulders(
  x: number,
  y: number,
  anatomy: Anatomy,
  side: Side,
): WeightEntry[] {
  const base = torsoWeights(y, anatomy);
  const lateral = Math.abs(x) / Math.max(0.001, anatomy.shoulderHalfWidth);
  const height = Math.max(0, 1 - Math.abs(y - (anatomy.shoulderY - anatomy.height * 0.02)) / (anatomy.height * 0.05));
  const influence = clamp01((lateral - 0.62) / 0.38) * height * 0.28;
  if (influence <= 0) return base;
  const entries = base.map((entry) => ({ ...entry, weight: entry.weight * (1 - influence) }));
  entries.push(pair(`clavicle.${side}`, influence));
  return entries;
}

/** Arm weights by path coordinate: 0 shoulder root, 1 elbow, 2 wrist. */
export function armWeights(t: number, side: Side): WeightEntry[] {
  if (t < 0.16) {
    const clavicleWeight = 0.32 * (1 - smoothstep(0, 0.16, t));
    return [pair(`clavicle.${side}`, clavicleWeight), pair(`upperarm.${side}`, 1 - clavicleWeight)];
  }
  if (t < 0.9) return [pair(`upperarm.${side}`, 1)];
  if (t < 1.14) return blend(`upperarm.${side}`, `forearm.${side}`, smoothstep(0.9, 1.14, t));
  if (t < 1.82) return [pair(`forearm.${side}`, 1)];
  return blend(`forearm.${side}`, `hand.${side}`, smoothstep(1.82, 2, t) * 0.55);
}

/** Leg weights by path coordinate: 0 hip root, 1 knee, 2 ankle. */
export function legWeights(t: number, side: Side): WeightEntry[] {
  if (t < 0.14) {
    const hipWeight = 0.3 * (1 - smoothstep(0, 0.14, t));
    return [pair('hips', hipWeight), pair(`thigh.${side}`, 1 - hipWeight)];
  }
  if (t < 0.80) return [pair(`thigh.${side}`, 1)];
  if (t < 1.20) return blend(`thigh.${side}`, `shin.${side}`, smoothstep(0.80, 1.20, t));
  if (t < 1.86) return [pair(`shin.${side}`, 1)];
  return blend(`shin.${side}`, `foot.${side}`, smoothstep(1.86, 2, t));
}

/**
 * Finger weights from a 0..1 coordinate along the whole finger. Segments are
 * joined with a smooth band rather than hard splits so a curled fist keeps its
 * volume instead of showing rings.
 */
export function fingerWeights(finger: 'thumb' | 'index' | 'middle' | 'ring' | 'pinky', side: Side, t: number, splits: [number, number, number]): WeightEntry[] {
  const total = splits[0] + splits[1] + splits[2];
  const s0 = splits[0] / total;
  const s1 = (splits[0] + splits[1]) / total;
  const blendWidth = 0.13;
  if (t < s0 - blendWidth) return [pair(fingerBone(finger, '01', side), 1)];
  if (t < s0 + blendWidth) {
    const k = smoothstep(s0 - blendWidth, s0 + blendWidth, t);
    return blend(fingerBone(finger, '01', side), fingerBone(finger, '02', side), k);
  }
  if (t < s1 - blendWidth) return [pair(fingerBone(finger, '02', side), 1)];
  if (t < s1 + blendWidth) {
    const k = smoothstep(s1 - blendWidth, s1 + blendWidth, t);
    return blend(fingerBone(finger, '02', side), fingerBone(finger, '03', side), k);
  }
  return [pair(fingerBone(finger, '03', side), 1)];
}

/** Palm weight: hand near the knuckles, blending into the forearm at the wrist. */
export function palmWeights(t: number, side: Side): WeightEntry[] {
  if (t < 0.22) return blend(`forearm.${side}`, `hand.${side}`, 0.55 + 0.45 * smoothstep(0, 0.22, t));
  return [pair(`hand.${side}`, 1)];
}

/** Foot weight by z along the sole: heel/midfoot on `foot`, toes on `toe`. */
export function footWeights(z: number, y: number, anatomy: Anatomy, side: Side): WeightEntry[] {
  const foot = anatomy.feet[side];
  const instep = Math.max(0, z - foot.ankle.z);
  const shin = smoothstep(foot.ankle.y - anatomy.height * 0.024, foot.ankle.y + anatomy.height * 0.034, y - instep * 0.22);
  const toeBlend = smoothstep(foot.ball.z - anatomy.height * 0.025, foot.ball.z + anatomy.height * 0.02, z);
  return [pair(`foot.${side}`, (1 - shin) * (1 - toeBlend)), pair(`shin.${side}`, shin * (1 - toeBlend)), pair(`toe.${side}`, toeBlend)];
}

export function headWeights(y: number, anatomy: Anatomy): WeightEntry[] {
  // The lowest head rings tuck into the neck; everything above is rigid to the skull.
  const t = clamp01((y - anatomy.chinY) / (anatomy.height * 0.035));
  if (t < 0.6) return blend('neck', 'head', 0.68 + 0.32 * smoothstep(0, 0.6, t));
  return [pair('head', 1)];
}

export function neckWeights(y: number, anatomy: Anatomy): WeightEntry[] {
  const t = smoothstep(anatomy.neckBaseY - anatomy.height * 0.01, anatomy.chinY, y);
  return blend('chest', 'neck', 0.25 + t * 0.65);
}
