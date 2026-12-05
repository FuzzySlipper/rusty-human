import type { Mesh } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId, Side } from '../rig/bones';
import { footWeights } from '../rig/weights';
import { MeshBuilder, buildVerticalLoftWithBones, clamp01, smoothstep, type VerticalRing } from './geometry';
import { buildFittedGarments } from './garment-shell';
import { ridingBoot } from './riding-boot';
import { buildCapturedGarments } from './captured-garment';
import type { CapturedOutfit } from '../capture';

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
    // Straight shafts remain available for original recipes.
    const cuffTop = anatomy.ankleY + h * 0.17 * anatomy.params['outfit.bootHeight'];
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
  sides: number, skin: Record<string, Mesh>, cageIndexCount: number, captured?: CapturedOutfit,
): GarmentPart[] {
  // A captured outfit replaces the procedural top and bottom, and the shoes
  // too when it was measured over the feet.
  const parts = captured ? buildCapturedGarments(anatomy, boneIndex, skin, captured)
    : buildFittedGarments(anatomy, boneIndex, skin, cageIndexCount);
  const shoes = anatomy.params['outfit.shoes'];
  const capturedFeet = captured && (captured.parts['body.foot.L'] || captured.parts['body.foot.R']);
  if (shoes !== 'barefoot' && !capturedFeet) {
    const boot = shoes === 'boots';
    for (const side of ['L', 'R'] as const) {
      if (boot && (anatomy.params['outfit.bootCuffHeight'] || anatomy.params['outfit.bootFlare'])) {
        parts.push(...ridingBoot(anatomy,side,boneIndex,sides,skin[`body.foot.${side}`]));
        continue;
      }
      parts.push(buildShoeUpper(anatomy, side, boneIndex, sides, boot));
      parts.push(buildSole(anatomy, side, boneIndex, Math.max(16, sides - 4)));
      const laces = buildLaces(anatomy, side, boneIndex);
      if (laces) parts.push(laces);
    }
  }
  return parts;
}
