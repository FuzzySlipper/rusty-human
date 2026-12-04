import { Vector3, CatmullRomCurve3 } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId } from '../rig/bones';
import { headWeights, torsoWeights, torsoWeightsWithShoulders } from '../rig/weights';
import { fairMeasuredRings, softenRim } from './loft-fairing';
import { refineAnteriorTorso } from './torso-detail';
import { buildArm, buildLeg, fitOuterThigh } from './limbs';
import { hipOpenings, joinLimb, loopLengths, shoulderHole, type BodySeam } from './junctions';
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

/**
 * Torso sculptor. Rings carry the gross section; the drivers here add the
 * pectoral shelf, belly, glutes, lats and sternum/spine grooves.
 */
export function buildTorso(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  armSides: number, legSides: number,
) {
  const rings = anatomy.torsoCage;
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
    const collarRows = rings.length - top - 1;
    softenRim(torso, (top + 1) * sides, collarRows, sides, r => smoothRange(r, 0, collarRows - 1));
  }
  const coarseCageEnd = torso.indices.length;
  const hips = hipOpenings(torso, anatomy, sides);
  const limbs: Record<string, MeshBuilder> = {};
  const seams: BodySeam[] = [];
  for (const side of ['L', 'R'] as const) {
    for (const region of ['arm', 'leg'] as const) {
      const arm = region === 'arm';
      const limbSides = arm ? armSides : legSides;
      const limb = (arm ? buildArm : buildLeg)(anatomy, side, boneIndex, limbSides);
      const seam = joinLimb(torso, arm ? shoulders[side].rim : hips[side], limb, limbSides, region, side, anatomy);
      limbs[seam.targetPart] = limb;
      seams.push(seam);
    }
  }
  const cageIndexCount = refineAnteriorTorso(torso, anatomy, sides, coarseCageEnd, boneIndex);
  for (const mesh of [torso, limbs['body.leg.L'], limbs['body.leg.R']]) shapePelvis(mesh, anatomy);
  if (anatomy.bust.gain) for (const mesh of [torso, limbs['body.arm.L'], limbs['body.arm.R']]) {
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const p = anatomy.bust.point(mesh.positions[i], mesh.positions[i+1], mesh.positions[i+2]);
      mesh.positions[i] = p.x; mesh.positions[i+1] = p.y; mesh.positions[i+2] = p.z;
    }
  }
  for (const side of ['L', 'R'] as const) fitOuterThigh(limbs[`body.leg.${side}`], anatomy, side);
  return { torso, limbs, seams, cageIndexCount };
}

function shapePelvis(mesh: MeshBuilder, anatomy: Anatomy) {
  const { build, height, hipY, shoulderY } = anatomy;
  if (!build.curves && !build.muscle) return;
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const t = (mesh.positions[i + 1] - hipY) / (shoulderY - hipY);
    if (t < -0.85 || t > 0.6) continue;
    const p = build.pelvisPoint(mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2], hipY, shoulderY - hipY, height);
    mesh.positions[i] = p.x; mesh.positions[i + 2] = p.z;
  }
}

function clamp(value: number): number {
  return Math.min(1.18, Math.max(0.64, value));
}

function smoothRange(value: number, a: number, b: number): number {
  const t = Math.min(1, Math.max(0, (value - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Join corresponding meridians on the actual collar and mandible. The jaw
 * rises toward the nape, so each column has its own length and skin gradient. */
export function buildNeck(
  anatomy: Anatomy, boneIndex: ReadonlyMap<BoneId, number>,
  torso: MeshBuilder, torsoSides: number, head: MeshBuilder, sides: number,
): MeshBuilder {
  const collar = anatomy.torsoRings.length - 1;
  // The torso charts run across the chest and the skull charts run around
  // the head. Match distance around the rims before drawing neck meridians.
  const collarRim = Array.from({ length: torsoSides }, (_, i) => torso.positionAt(collar * torsoSides + i));
  const collarCurve = new CatmullRomCurve3(collarRim, true);
  const lowerCollar = new CatmullRomCurve3(Array.from({ length: torsoSides }, (_, i) => torso.positionAt((collar - 2) * torsoSides + i)), true);
  const jaw = Array.from({ length: sides }, (_, i) => head.positionAt(i));
  const jawU = loopLengths(jaw);
  const columns = jaw.map((b, i) => {
    const a = collarCurve.getPointAt(jawU[i]);
    const front = Math.max(0, Math.cos(i * TAU / sides));
    const rise = b.y - a.y, spread = b.x - a.x, depth = b.z - a.z;
    const c = new Vector3(a.x + spread * 0.20, a.y + rise * (0.37 + 0.31 * front), a.z + depth * (0.22 - 0.16 * front));
    const indexedCollar = collarCurve.getPoint(i / sides);
    const tangent = indexedCollar.clone().sub(lowerCollar.getPoint(i / sides)).normalize();
    const collarReach = Math.min(a.distanceTo(b) * 0.32, (c.y - a.y) / Math.max(0.35, tangent.y));
    c.lerp(a.clone().addScaledVector(tangent, collarReach), 0.80);
    const d = new Vector3(b.x - spread * 0.36, b.y - rise * (0.30 - 0.22 * front), b.z - depth * 0.35);
    if (!anatomy.measured) {
      d.x -= Math.sin(i * TAU / sides) * anatomy.height * 0.003;
      d.z -= Math.cos(i * TAU / sides) * anatomy.height * 0.004;
    }
    return { a, b, c, d, indexedCollar, base: torsoWeights(a.y, anatomy), jaw: headWeights(b.y, anatomy) };
  });
  const steps = 12;
  const rings: VerticalRing[] = Array.from({ length: steps - 1 }, (_, row) => {
    const t = (row + 1) / steps, u = 1 - t;
    return { y: 0, halfWidth: 0, frontDepth: 0, backDepth: 0, centerZ: 0, exponent: 2,
      outline: angle => {
        const { a, b, c, d, indexedCollar } = columns[Math.round(angle * sides / TAU) % sides];
        // Start on the collar's fixed index correspondence, then distribute
        // the meridians by physical distance as they approach the wider jaw.
        return indexedCollar.clone().sub(a).multiplyScalar(1 - smoothRange(t, 0, 0.78))
          .addScaledVector(a, u ** 3).addScaledVector(c, 3 * u * u * t)
          .addScaledVector(d, 3 * u * t * t).addScaledVector(b, t ** 3);
      } };
  });
  return buildVerticalLoftWithBones(rings, { sides,
    weightAt: (_x, _y, _z, row, angle) => {
      const { base, jaw } = columns[Math.round(angle * sides / TAU) % sides];
      const t = smoothRange((row + 1) / steps, 0, 1);
      return [...base.map(w => ({ ...w, weight: w.weight * (1 - t) })),
        ...jaw.map(w => ({ ...w, weight: w.weight * t }))];
    },
  }, boneIndex);
}
