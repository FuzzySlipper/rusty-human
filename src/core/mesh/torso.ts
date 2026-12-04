import type { Anatomy } from '../anatomy';
import type { BoneId } from '../rig/bones';
import { torsoWeightsWithShoulders } from '../rig/weights';
import { fairMeasuredRings } from './loft-fairing';
import { buildArm, buildLeg } from './limbs';
import { hipOpenings, joinLimb, shoulderHole, type BodySeam } from './junctions';
import {
  buildVerticalLoftWithBones,
  gaussian,
  hash01,
  type MeshBuilder,
  type VerticalRing,
} from './geometry';

const TAU = Math.PI * 2;

function angleDistance(a: number, b: number): number {
  const d = Math.abs(a - b) % TAU;
  return d > Math.PI ? TAU - d : d;
}

/** Shared mass displacement used by skin and by every garment shell. */
export function torsoDriverOffset(
  angle: number,
  ring: { pec?: number; glute?: number; belly?: number; lat?: number },
  height: number,
  fat: number,
): { x: number; z: number } {
  const h = height;
  const side = Math.sign(Math.sin(angle));
  angle = Math.acos(Math.cos(angle));
  const pec = ring.pec ?? 0;
  const glute = ring.glute ?? 0;
  const belly = ring.belly ?? 0;
  const lat = ring.lat ?? 0;
  const front = Math.max(0, Math.cos(angle));
  let dx = 0;
  let dz = 0;

  if (pec > 0.001) {
    const lobe = gaussian(angleDistance(angle, 0), 0.7) + gaussian(angleDistance(angle, 0.62), 0.33);
    const mass = lobe * pec * front;
    dz += mass * h * 0.0085;
    dz -= pec * h * 0.0075 * gaussian(angle, 0.14);
    dx += Math.sin(angle) * pec * h * 0.0025 * front;
  }
  if (belly > 0.001) {
    const mass = (gaussian(angle, 0.62) + gaussian(angle, 0.2) * 0.35) * belly;
    dz += mass * h * 0.012;
    if (fat > 0.5) dz += mass * (fat - 0.5) * h * 0.01;
  }
  if (glute > 0.001) {
    const mass = gaussian(angleDistance(angle, Math.PI - 0.55), 0.36)
      + gaussian(angleDistance(angle, Math.PI + 0.55), 0.36);
    dz -= mass * glute * h * 0.0135;
    dz += glute * h * 0.0035 * gaussian(angleDistance(angle, Math.PI), 0.12);
  }
  if (lat > 0.001) {
    dx += Math.sin(angle) * lat * h * 0.006 * gaussian(angleDistance(Math.abs(angle), Math.PI / 2), 0.55);
  }
  return { x: side * dx, z: dz };
}

/**
 * Torso sculptor. Rings carry the gross section; the drivers here add the
 * pectoral shelf, belly, glutes, lats and sternum/spine grooves.
 */
export function buildTorso(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  limbSides: number,
) {
  const h = anatomy.height;
  const fat = anatomy.params['body.fat'];
  const rings: VerticalRing[] = anatomy.torsoRings.map((ring) => {
    if (ring.outline) return ring;
    const t = (ring.y - anatomy.torsoBottomY) / Math.max(0.0001, anatomy.torsoTopY - anatomy.torsoBottomY);
    return {
      ...ring,
      displace: (angle) => {
        const offset = torsoDriverOffset(angle, ring, h, fat);
        const back = Math.max(0, -Math.cos(angle));
        const lumbar = Math.exp(-((t - 0.4) ** 2) / 0.008);
        offset.z -= back * lumbar * (0.002 + fat * 0.004) * h;
        const front = Math.max(0, Math.cos(angle));
        const lowPelvis = 1 - smoothRange(ring.y, anatomy.torsoBottomY, anatomy.hipY + h * 0.045);
        const y = -h * lowPelvis * (0.024 * front * front + 0.012 * back * back);
        const x = Math.abs(Math.sin(angle));
        const relief = 0.48 + anatomy.params['body.muscle'] * (1 - fat);
        const abdomen = gaussian(t - 0.46, 0.14) * (gaussian(x - 0.30, 0.23) - 0.4 * gaussian(x, 0.095));
        const ribArch = gaussian(t - (0.48 + 0.13 * (1 - x)), 0.042) * gaussian(x - 0.45, 0.32);
        offset.z += h * relief * front * (0.0065 * abdomen - 0.0048 * ribArch);
        return { ...offset, y };
      },
    };
  });

  const yMin = anatomy.torsoBottomY;
  const yMax = anatomy.torsoTopY;
  const shoulders = { L: shoulderHole(anatomy, 'L', sides), R: shoulderHole(anatomy, 'R', sides) };
  const torso = buildVerticalLoftWithBones(
    rings,
    {
      sides,
      capTop: false,
      omitQuad: (ring, i) => shoulders.L.contains(ring, i) || shoulders.R.contains(ring, i),
      colorAt: (angle, ring, ringIndex, x, y, z) => {
        angle = Math.acos(Math.cos(angle));
        const t = (y - yMin) / Math.max(0.0001, yMax - yMin);
        const front = Math.max(0, Math.cos(angle));
        const back = Math.max(0, -Math.cos(angle));
        const side = Math.abs(Math.sin(angle));
        let r = 1, g = 1, b = 1;
        const noise = (hash01(Math.round(x * 900), Math.round(y * 900), Math.round(z * 900), 7) - 0.5) * 0.022;
        r += noise; g += noise; b += noise;

        // Sternum shadow and pectoral underside.
        const sternum = gaussian(angle, 0.16) * (ring.pec ?? 0);
        const pecUnder = gaussian(t - 0.63, 0.035) * front * 0.9;
        const shade = sternum * 0.075 + pecUnder * 0.05;
        r -= shade * 1.06; g -= shade * 1.08; b -= shade * 1.12;

        // Navel / lower-abdomen crease.
        const navel = gaussian(angle, 0.11) * gaussian(t - 0.42, 0.035);
        r -= navel * 0.1; g -= navel * 0.11; b -= navel * 0.12;

        // Spinal groove.
        const spine = gaussian(angleDistance(angle, Math.PI), 0.16) * smoothRange(t, 0.3, 0.85);
        r -= spine * 0.04; g -= spine * 0.045; b -= spine * 0.05;

        // Armpit and hip crease ambient darkening.
        const armpit = gaussian(angleDistance(Math.abs(angle), Math.PI / 2), 0.35)
          * gaussian(t - 0.78, 0.035) * side;
        r -= armpit * 0.06; g -= armpit * 0.065; b -= armpit * 0.07;

        const waistShadow = gaussian(t - 0.35, 0.06) * back * 0.025;
        r -= waistShadow; g -= waistShadow; b -= waistShadow;

        // A touch of warmth on the chest, coolness in the sides.
        if (front > 0.2 && t > 0.55) { r += 0.012 * front; g += 0.002 * front; }
        if (side > 0.7) { b += 0.006 * side; }

        // Nipples: a faint darker disc, geometry-free and deliberately subtle.
        const nipple = gaussian(angleDistance(angle, 0.34), 0.055)
          * gaussian(t - 0.69, 0.014) * front;
        r -= nipple * 0.1; g -= nipple * 0.12; b -= nipple * 0.11;

        void ringIndex;
        return [clamp(r), clamp(g), clamp(b)];
      },
      weightAt: (x, y) => {
        const side = x >= 0 ? 'L' : 'R';
        return torsoWeightsWithShoulders(x, y, anatomy, side);
      },
    },
    boneIndex,
  );
  if (anatomy.measured) {
    const { bottom, top } = anatomy.shoulderOpening;
    fairMeasuredRings(torso, bottom * sides, top - bottom + 1, sides, 1);
  }
  const hips = hipOpenings(torso, anatomy, sides);
  const limbs: Record<string, MeshBuilder> = {};
  const seams: BodySeam[] = [];
  for (const side of ['L', 'R'] as const) {
    for (const region of ['arm', 'leg'] as const) {
      const arm = region === 'arm';
      const limb = (arm ? buildArm : buildLeg)(anatomy, side, boneIndex, limbSides);
      const seam = joinLimb(torso, arm ? shoulders[side].rim : hips[side], limb, limbSides, region, side, anatomy);
      limbs[seam.targetPart] = limb;
      seams.push(seam);
    }
  }
  return { torso, limbs, seams };
}

function clamp(value: number): number {
  return Math.min(1.18, Math.max(0.64, value));
}

function smoothRange(value: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Neck column, tucked into both the torso and the skull. */
export function buildNeck(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
): MeshBuilder {
  const h = anatomy.height;
  const head = anatomy.head;
  const rings: VerticalRing[] = [];
  const bottomY = anatomy.torsoTopY + h * 0.002;
  const topY = anatomy.chinY - h * 0.004;
  const steps = 7;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = bottomY + (topY - bottomY) * t;
    if (anatomy.measured) {
      const section = anatomy.head.sectionAt((anatomy.crownY - y) / head.height);
      const girth = anatomy.params['body.neckGirth'];
      rings.push({ ...section, outline: angle => {
        const p = section.outline!(angle);
        return { x: p.x * girth, y: p.y, z: p.z * girth };
      } });
      continue;
    }
    const radius = anatomy.neckRadius * (0.99 - 0.12 * Math.sin(t * Math.PI) - 0.14 * t);
    rings.push({
      y, halfWidth: radius, frontDepth: radius * (0.93 - 0.12 * t), backDepth: radius * (1.0 + 0.08 * t),
      centerZ: -h * 0.006 * t, exponent: 2.1,
      displace: angle => ({ x: 0, z: 0, y: head.height * 0.105 * t * (1 - Math.cos(angle)) / 2 }),
    });
  }
  return buildVerticalLoftWithBones(
    rings,
    {
      sides,
      capTop: false,
      capBottom: false,
      weightAt: (_x, y) => {
        const t = smoothRange(y, anatomy.neckBaseY, anatomy.chinY);
        return [
          { bone: 'neck', weight: Math.max(0.1, 1 - t * 0.8) },
          { bone: 'head', weight: t * 0.8 },
          { bone: 'chest', weight: Math.max(0, 0.15 - t * 0.15) },
        ];
      },
      colorAt: (angle, _ring, _index, x, y) => {
        const noise = (hash01(Math.round(x * 900), Math.round(y * 900), 3, 11) - 0.5) * 0.02;
        let shade = 0.98 + noise;
        if (angle > Math.PI * 0.8 && angle < Math.PI * 1.2) shade -= 0.025;
        if (y > anatomy.chinY - h * 0.01) shade -= 0.04;
        return [clamp(shade), clamp(shade), clamp(shade * 1.005)];
      },
    },
    boneIndex,
  );
}
