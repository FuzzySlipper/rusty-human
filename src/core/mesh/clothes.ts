import { Vector3 } from 'three';
import type { Anatomy, ArmSpec, LegSpec, TorsoRing } from '../anatomy';
import type { Side } from '../rig/bones';
import type { BoneId } from '../rig/bones';
import { armWeights, footWeights, legWeights, torsoWeights, torsoWeightsWithShoulders } from '../rig/weights';
import {
  torsoDriverOffset,
} from './torso';
import {
  buildTubeWithBones,
  buildVerticalLoftWithBones,
  gaussian,
  hash01,
  clamp01,
  MeshBuilder,
  type TubeStation,
  type VerticalRing,
} from './geometry';
import { smoothstep } from './geometry';

const TAU = Math.PI * 2;
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export interface GarmentPart {
  name: string;
  builder: MeshBuilder;
  material: 'top' | 'bottom' | 'shoe' | 'sole' | 'accent';
  part: string;
}

function clamp(value: number): number {
  return Math.min(1.16, Math.max(0.58, value));
}

function torsoRingAt(anatomy: Anatomy, y: number): TorsoRing {
  const rings = anatomy.torsoRings;
  if (y <= rings[0].y) return rings[0];
  if (y >= rings[rings.length - 1].y) return rings[rings.length - 1];
  for (let i = 1; i < rings.length; i += 1) {
    const a = rings[i - 1];
    const b = rings[i];
    if (y <= b.y) {
      const k = smoothstep(a.y, b.y, y);
      return {
        y,
        halfWidth: lerp(a.halfWidth, b.halfWidth, k),
        frontDepth: lerp(a.frontDepth, b.frontDepth, k),
        backDepth: lerp(a.backDepth, b.backDepth, k),
        centerZ: lerp(a.centerZ, b.centerZ, k),
        exponent: lerp(a.exponent, b.exponent, k),
        pec: lerp(a.pec, b.pec, k),
        glute: lerp(a.glute, b.glute, k),
        belly: lerp(a.belly, b.belly, k),
        lat: lerp(a.lat, b.lat, k),
        trap: lerp(a.trap, b.trap, k),
      };
    }
  }
  return rings[rings.length - 1];
}

function clothRing(
  base: TorsoRing,
  gap: number,
  foldSeed: number,
  height: number,
  fat: number,
  flare = 0,
): VerticalRing {
  return {
    y: base.y,
    halfWidth: base.halfWidth + gap + flare,
    frontDepth: base.frontDepth + gap + flare,
    backDepth: base.backDepth + gap + flare,
    centerZ: base.centerZ,
    exponent: base.exponent,
    displace: (angle, ring) => {
      const fold = Math.sin(angle * 6.0 + ring.y * 31 + foldSeed) * 0.0012
        + Math.sin(angle * 11.0 - ring.y * 19 + foldSeed * 2) * 0.0007;
      const mass = torsoDriverOffset(angle, base, height, fat);
      return {
        x: mass.x + Math.sin(angle) * fold,
        z: mass.z + Math.cos(angle) * fold,
      };
    },
  };
}

function topGap(anatomy: Anatomy): number {
  const fit = anatomy.params['outfit.fit'];
  return 0.016 + (1 - fit) * 0.019;
}

function bottomGap(anatomy: Anatomy): number {
  const fit = anatomy.params['outfit.fit'];
  return 0.017 + (1 - fit) * 0.023;
}

function buildTopBody(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  style: 'tee' | 'longsleeve' | 'tank',
): GarmentPart {
  const gap = topGap(anatomy);
  const hemY = anatomy.hipY - anatomy.height * 0.012;
  const neckY = style === 'tank'
    ? Math.min(anatomy.neckBaseY - anatomy.height * 0.002, anatomy.shoulderY + anatomy.height * 0.012)
    : anatomy.neckBaseY - anatomy.height * 0.005;
  const ys: number[] = [];
  const samples = 18;
  for (let i = 0; i < samples; i += 1) {
    ys.push(lerp(hemY, neckY, i / (samples - 1)));
  }
  const rings: VerticalRing[] = ys.map((y, index) => {
    const base = torsoRingAt(anatomy, y);
    const flare = index === 0 ? gap * 0.4 : 0;
    const ring = clothRing(base, gap, 3.2, anatomy.height, anatomy.params['body.fat'], flare);
    if (index === 0 || index === 1) {
      // A subtle ribbed hem is represented in the tint rather than geometry.
      ring.halfWidth *= 0.998;
    }
    if (style === 'tank' && index >= samples - 3) {
      // Wider opening, more collarbone.
      ring.halfWidth += anatomy.height * 0.008;
      ring.frontDepth += anatomy.height * 0.01;
    }
    return ring;
  });

  const yMin = ys[0];
  const yMax = ys[ys.length - 1];
  return {
    name: 'outfit.top',
    part: 'top',
    material: 'top',
    builder: buildVerticalLoftWithBones(
      rings,
      {
        sides,
        capTop: false,
        capBottom: false,
        weightAt: (x, y) => {
          const side = x >= 0 ? 'L' : 'R';
          return torsoWeightsWithShoulders(x, y, anatomy, side);
        },
        colorAt: (angle, _ring, index, x, y) => {
          const t = (y - yMin) / Math.max(0.0001, yMax - yMin);
          const sideSeam = gaussian(Math.abs(Math.sin(angle)), 0.03) * 0.6;
          const fold = Math.sin(angle * 6 + y * 31 + 3.2) * 0.014
            + Math.sin(angle * 11 - y * 19 + 6.4) * 0.008;
          let shade = 0.99 + fold;
          if (index <= 1) shade -= 0.045;
          if (index >= rings.length - 2) shade -= 0.04;
          shade -= sideSeam * 0.03;
          shade -= gaussian(t - 0.42, 0.3) * 0.006;
          const noise = (hash01(Math.round(x * 700), Math.round(y * 700), 0, 71) - 0.5) * 0.012;
          shade += noise;
          return [clamp(shade), clamp(shade), clamp(shade)];
        },
      },
      boneIndex,
    ),
  };
}

function armPoint(arm: ArmSpec, t: number): Vector3 {
  const point = t <= 1
    ? arm.root.clone().lerp(arm.elbow, Math.max(0, t))
    : arm.elbow.clone().lerp(arm.wrist, Math.min(1, t - 1));
  return point;
}

function buildSleeve(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  long: boolean,
): GarmentPart {
  const arm = anatomy.arms[side];
  const gap = topGap(anatomy) * 1.35;
  const endT = long ? 1.9 : 0.56;
  const ys: TubeStation[] = [];
  const count = 11;
  const shoulderRadius = arm.radiusAt(0.07) + gap * 1.6;
  for (let i = 0; i < count; i += 1) {
    const t = (endT * i) / (count - 1);
    const center = armPoint(arm, t);
    let radius = arm.radiusAt(t) + gap + (i === count - 1 ? gap * 0.5 : 0);
    if (t < 0.22) radius = Math.max(radius, shoulderRadius * (0.88 + t * 0.5));
    ys.push({ center, radiusX: radius, radiusZ: radius, exponent: 2.05 });
  }
  return {
    name: `outfit.sleeve.${side}`,
    part: `sleeve.${side}`,
    material: 'top',
    builder: buildTubeWithBones(
      ys,
      {
        sides: Math.max(12, sides - 4),
        capStart: true,
        capEnd: false,
        weightAt: (_x, _y, _z, ring) => {
          const t = (endT * ring) / (count - 1);
          return armWeights(t, side);
        },
        colorAt: (angle, station) => {
          const fold = Math.sin(angle * 5 + station.center.y * 33) * 0.017;
          let shade = 0.99 + fold;
          if (angle > Math.PI * 0.35 && angle < Math.PI * 1.65) shade -= 0.02;
          return [clamp(shade), clamp(shade), clamp(shade)];
        },
      },
      boneIndex,
    ),
  };
}

function legPoint(leg: LegSpec, t: number): Vector3 {
  return t <= 1
    ? leg.root.clone().lerp(leg.knee, Math.max(0, t))
    : leg.knee.clone().lerp(leg.ankle, Math.min(1, t - 1));
}

function buildBottomBody(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
): GarmentPart {
  const gap = bottomGap(anatomy);
  const topY = anatomy.waistY + anatomy.height * 0.015;
  const bottomY = anatomy.crotchY + anatomy.height * 0.012;
  const ys: number[] = [];
  const samples = 10;
  for (let i = 0; i < samples; i += 1) {
    ys.push(lerp(bottomY, topY, i / (samples - 1)));
  }
  const rings: VerticalRing[] = ys.map((y, index) => {
    const base = torsoRingAt(anatomy, y);
    const ring = clothRing(base, gap, 7.4, anatomy.height, anatomy.params['body.fat'], index <= 1 ? gap * 0.35 : 0);
    if (index >= samples - 2) {
      ring.halfWidth *= 1.003;
      ring.frontDepth *= 1.002;
    }
    return ring;
  });
  const yMin = ys[0];
  const yMax = ys[ys.length - 1];
  return {
    name: 'outfit.bottom',
    part: 'bottom',
    material: 'bottom',
    builder: buildVerticalLoftWithBones(
      rings,
      {
        sides,
        capTop: false,
        capBottom: true,
        weightAt: (_x, y) => torsoWeights(y, anatomy),
        colorAt: (angle, _ring, index, x, y) => {
          const t = (y - yMin) / Math.max(0.0001, yMax - yMin);
          const sideSeam = gaussian(Math.abs(Math.sin(angle)), 0.035) * 0.4;
          const backPocket = Math.max(0, Math.cos(angle)) < 0.2
            ? gaussian(Math.abs(Math.abs(x) - anatomy.height * 0.045), anatomy.height * 0.012)
              * gaussian(t - 0.45, 0.1)
            : 0;
          let shade = 0.985
            + Math.sin(angle * 5 + y * 27 + 7.4) * 0.012
            + Math.sin(angle * 9 - y * 17) * 0.006;
          if (index >= rings.length - 2) shade -= 0.055;
          if (index <= 1) shade -= 0.03;
          shade -= sideSeam * 0.04;
          shade -= backPocket * 0.04;
          return [clamp(shade), clamp(shade), clamp(shade)];
        },
      },
      boneIndex,
    ),
  };
}

function buildPantLeg(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  short: boolean,
): GarmentPart {
  const leg = anatomy.legs[side];
  const gap = bottomGap(anatomy);
  const endT = short ? 0.82 : 1.94;
  const count = short ? 8 : 12;
  const stations: TubeStation[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = (endT * i) / (count - 1);
    const center = legPoint(leg, t);
    let radius = leg.radiusAt(t) + gap;
    if (t < 0.15) radius += gap * 0.8;
    if (i === count - 1) radius += gap * 0.85;
    if (i === count - 2) radius += gap * 0.2;
    stations.push({ center, radiusX: radius, radiusZ: radius * 1.03, exponent: 2.08 });
  }
  return {
    name: `outfit.pant.${side}`,
    part: `pant.${side}`,
    material: 'bottom',
    builder: buildTubeWithBones(
      stations,
      {
        sides: Math.max(14, sides - 6),
        capStart: false,
        capEnd: false,
        weightAt: (_x, _y, _z, ring) => {
          const t = (endT * ring) / (count - 1);
          return legWeights(t, side);
        },
        colorAt: (angle, station, index) => {
          const t = index / (count - 1);
          const inner = side === 'L'
            ? Math.abs(angle - Math.PI) < 0.14
            : Math.abs(angle) < 0.14;
          const outer = side === 'L'
            ? Math.abs(angle) < 0.12 || Math.abs(angle - TAU) < 0.12
            : Math.abs(angle - Math.PI) < 0.12;
          let shade = 0.985
            + Math.sin(angle * 7 + station.center.y * 29) * 0.014
            + Math.sin(angle * 12 - station.center.y * 18) * 0.006;
          if (inner) shade -= 0.035;
          if (outer) shade -= 0.018;
          if (index <= 0) shade -= 0.03;
          if (index >= count - 2) shade -= 0.045;
          const knee = gaussian(t - 0.52, 0.06) * 0.02;
          shade -= knee;
          return [clamp(shade), clamp(shade), clamp(shade)];
        },
      },
      boneIndex,
    ),
  };
}

function buildShoeUpper(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  boot: boolean,
): GarmentPart {
  const h = anatomy.height;
  const foot = anatomy.feet[side];
  const cx = foot.ankle.x;
  const sole = foot.soleY;
  const gap = h * 0.007;
  const stations: Array<{ z: number; width: number; bottom: number; top: number }> = boot
    ? [
        { z: foot.heel.z - h * 0.004, width: foot.heelWidth * 0.96, bottom: sole + h * 0.012, top: h * 0.105 },
        { z: foot.heel.z + h * 0.016, width: foot.heelWidth * 1.04, bottom: sole + h * 0.012, top: h * 0.115 },
        { z: -h * 0.005, width: foot.width * 0.94, bottom: sole + h * 0.012, top: h * 0.125 },
        { z: h * 0.026, width: foot.width * 1.02, bottom: sole + h * 0.012, top: h * 0.075 },
        { z: h * 0.05, width: foot.width * 1.08, bottom: sole + h * 0.012, top: h * 0.052 },
        { z: h * 0.07, width: foot.width * 1.03, bottom: sole + h * 0.014, top: h * 0.038 },
        { z: h * 0.084, width: foot.width * 0.96, bottom: sole + h * 0.016, top: h * 0.05 },
        { z: h * 0.1, width: foot.width * 0.84, bottom: sole + h * 0.018, top: h * 0.042 },
        { z: foot.toeTip.z + h * 0.006, width: foot.width * 0.4, bottom: sole + h * 0.02, top: h * 0.026 },
      ]
    : [
        { z: foot.heel.z - h * 0.004, width: foot.heelWidth * 0.98, bottom: sole + h * 0.012, top: h * 0.085 },
        { z: foot.heel.z + h * 0.016, width: foot.heelWidth * 1.05, bottom: sole + h * 0.012, top: h * 0.095 },
        { z: -h * 0.005, width: foot.width * 0.95, bottom: sole + h * 0.012, top: h * 0.09 },
        { z: h * 0.026, width: foot.width * 1.03, bottom: sole + h * 0.012, top: h * 0.065 },
        { z: h * 0.05, width: foot.width * 1.1, bottom: sole + h * 0.012, top: h * 0.048 },
        { z: h * 0.07, width: foot.width * 1.05, bottom: sole + h * 0.014, top: h * 0.035 },
        { z: h * 0.084, width: foot.width * 0.96, bottom: sole + h * 0.016, top: h * 0.045 },
        { z: h * 0.1, width: foot.width * 0.84, bottom: sole + h * 0.018, top: h * 0.038 },
        { z: foot.toeTip.z + h * 0.006, width: foot.width * 0.4, bottom: sole + h * 0.02, top: h * 0.024 },
      ];
  const builder = new MeshBuilder(boneIndex);
  const grid: number[][] = [];
  for (let si = 0; si < stations.length; si += 1) {
    const st = stations[si];
    const cy = (st.top + st.bottom) * 0.5;
    const hh = (st.top - st.bottom) * 0.5;
    const row: number[] = [];
    for (let i = 0; i < sides; i += 1) {
      const angle = (i / sides) * TAU;
      const sx = (st.width * 0.5 + gap) * Math.cos(angle);
      const sy = hh * Math.sin(angle);
      const cyc = cy;
      const x = cx + sx;
      const y = cyc + sy;
      const z = st.z;
      const soleShade = 1 - clamp01((y - sole) / (h * 0.02));
      const fold = Math.sin(angle * 4 + z * 90) * 0.01;
      const shade = 0.99 + fold - soleShade * 0.11;
      row.push(builder.vertex(x, y, z, i / sides, si / (stations.length - 1), [clamp(shade), clamp(shade), clamp(shade)], footWeights(z, y, anatomy, side)));
    }
    grid.push(row);
  }
  for (let si = 0; si < stations.length - 1; si += 1) {
    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      builder.quad(grid[si][i], grid[si][next], grid[si + 1][next], grid[si + 1][i]);
    }
  }
  const cap = (index: number, z: number, top: boolean): void => {
    const st = stations[index];
    const cy = (st.top + st.bottom) * 0.5;
    const center = builder.vertex(cx, cy, z, 0.5, top ? 1 : 0, [0.92, 0.92, 0.92], footWeights(z, cy, anatomy, side));
    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      if (top) builder.triangle(center, grid[index][i], grid[index][next]);
      else builder.triangle(center, grid[index][next], grid[index][i]);
    }
  };
  cap(0, stations[0].z, false);
  cap(stations.length - 1, stations[stations.length - 1].z, true);

  if (boot) {
    // Ankle shaft.
    const cuffTop = anatomy.ankleY + h * 0.17;
    const cuffBottom = anatomy.ankleY - h * 0.01;
    const cuffRings: VerticalRing[] = [];
    for (let i = 0; i < 4; i += 1) {
      const t = i / 3;
      const radius = h * 0.043 + t * h * 0.005;
      cuffRings.push({
        y: lerp(cuffBottom, cuffTop, t),
        centerX: cx,
        halfWidth: radius,
        frontDepth: radius * 1.15,
        backDepth: radius * 1.02,
        centerZ: foot.ankle.z,
        exponent: 2.1,
      });
    }
    const cuff = buildVerticalLoftWithBones(cuffRings, {
      sides,
      capTop: false,
      capBottom: false,
      weightAt: (_x, y) => {
        const t = smoothstep(cuffBottom, cuffTop, y);
        return [
          { bone: `foot.${side}`, weight: 1 - t * 0.5 },
          { bone: `shin.${side}`, weight: t * 0.5 },
        ];
      },
      colorAt: (angle) => {
        const shade = 0.98 + Math.sin(angle * 5) * 0.01;
        return [clamp(shade), clamp(shade), clamp(shade)];
      },
    }, boneIndex);
    builder.addGeometry(cuff);
  }

  return {
    name: `outfit.shoe.${side}`,
    part: `shoe.${side}`,
    material: 'shoe',
    builder,
  };
}

function buildSole(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
): GarmentPart {
  const h = anatomy.height;
  const foot = anatomy.feet[side];
  const centerZ = ((foot.heel.z - h * 0.006) + (foot.toeTip.z + h * 0.008)) * 0.5;
  const length = (foot.toeTip.z + h * 0.008) - (foot.heel.z - h * 0.006);
  const width = foot.width * 1.15;
  const top = foot.soleY + h * 0.022;
  const rings: VerticalRing[] = [
    { y: foot.soleY, centerX: foot.ankle.x, halfWidth: width * 0.47, frontDepth: length * 0.48, backDepth: length * 0.48, centerZ, exponent: 2.35 },
    { y: top, centerX: foot.ankle.x, halfWidth: width * 0.5, frontDepth: length * 0.5, backDepth: length * 0.5, centerZ, exponent: 2.35 },
  ];
  const builder = buildVerticalLoftWithBones(rings, {
    sides,
    capTop: false,
    capBottom: true,
    weightAt: (_x, y, z) => footWeights(z, y, anatomy, side),
    colorAt: (angle) => {
      const stripe = Math.sin(angle * 6) * 0.02;
      const shade = 0.97 + stripe;
      return [clamp(shade), clamp(shade), clamp(shade)];
    },
  }, boneIndex);
  return { name: `outfit.sole.${side}`, part: `sole.${side}`, material: 'sole', builder };
}

function buildLaces(
  anatomy: Anatomy,
  side: Side,
  boneIndex: ReadonlyMap<BoneId, number>,
): GarmentPart | null {
  const h = anatomy.height;
  const foot = anatomy.feet[side];
  const builder = new MeshBuilder(boneIndex);
  const cx = foot.ankle.x;
  for (let i = 0; i < 3; i += 1) {
    const z = h * 0.018 + i * h * 0.012;
    const y = h * 0.072 - i * h * 0.004;
    const half = foot.width * (0.38 - i * 0.02);
    const thickness = h * 0.0035;
    const corners = [
      [cx - half, y, z - thickness], [cx + half, y, z - thickness],
      [cx + half, y + h * 0.003, z + thickness], [cx - half, y + h * 0.003, z + thickness],
    ];
    const indices = corners.map(([x, yy, zz]) => builder.vertex(x, yy, zz, 0, 0, [1, 1, 1], [{ bone: `foot.${side}`, weight: 1 }]));
    builder.quad(indices[0], indices[1], indices[2], indices[3]);
    builder.quad(indices[0], indices[2], indices[1], indices[3]);
  }
  return { name: `outfit.laces.${side}`, part: `laces.${side}`, material: 'accent', builder };
}

export function buildOutfit(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
): GarmentPart[] {
  const parts: GarmentPart[] = [];
  const top = anatomy.params['outfit.top'];
  if (top !== 'none') {
    parts.push(buildTopBody(anatomy, boneIndex, sides, top));
    if (top === 'tee') parts.push(buildSleeve(anatomy, 'L', boneIndex, sides, false), buildSleeve(anatomy, 'R', boneIndex, sides, false));
    if (top === 'longsleeve') parts.push(buildSleeve(anatomy, 'L', boneIndex, sides, true), buildSleeve(anatomy, 'R', boneIndex, sides, true));
  }
  const bottom = anatomy.params['outfit.bottom'];
  if (bottom !== 'none') {
    parts.push(buildBottomBody(anatomy, boneIndex, sides));
    const short = bottom === 'shorts';
    parts.push(buildPantLeg(anatomy, 'L', boneIndex, sides, short), buildPantLeg(anatomy, 'R', boneIndex, sides, short));
  }
  const shoes = anatomy.params['outfit.shoes'];
  if (shoes !== 'barefoot') {
    const boot = shoes === 'boots';
    for (const side of ['L', 'R'] as const) {
      parts.push(buildShoeUpper(anatomy, side, boneIndex, sides, boot));
      parts.push(buildSole(anatomy, side, boneIndex, Math.max(16, sides - 4)));
      const laces = buildLaces(anatomy, side, boneIndex);
      if (laces) parts.push(laces);
    }
  }
  return parts;
}
