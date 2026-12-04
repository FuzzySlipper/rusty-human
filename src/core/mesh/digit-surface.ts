import { Vector3 } from 'three';
import { digitAxes, digitStation, type DigitPath } from '../digits';
import type { DigitProfile, SkinBand } from '../recipes/extremities';
import { interpolate, radialAt } from '../recipes/measured';
import type { Side } from '../rig/bones';
import { normalizeWeights, smoothstep, type WeightEntry } from './geometry';
import { SkinCage } from './skin-cage';

export function bandDepth(row: SkinBand, q: number, dorsal: boolean) {
  const values = dorsal ? row.dorsal : row.pad;
  const u = Math.max(0, Math.min(1, q)) * (values.length - 1);
  const i = Math.min(values.length - 2, Math.floor(u));
  return interpolate(values[i], values[i + 1], u - i);
}

export function mixInfluences(a: WeightEntry[], b: WeightEntry[], t: number) {
  return normalizeWeights([...a.map(w => ({ bone: w.bone, weight: w.weight * (1 - t) })),
    ...b.map(w => ({ bone: w.bone, weight: w.weight * t }))]);
}

export interface DigitSkin {
  name: string;
  hinges: [number, number];
  path: DigitPath;
  profile: DigitProfile;
  back: Vector3;
  scale: number;
  rootT: number;
  weights: (t: number, p: Vector3) => WeightEntry[];
}

function section(profile: DigitProfile, t: number) {
  const rows = profile.bands;
  let i = 1;
  while (i < rows.length - 1 && rows[i].t < t) i++;
  const a = rows[i - 1], b = rows[i];
  const f = Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t)));
  return { x: interpolate(a.x, b.x, f), z: interpolate(a.z, b.z, f),
    radii: a.radii.map((v, k) => interpolate(v, b.radii[k], f)) };
}

function station(digit: DigitSkin, t: number, side: Side) {
  const { center, tangent } = digitStation(digit.path, t);
  const axes = digitAxes(tangent, digit.back, side), band = section(digit.profile, t);
  center.addScaledVector(axes.across, band.x * digit.scale).addScaledVector(axes.dorsal, band.z * digit.scale);
  return { center, tangent, band, ...axes };
}

/** The distal edge of both sheets follows the knuckle arc. Neighbouring
 * sockets literally share the same two web vertices at their parting line. */
export function webFan(digits: DigitSkin[], side: Side) {
  const stations = digits.map(digit => station(digit, digit.rootT, side));
  const width = (i: number) => radialAt(stations[i].band.radii, 0) * digits[i].scale;
  const bounds = [
    stations[0].center.clone().addScaledVector(stations[0].across, -width(0)),
    ...stations.slice(1).map((s, i) => stations[i].center.clone().lerp(s.center, 0.5)),
    stations.at(-1)!.center.clone().addScaledVector(stations.at(-1)!.across, width(stations.length - 1)),
  ];
  const rows = { dorsal: [] as Vector3[], pad: [] as Vector3[] };
  for (let column = 0; column <= digits.length * 4; column++) {
    const i = Math.min(digits.length - 1, Math.floor(column / 4));
    const f = (column - i * 4) / 4, s = stations[i];
    const p = f <= 0.5 ? bounds[i].clone().lerp(s.center, f * 2) : s.center.clone().lerp(bounds[i + 1], f * 2 - 1);
    const arch = Math.sin(Math.PI * f);
    p.addScaledVector(s.tangent, -(1 - arch) * width(i) * 0.65);
    for (const face of ['dorsal', 'pad'] as const) {
      const r = radialAt(s.band.radii, face === 'dorsal' ? Math.PI / 2 : -Math.PI / 2) * digits[i].scale;
      rows[face].push(p.clone().addScaledVector(s.dorsal, (face === 'dorsal' ? 1 : -1) * r * (0.46 + 0.54 * arch)));
    }
  }
  return rows;
}

const ANGLES = [156, 130, 90, 50, 24, -24, -50, -90, -130, -156].map(a => a * Math.PI / 180);

export function growDigit(cage: SkinCage, root: number[], digit: DigitSkin, side: Side, detailed: boolean) {
  const base = station(digit, digit.rootT, side);
  const mean = root.reduce((v, i) => v.add(cage.vertices[i].p), new Vector3()).divideScalar(root.length);
  const rootDirections = root.map(i => {
    const d = cage.vertices[i].p.clone().sub(mean);
    return d.addScaledVector(base.tangent, -d.dot(base.tangent)).normalize();
  });
  const ringDirections = ANGLES.map(a => base.across.clone().multiplyScalar(Math.cos(a)).addScaledVector(base.dorsal, Math.sin(a)));
  let phase = 0, best = -Infinity;
  for (let shift = 0; shift < root.length; shift++) {
    const score = rootDirections.reduce((n, d, i) => n + d.dot(ringDirections[(i + shift) % root.length]), 0);
    if (score > best) { phase = shift; best = score; }
  }
  // The thumb leaves a long side opening whose distal corner can already
  // lie beyond the next axial section. Continue the palm perimeter into a
  // free, measured thumb section with tangents on both sides of the saddle.
  const thumbJoin = 0.62;
  const thumbEnd = digit.name === 'thumb' ? station(digit, thumbJoin, side) : undefined;
  const lipTangents = thumbEnd && root.map(id => {
    const neighbours = new Set<number>();
    for (const face of cage.faces) {
      const j = face.indexOf(id);
      if (j < 0) continue;
      for (const k of [(j + 1) % face.length, (j + face.length - 1) % face.length]) {
        if (!root.includes(face[k])) neighbours.add(face[k]);
      }
    }
    const inside = new Vector3();
    for (const k of neighbours) inside.add(cage.vertices[k].p);
    return cage.vertices[id].p.clone().sub(inside.divideScalar(neighbours.size)).normalize();
  });
  const joints = digit.hinges;
  const cuticle = digit.name === 'thumb' ? 0.74 : digit.name.startsWith('toe') ? 0.70 : 0.78;
  const nailEnd = 0.958;
  const stations = [digit.rootT + 0.065, ...joints.flatMap(v => [v - 0.06, v, v + 0.06]),
    cuticle, cuticle + 0.035, 0.89, 0.93, nailEnd, 0.975, 0.993];
  if (detailed) stations.push(0.28, 0.53, 0.74, 0.85, 0.96);
  const thumbPads = [0.52, 0.64, 0.75, 0.82, 0.89, 0.94];
  if (digit.name === 'thumb') stations.push(...thumbPads, thumbJoin);
  const levels = [...new Set(stations.map(t => Math.round(t * 1000) / 1000))].filter(t => t > digit.rootT + 0.018 && t < 1).sort((a, b) => a - b);
  let previous = root, previousT = digit.rootT;
  if (thumbEnd) cage.thumbSections.push({ t: digit.rootT, ring: root });
  for (const t of levels) {
    const s = station(digit, t, side);
    const transfer = smoothstep(digit.rootT, digit.rootT + 0.19, t);
    const taper = t > 0.975 ? Math.sqrt(Math.max(0, (1 - t) / 0.025)) : 1;
    const row = root.map((rootIndex, i) => {
      const lane = (i + phase) % root.length;
      let a = ANGLES[lane];
      // Narrow the two ends of the plate. Its cuticle and free edge share
      // the skin's vertices, normals and weights all the way through a curl.
      if ((lane === 1 || lane === 3) && t >= cuticle && t <= nailEnd) {
        const w = smoothstep(cuticle, cuticle + 0.035, t) * (1 - smoothstep(0.93, nailEnd, t));
        a = Math.PI / 2 + (a - Math.PI / 2) * (0.56 + 0.44 * w);
      }
      const x = Math.cos(a), z = Math.sin(a), radius = radialAt(s.band.radii, a) * digit.scale * taper;
      const nail = Math.max(0, z) * smoothstep(cuticle - 0.025, cuticle + 0.035, t) * (1 - smoothstep(nailEnd, 0.985, t));
      const knuckle = Math.exp(-(((t - joints[0]) / 0.065) ** 2)) + 0.65 * Math.exp(-(((t - joints[1]) / 0.042) ** 2));
      const offset = s.across.clone().multiplyScalar(x * radius)
        .addScaledVector(s.dorsal, z * radius + (nail * 0.075 + Math.max(0, z) ** 2 * knuckle * 0.12) * radius);
      const web = cage.vertices[rootIndex].p.clone().sub(base.center);
      const p = s.center.clone().add(web.lerp(offset, transfer));
      if (thumbEnd && lipTangents && t < thumbJoin) {
        const start = cage.vertices[rootIndex].p, r = radialAt(thumbEnd.band.radii, a) * digit.scale;
        const end = thumbEnd.center.clone().addScaledVector(thumbEnd.across, x * r).addScaledVector(thumbEnd.dorsal, z * r);
        const span = start.distanceTo(end) / 3;
        const c1 = start.clone().addScaledVector(lipTangents[i], span);
        const c2 = end.clone().addScaledVector(thumbEnd.tangent, -span);
        const f = (t - digit.rootT) / (thumbJoin - digit.rootT), g = 1 - f;
        p.copy(start).multiplyScalar(g ** 3).addScaledVector(c1, 3*g*g*f).addScaledVector(c2, 3*g*f*f).addScaledVector(end, f ** 3);
      }
      const influences = mixInfluences(cage.vertices[rootIndex].weights, digit.weights(t, p), transfer);
      const index = cage.vertex(p, influences, 0.5 + x * 0.45, t, [1 + nail * 0.035, 0.99 + nail * 0.016, 0.982 + nail * 0.019]);
      const webShape = cage.vertices[rootIndex].fistOffset;
      if (webShape) {
        const spread = smoothstep(digit.rootT, digit.rootT + 0.14, t) * (1 - smoothstep(0.78, 0.97, t));
        const fingerPad = Math.max(0, -z);
        const palmward = fingerPad * (0.29 * spread - 0.20 * knuckle);
        const crest = Math.max(0, z) ** 1.6 * knuckle * 0.48;
        const flanks = Math.sign(x) * (Math.abs(x) ** 0.70 - Math.abs(x) + Math.abs(x) * (0.10 * spread + 0.16 * knuckle));
        // Correct the loss of skin volume at a flexed hinge. Pads are broad
        // between the creases, with a firmer dorsal ridge over the joint.
        const delta = s.across.clone().multiplyScalar(flanks * radius)
          .addScaledVector(s.dorsal, (crest - palmward) * radius);
        cage.vertices[index].fistOffset = webShape.clone().lerp(delta, transfer);
      }
      if (t === 0.89 && lane === 7) cage.samples[digit.name + '.pad'] = index;
      if (digit.name === 'thumb' && thumbPads.includes(t)) cage.samples[`thumb.contact.${Math.round(t * 100)}.${lane}`] = index;
      if (Math.abs(t - joints[0]) < 0.001 && lane === 2) cage.samples[digit.name + '.knuckle'] = index;
      return index;
    });
    if (thumbEnd && t <= 0.82) {
      cage.thumbSections.push({ t, ring: row });
      cage.thumbStrips.push(cage.faces.length);
    }
    for (let i = 0; i < root.length; i++) {
      const j = (i + 1) % root.length, lane = (i + phase) % root.length;
      cage.face([previous[i], previous[j], row[j], row[i]], digit.name,
        (lane === 1 || lane === 2) && previousT >= cuticle && t <= nailEnd);
    }
    previous = row; previousT = t;
  }
  const tip = station(digit, 1, side).center;
  const tipIndex = cage.vertex(tip, digit.weights(1, tip), 0.5, 1);
  cage.samples[digit.name + '.tip'] = tipIndex;
  for (let i = 0; i < root.length; i++) cage.face([previous[i], previous[(i + 1) % root.length], tipIndex], digit.name);
}
