import type { Anatomy, FingerSpec } from '../anatomy';
import { dorsalOfDigit } from '../digits';
import type { BoneId, Side } from '../rig/bones';
import { fingerBone } from '../rig/bones';
import { fingerWeights, palmWeights } from '../rig/weights';
import { interpolate } from '../recipes/measured';
import { PALM_STATIONS, palmBandAt } from '../recipes/extremities';
import { smoothstep, type WeightEntry } from './geometry';
import { bandDepth, growDigit, mixInfluences, webFan, type DigitSkin } from './digit-surface';
import { connectSheets, fitCuff, rowLoop, SkinCage, type Cuff, type SkinRow } from './skin-cage';

export function buildHand(anatomy: Anatomy, side: Side, index: ReadonlyMap<BoneId, number>, sides: number, cuff: Cuff) {
  const hand = anatomy.hands[side], shape = anatomy.extremities;
  const cage = new SkinCage(), across = hand.widthAxis.clone().negate(), back = hand.palmNormal.clone().negate();
  const digit = (f: FingerSpec): DigitSkin => ({
    name: f.id, path: f, hinges: f.hinges, profile: shape.fingers[f.id], back: dorsalOfDigit(hand.palmNormal, hand.widthAxis, f.id === 'thumb'),
    scale: hand.scale.across, rootT: f.id === 'thumb' ? 0.34 : 0.215,
    weights: t => fingerWeights(f.id, side, t, f.segmentLengths),
  });
  const fingers = hand.fingers.map(digit), thumb = digit(hand.thumb);
  const dome = (x: number) => Math.exp(-x * x);
  const fan = webFan(fingers, side), cols = fingers.length * 4 + 1;
  const rows: SkinRow[] = [];
  const distal = (column: number, t: number): WeightEntry[] => {
    const i = Math.min(3, Math.floor(column / 4));
    const weights = [{ bone: fingerBone(hand.fingers[i].id, '01', side), weight: 1 }];
    if (column > 0 && column < cols - 1 && column % 4 === 0) {
      weights[0].weight = 0.5;
      weights.push({ bone: fingerBone(hand.fingers[i - 1].id, '01', side), weight: 0.5 });
    }
    let blend = mixInfluences(palmWeights(t, side), weights, 0.57 * smoothstep(0.68, 1, t));
    const thenar = 0.60 * Math.exp(-((column / 3.8) ** 2 + ((t - 0.44) / 0.29) ** 2))
      * smoothstep(0.08, 0.23, t) * (1 - smoothstep(0.69, 0.96, t));
    if (thenar) blend = mixInfluences(blend, [{ bone: fingerBone('thumb', '01', side), weight: 1 }], thenar);
    return blend;
  };
  const stations: number[] = [...PALM_STATIONS, 1];
  if (sides >= 15) stations.push(0.085, 0.18, 0.71, 0.80, 0.88, 0.96);
  stations.sort((a,b) => a-b);
  for (const t of stations) {
    const band = palmBandAt(shape.palm, t);
    const row: SkinRow = { dorsal: [], pad: [] };
    for (let j = 0; j < cols; j++) {
      const lane = j / (cols - 1);
      const wristQ = (1 - Math.cos(Math.PI * lane)) / 2;
      const q = interpolate(wristQ, lane, smoothstep(0.08, 0.72, t));
      for (const face of ['dorsal', 'pad'] as const) {
        const p = hand.wrist.clone().addScaledVector(hand.direction, t * hand.palmLength)
          .addScaledVector(across, interpolate(band.min, band.max, q) * hand.scale.across)
          .addScaledVector(back, bandDepth(band, q, face === 'dorsal') * hand.scale.depth);
        // The pads meet the fingers on their individual knuckle arc. Taking
        // thickness from the same web corner on both strips keeps it attached.
        const edge = fan[face][j].clone().addScaledVector(hand.direction, -(1 - t) * hand.palmLength);
        p.lerp(edge, smoothstep(0.71, 1, t));
        if (face === 'dorsal') {
          const lanePeak = Math.sin(j * Math.PI / 4) ** 2;
          const knuckle = dome((t - 0.91) / 0.095) * 0.17 + dome((t - 0.66) / 0.24) * 0.044;
          p.addScaledVector(back, hand.palmThickness * lanePeak * knuckle);
        } else {
          const thenar = dome((q - 0.20) / 0.19) * dome((t - 0.46) / 0.23);
          const crease = dome((t - (0.65 + q * 0.12)) / 0.07) * Math.sin(Math.PI * q);
          p.addScaledVector(hand.palmNormal, hand.palmThickness * (0.14 * thenar - 0.075 * crease));
        }
        const v = cage.vertex(p, distal(j, t), q, t);
        // Tension lifts the four metacarpal heads on the dorsal side. On the
        // palmar side opposition raises the thenar mass into the index web;
        // the heel of the hand and the wrist rim stay still.
        const active = smoothstep(0.10, 0.32, t);
        const thenar = dome((q - 0.12) / 0.29) * dome((t - 0.63) / 0.34);
        const firstWeb = dome(q / 0.23) * dome((t - 0.68) / 0.22);
        const hypothenar = dome((q - 0.86) / 0.23) * dome((t - 0.53) / 0.31);
        const transversePad = dome((t - (0.82 + q * 0.035)) / 0.12);
        const knuckles = Math.sin(j * Math.PI / 4) ** 2 * dome((t - 0.93) / 0.12);
        const n = face === 'pad' ? 0.10 * thenar + 0.033 * firstWeb + 0.061 * hypothenar + 0.036 * transversePad
          : 0.025 * firstWeb - 0.040 * knuckles - 0.009 * dome((t - 0.70) / 0.19) * Math.sin(j * Math.PI / 4) ** 2;
        cage.vertices[v].fistOffset = hand.palmNormal.clone().multiplyScalar(n)
          .addScaledVector(hand.direction, 0.033 * thenar + 0.060 * firstWeb)
          .addScaledVector(hand.widthAxis, 0.032 * hypothenar - 0.018 * thenar).multiplyScalar(hand.palmLength * active);
        row[face].push(v);
        if (t === 0.55 && j === 8) cage.samples[face === 'pad' ? 'palm.center' : 'back.center'] = v;
        if (t === 0.44 && j === 3 && face === 'pad') cage.samples['palm.thenar'] = v;
        if (t === 0.66 && j === 0) cage.samples['firstWeb.' + face] = v;
      }
    }
    rows.push(row);
  }
  const rootStart = stations.indexOf(0.23), rootEnd = stations.indexOf(0.66);
  const rim = fitCuff(cage, rows, side, cuff, hand.palmLength * 0.035, stations.indexOf(0.33));
  connectSheets(cage, rows, [rootStart, rootEnd]);
  const opening = rows.slice(rootStart, rootEnd + 1);
  const thumbRim = [...opening.map(r => r.dorsal[0]), ...opening.map(r => r.pad[0]).reverse()];
  growDigit(cage, thumbRim, thumb, side, sides >= 18);
  fingers.forEach((f, i) => growDigit(cage, rowLoop(rows.at(-1)!, i * 4, 5), f, side, sides >= 18));
  return cage.finish(index, rim, side, sides > 12 ? 'subdivide' : 'none');
}
