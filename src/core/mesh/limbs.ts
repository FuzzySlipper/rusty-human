import { Vector3 } from 'three';
import { dancerThighRadius } from '../recipes/heroic';
import type { Anatomy } from '../anatomy';
import type { Side } from '../rig/bones';
import type { BoneId } from '../rig/bones';
import { armWeights, legWeights } from '../rig/weights';
import { limbAxis, limbFrame, limbRadii, radialAt } from '../recipes/measured';
import {
  buildTubeWithBones,
  smoothstep,
  gaussian,
  hash01,
  type MeshBuilder,
  type TubeStation,
} from './geometry';

function clamp(value: number): number {
  return Math.min(1.18, Math.max(0.62, value));
}

// Place the selectable skin seam on the straight lower shin. The ankle
// bones, malleoli, instep and heel then share one continuous foot surface.
const LOWER_SHIN = 1.82;

function pointOnPath(a: Vector3, b: Vector3, c: Vector3, t: number): Vector3 {
  const clamped = Math.max(0, t);
  if (clamped <= 1) return a.clone().lerp(b, clamped);
  return b.clone().lerp(c, Math.min(1, clamped - 1));
}

function measuredLimb(anatomy: Anatomy, region: 'arm' | 'leg', side: Side, index: ReadonlyMap<BoneId, number>, sides: number) {
  const basis = anatomy.measured!;
  const arm = region === 'arm';
  const a = anatomy.arms[side], l = anatomy.legs[side];
  const source = basis.recipe[region];
  const rows = arm ? source.flatMap((row, i) => {
    const next = source[i + 1];
    if (!next || i < 2) return [row];
    const t = (row.t + next.t) / 2;
    return [row, { t, radii: limbRadii(source, t) }];
  }) : [...source.filter(row => row.t < LOWER_SHIN), { t: LOWER_SHIN, radii: limbRadii(source, LOWER_SHIN) }];
  const scale = basis.limbScale(region);
  const stations: TubeStation[] = rows.map(row => {
    const axis = arm ? limbAxis(a.shoulder, a.elbow, a.wrist, row.t) : limbAxis(l.hip, l.knee, l.ankle, row.t);
    return { center: axis.origin, tangent: axis.tangent, radiusX: 0, radiusZ: 0,
      radial: angle => {
        const local = side === 'L' ? angle : -angle;
        return scale * radialAt(row.radii, local) * anatomy.build.limbGain(region, row.t, local);
      } };
  });
  return buildTubeWithBones(stations, { sides, weightAt: (_x, _y, _z, i) => (arm ? armWeights : legWeights)(rows[i].t, side) }, index);
}

export function buildArm(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
): MeshBuilder {
  if (anatomy.measured) return measuredLimb(anatomy, 'arm', side, boneIndex, sides);
  const arm = anatomy.arms[side];
  const h = anatomy.height;
  const s = side === 'L' ? 1 : -1;
  const armRows = arm.stations.filter(section => section.t >= 0.18);
  const sections = armRows.flatMap((row, i) => {
    const next = armRows[i + 1];
    return next ? [row, { t: (row.t + next.t) / 2, radius: (row.radius + next.radius) / 2,
      outer: (row.outer + next.outer) / 2 }] : [row];
  });
  const stations: TubeStation[] = sections.map((station) => {
    const center = pointOnPath(arm.shoulder, arm.elbow, arm.wrist, station.t);
    center.x += s * station.outer * 0.55;
    const radius = station.radius;
    return {
      center,
      radiusX: radius + station.outer * 0.45,
      radiusZ: radius,
      exponent: 2.02,
      radiusScale: angle => anatomy.build.limbGain('arm', station.t, s * angle),
    };
  });

  return buildTubeWithBones(
    stations,
    {
      sides,
      capStart: false,
      capEnd: false,
      colorAt: (angle, station, index, x, y, z) => {
        const t = sections[index].t;
        const inner = s * (x - station.center.x) < 0;
        const front = z > station.center.z;
        const noise = (hash01(Math.round(x * 900), Math.round(y * 900), Math.round(z * 900), 21) - 0.5) * 0.02;
        let shade = 0.985 + noise;
        if (inner) shade -= 0.035;
        if (t < 0.2) shade -= 0.03 * (1 - t / 0.2);
        const elbow = gaussian(t - 1.0, 0.075);
        if (elbow > 0.02 && front) shade -= elbow * 0.06;
        const wrist = gaussian(t - 1.93, 0.045);
        shade -= wrist * 0.055;
        const deltoid = gaussian(t - 0.11, 0.06);
        shade += deltoid * 0.012;
        // A little warmth where the arm rubs the body.
        let r = shade, g = shade, b = shade;
        if (inner) { r += 0.012; b -= 0.008; }
        if (elbow > 0.2) { r += 0.008; }
        if (t > 1.0 && t < 1.35) { r += 0.006; }
        void angle;
        void h;
        return [clamp(r), clamp(g), clamp(b)];
      },
      weightAt: (_x, _y, _z, ring) => armWeights(sections[ring].t, side),
    },
    boneIndex,
  );
}

export function buildLeg(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
): MeshBuilder {
  if (anatomy.measured) return measuredLimb(anatomy, 'leg', side, boneIndex, sides);
  const leg = anatomy.legs[side];
  const s = side === 'L' ? 1 : -1;
  const h = anatomy.height;
  const atAnkle = leg.stations.at(-1)!;
  const sections = [...leg.stations.filter(section => section.t >= 0.3 && section.t < LOWER_SHIN),
    { ...atAnkle, t: LOWER_SHIN, radius: leg.radiusAt(LOWER_SHIN) }];
  const stations: TubeStation[] = sections.map((station) => {
    const center = pointOnPath(leg.hip, leg.knee, leg.ankle, station.t);
    center.z += h * (0.006 * gaussian(station.t - 0.94, 0.14) - 0.006 * gaussian(station.t - 1.3, 0.20));
    if (station.t < 0.35) center.z += h * 0.002 * (1 - station.t);
    return {
      center,
      radiusX: station.radius,
      radiusZ: station.radius,
      radiusScale: angle => anatomy.build.limbGain('leg', station.t, s * angle),
      frontScale: station.front,
      backScale: station.back,
      exponent: 2.08,
    };
  });

  return buildTubeWithBones(
    stations,
    {
      sides,
      capStart: false,
      capEnd: false,
      colorAt: (angle, station, index, x, y, z) => {
        const t = sections[index].t;
        const inner = s * (x - station.center.x) < 0;
        const back = z < station.center.z;
        const front = z > station.center.z;
        const noise = (hash01(Math.round(x * 900), Math.round(y * 900), Math.round(z * 900), 31) - 0.5) * 0.022;
        let shade = 0.985 + noise;
        if (inner && t < 1.1) shade -= 0.03;
        if (t < 0.18) shade -= 0.035 * (1 - t / 0.18);
        const knee = gaussian(t - 1.0, 0.08);
        if (knee > 0.02) shade -= knee * (front ? 0.055 : 0.02);
        const ankle = gaussian(t - 1.95, 0.05);
        shade -= ankle * 0.06;
        if (t > 1.25 && t < 1.65 && back) shade -= 0.015;
        let r = shade, g = shade, b = shade;
        if (inner) { r += 0.01; b -= 0.008; }
        if (knee > 0.25) { r += 0.008; g += 0.002; }
        if (t > 0.25 && t < 0.6) { r += 0.004; }
        void angle;
        return [clamp(r), clamp(g), clamp(b)];
      },
      weightAt: (_x, _y, _z, ring) => legWeights(sections[ring].t, side),
    },
    boneIndex,
  );
}

/** Shape the exposed outer quadriceps after the continuous hip displacement.
 * The first ring stays on its stitched hip socket. Strength fades before the
 * knee and toward the inner thigh, where the reference is covered. */
export function fitOuterThigh(mesh: MeshBuilder, anatomy: Anatomy, side: Side) {
  const amount = anatomy.build.curves ** 2;
  if (!amount) return;
  const leg = anatomy.legs[side], axis = leg.thighDirection, { u, v } = limbFrame(axis);
  const sign = side === 'L' ? 1 : -1, p = new Vector3(), delta = new Vector3();
  const fit = anatomy.params['body.legGirth'] * (1 + 0.15 * (anatomy.params['body.fat'] - 0.3)
    + 0.12 * (anatomy.params['body.muscle'] - 0.35) + 0.16 * anatomy.build.heroic);
  const sides = mesh.tubeGrid!.sides;
  for (let i = sides; i < mesh.vertexCount; i++) {
    p.fromArray(mesh.positions, i * 3);
    delta.copy(p).sub(leg.hip);
    const along = delta.dot(axis), t = along / leg.thighLength;
    if (t <= 0.34 || t >= 0.90) continue;
    delta.addScaledVector(axis, -along);
    const radius = delta.length(), angle = Math.atan2(sign * delta.dot(u), delta.dot(v)) * 180 / Math.PI;
    if (angle <= 15 || angle >= 165) continue;
    const weight = amount * smoothstep(0.34, 0.48, t) * (1 - smoothstep(0.79, 0.90, t))
      * smoothstep(15, 40, angle) * (1 - smoothstep(140, 165, angle));
    const target = leg.thighLength * fit * dancerThighRadius(t, angle);
    p.addScaledVector(delta, weight * (target / radius - 1)).toArray(mesh.positions, i * 3);
  }
}
