import {
  BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  SphereGeometry,
  Vector3,
} from 'three';
import type { Anatomy, HeadSpec } from '../anatomy';
import type { Palette, HumanMaterials } from '../palette';
import { tintRatio } from '../palette';
import type { BoneId } from '../rig/bones';
import { headWeights } from '../rig/weights';
import {
  buildVerticalLoftWithBones,
  gaussian,
  smoothstep,
  hash01,
  superellipse,
  type MeshBuilder,
  type VerticalRing,
} from './geometry';
import { curvedTube, withVertexColor } from './feature';
import { fairMeasuredRings, softenRim } from './loft-fairing';
import { lipSection } from '../face-surface';

const TAU = Math.PI * 2;

function clamp(value: number, min = 0.55, max = 1.2): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Sample a point on the bare skull, with an optional outward offset. Hair,
 * beard patches and ears all seat against this so they cannot float.
 */
export function sampleHeadSurface(
  head: HeadSpec,
  t: number,
  angle: number,
  offset = 0,
): Vector3 {
  const ring = head.sectionAt(t);
  const base: { x: number; y?: number; z: number } = ring.outline?.(angle) ?? superellipse(angle, ring.halfWidth, ring.frontDepth, ring.backDepth, ring.exponent);
  const x = base.x;
  const z = !ring.outline && Math.cos(angle) > 0 ? head.faceZAt(t, x) : ring.centerZ + base.z;
  const normal = new Vector3(x, 0, z - ring.centerZ).normalize();
  return new Vector3(x + normal.x * offset, ring.y + (base.y ?? 0) + offset * 0.2, z + normal.z * offset);
}

export function buildHead(
  anatomy: Anatomy,
  boneIndex: ReadonlyMap<BoneId, number>,
  sides: number,
  palette: Palette,
  blockout: boolean,
): MeshBuilder {
  const h = anatomy.height;
  const head = anatomy.head;
  const params = anatomy.params;
  const eyeRadius = head.eyeRadius;
  const stubble = blockout ? 'none' : params['style.facialHair'];
  const stubbleRatio = tintRatio(palette.skin, palette.brows);

  const count = Math.round(sides * 1.6);
  const rings: VerticalRing[] = Array.from({ length: count + 1 }, (_, row) => {
    const t = row / count;
    const section = head.sectionAt(t);
    if (section.outline) return section;
    return {
      ...section,
      displace: angle => {
        const jaw = Math.max(0, (t - 0.70) / 0.30);
        const y = head.height * 0.15 * jaw * jaw * (1 - Math.cos(angle)) / 2;
        if (Math.cos(angle) <= 0) return { x: 0, y, z: 0 };
        const base = superellipse(angle, section.halfWidth, section.frontDepth, section.backDepth, section.exponent);
        return { x: 0, y, z: head.faceZAt(t, base.x) - section.centerZ - base.z };
      },
    };
  });

  const skull = buildVerticalLoftWithBones(
    [...rings].reverse(),
    {
      sides: sides * 2,
      capTop: true,
      capTopY: anatomy.crownY,
      capBottom: false,
      weightAt: (_x, y) => headWeights(y, anatomy),
      colorAt: (angle, _ring, _ringIndex, x, y, z) => {
        const t = Math.min(1, Math.max(0, (anatomy.crownY - y) / head.height));
        const front = Math.max(0, Math.cos(angle));
        const noise = (hash01(Math.round(x * 1400), Math.round(y * 1400), Math.round(z * 1400), 41) - 0.5) * 0.018;
        let r = 0.99 + noise;
        let g = 0.985 + noise;
        let b = 0.98 + noise;

        for (const side of [-1, 1]) {
          const eyeX = side * head.eyeX;
          const sx = (x - eyeX) / (eyeRadius * 2.1);
          const sy = (y - head.eyeY) / (eyeRadius * 2.2);
          const socket = Math.exp(-(sx * sx + sy * sy) * 2.3) * front;
          r -= socket * 0.1;
          g -= socket * 0.105;
          b -= socket * 0.095;

          const bx = (x - eyeX * 1.05) / (eyeRadius * 3.4);
          const by = (y - (head.eyeY + head.height * 0.09)) / (h * 0.02);
          const browShadow = Math.exp(-(bx * bx + by * by) * 2.0) * front;
          r -= browShadow * 0.035;
          g -= browShadow * 0.038;
          b -= browShadow * 0.036;

          const cx = (x - side * head.cheekX) / (h * 0.032);
          const cy = (y - head.cheekY) / (h * 0.03);
          const blush = Math.exp(-(cx * cx + cy * cy) * 1.9) * front;
          r += blush * 0.022;
          g -= blush * 0.004;
          b -= blush * 0.006;
        }

        // Nose-side and philtrum shadows.
        const noseSide = gaussian(Math.abs(x) - head.noseHalfWidth * 1.1, h * 0.01)
          * gaussian(y - head.noseTipY, h * 0.025) * front;
        r -= noseSide * 0.032; g -= noseSide * 0.034; b -= noseSide * 0.032;
        const philtrum = gaussian(x, h * 0.004)
          * gaussian(y - (head.mouthY + head.height * 0.035), h * 0.01) * front;
        r -= philtrum * 0.036; g -= philtrum * 0.038; b -= philtrum * 0.038;

        // Warm forehead, cooler under the jaw.
        if (t < 0.3) { r += 0.008; g += 0.003; }
        if (y < anatomy.chinY + h * 0.02) { b += 0.008; }

        // Facial-hair tint.
        if (stubble !== 'none' && y < head.mouthY + head.height * 0.1 && z > -h * 0.01) {
          const jaw = Math.min(1, Math.max(0, (head.mouthY + head.height * 0.06 - y) / (head.height * 0.22)));
          const amount = stubble === 'stubble' ? 0.32 : 0.55;
          const mix = amount * jaw;
          r = r * (1 - mix) + stubbleRatio[0] * mix;
          g = g * (1 - mix) + stubbleRatio[1] * mix;
          b = b * (1 - mix) + stubbleRatio[2] * mix;
        }

        const lip = lipSection(t, x, head.planes);
        const lipTone = (lip.volume * 0.32 + lip.crease * 0.44) * front;
        r -= lipTone * 0.32; g -= lipTone * 0.75; b -= lipTone * 0.66;

        const lipCorner = gaussian(Math.abs(x) - head.mouthHalfWidth, h * 0.006)
          * gaussian(y - head.mouthY, h * 0.005) * front;
        r -= lipCorner * 0.04; g -= lipCorner * 0.04; b -= lipCorner * 0.035;

        return [clamp(r), clamp(g), clamp(b)];
      },
    },
    boneIndex,
  );
  if (anatomy.measured) {
    fairMeasuredRings(skull, 0, rings.length, sides * 2, 4);
    const underJaw = Math.max(3, Math.round(count * 0.065));
    softenRim(skull, 0, underJaw, sides * 2, r => 1 - smoothstep(0, underJaw - 1, r));
  }
  return skull;
}

/* ── Face details ─────────────────────────────────────────────────────────── */

export interface FaceBuild {
  group: Group;
  eyes: Mesh[];
}

function eyeGeometry(
  anatomy: Anatomy,
  side: 'L' | 'R',
  materials: HumanMaterials,
): Group {
  const head = anatomy.head;
  const s = side === 'L' ? 1 : -1;
  const group = new Group();
  group.name = `eye.${side}`;
  const r = head.eyeRadius;
  if (anatomy.measured) {
    // Fit the eyeball behind the measured orbital opening. Polar bands keep
    // the pupil, iris and sclera on one ordinary sphere.
    const segments = 48;
    const globe = new SphereGeometry(1, segments, 32);
    globe.rotateX(Math.PI / 2);
    const radii = anatomy.measured.recipe.eyeRadiiMm;
    globe.scale(r, r * radii[1] / radii[0], r * radii[2] / radii[0]);
    const pupilEnd = segments * 3 * 3, irisEnd = segments * 3 * 9;
    globe.addGroup(0, pupilEnd, 0);
    globe.addGroup(pupilEnd, irisEnd - pupilEnd, 1);
    globe.addGroup(irisEnd, globe.index!.count - irisEnd, 2);
    const eye = new Mesh(globe, [materials.pupil, materials.iris, materials.sclera]);
    eye.name = 'eyeball.' + side;
    eye.position.set(s * head.eyeX, head.eyeY - anatomy.headBoneY, head.eyeZ);
    group.add(eye);
    return group;
  }
  // A domed almond meets the facial field at the eyelid margins. Both the
  // outline and iris sample this patch, so a wider skull still seats the eye.
  const width = r * 1.12;
  const eyeLevel = head.planes.eyeLevel;
  const slope = (head.faceZAt(eyeLevel, s * head.eyeX + r * 0.1) - head.faceZAt(eyeLevel, s * head.eyeX - r * 0.1)) / (r * 0.2);
  const point = (u: number, v: number): Vector3 => {
    const x = s * head.eyeX + width * u;
    const y = head.eyeY + r * (v * (v >= 0 ? 0.39 : 0.30) + 0.11 * s * u)
      + Math.tan(head.eyeTilt) * s * u * width;
    const z = head.eyeZ + slope * (x - s * head.eyeX) + r * (0.26 - 0.46 * u * u - 0.18 * v * v);
    return new Vector3(x, y - anatomy.headBoneY, z);
  };
  const vertices = point(0, 0).toArray();
  const indices: number[] = [];
  const sides = 32;
  const lens = new BufferGeometry();
  const layers = 5;
  for (let row = 1; row <= layers; row++) {
    const start = indices.length;
    for (let i = 0; i < sides; i++) {
      const angle = i * TAU / sides;
      const u = Math.cos(angle), v = Math.sin(angle) * (0.75 + 0.25 * Math.abs(Math.sin(angle)));
      const radius = Math.hypot(width * u, r * v * (v >= 0 ? 0.39 : 0.30));
      const pupil = Math.min(0.7, r * 0.14 / radius);
      const iris = Math.min(0.98, r * 0.36 / radius);
      const scale = [pupil, (pupil + iris) / 2, iris, (iris + 1) / 2, 1][row - 1];
      vertices.push(...point(u * scale, v * scale).toArray());
      const a = 1 + (row - 1) * sides + i;
      const b = 1 + (row - 1) * sides + (i + 1) % sides;
      if (row === 1) indices.push(0, a, b);
      else indices.push(a - sides, a, b, a - sides, b, b - sides);
    }
    lens.addGroup(start, indices.length - start, row === 1 ? 0 : row <= 3 ? 1 : 2);
  }
  lens.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  lens.setIndex(indices);
  lens.computeVertexNormals();
  const eye = new Mesh(lens, [materials.pupil, materials.iris, materials.sclera]);
  eye.name = 'eyeball.' + side;
  group.add(eye);
  return group;
}

function browGeometry(anatomy: Anatomy, side: 'L' | 'R', materials: HumanMaterials): Mesh {
  const { head } = anatomy;
  const sign = side === 'L' ? 1 : -1;
  const points = Array.from({ length: 9 }, (_, i) => {
    const u = i / 4 - 1;
    const x = sign * (head.eyeX + head.eyeRadius * 1.2 * u);
    const t = head.planes.eyeLevel - 0.068 - 0.013 * (1 - u * u) - 0.012 * u;
    return new Vector3(x, head.crownY - t * head.height - anatomy.headBoneY, head.faceZAt(t, x) + head.height * 0.002);
  });
  const mesh = new Mesh(curvedTube(points, head.height * 0.009, 18, 6, 0.25), materials.brow);
  mesh.name = 'brow.' + side;
  return mesh;
}

function earGeometry(anatomy: Anatomy, side: 'L' | 'R', materials: HumanMaterials): Mesh {
  const { head } = anatomy;
  const sign = side === 'L' ? 1 : -1;
  const positions: number[] = [], indices: number[] = [], colors: number[] = [];
  const sides = 36, rows = 12;
  // Concha, antihelix and helix are different depths of one cartilage surface.
  // The outer edge terminates inside the measured skull at each elevation.
  const vertex = (r: number, angle: number) => {
    const up = r * Math.sin(angle), forward = r * Math.cos(angle);
    const y = head.earY + head.earHeight * 0.48 * up;
    const z = head.earZ + head.earWidth * (0.48 * forward * (1 + 0.18 * up) + 0.13 * up);
    const section = head.sectionAt((head.crownY - y) / head.height);
    const dz = z - section.centerZ;
    const relative = Math.min(1, Math.abs(dz) / (dz > 0 ? section.frontDepth : section.backDepth));
    const skull = section.halfWidth * (1 - relative ** section.exponent) ** (1 / section.exponent);
    const helix = gaussian(r - 0.74, 0.13) * (0.75 + up * 0.15);
    const innerFold = gaussian(forward + 0.21 + up * 0.24, 0.17) * gaussian(up - 0.07, 0.46);
    const concha = gaussian(forward - 0.17, 0.29) * gaussian(up + 0.07, 0.32);
    const lobe = gaussian(up + 0.68, 0.22) * gaussian(forward, 0.43);
    const depth = head.earWidth * (-0.032 + 0.19 * (1 - r * r) + 0.24 * helix + 0.11 * innerFold - 0.11 * concha + 0.12 * lobe);
    positions.push(sign * (skull + depth), y - anatomy.headBoneY, z);
    const shade = 0.99 - 0.10 * concha;
    colors.push(shade, shade, shade);
  };
  vertex(0, 0);
  for (let j = 1; j <= rows; j++) for (let i = 0; i < sides; i++) {
    vertex(j / rows, i * TAU / sides);
    const a = 1 + (j - 1) * sides + i, b = 1 + (j - 1) * sides + (i + 1) % sides;
    const face = (a: number, b: number, c: number) => sign > 0 ? indices.push(a, c, b) : indices.push(a, b, c);
    if (j === 1) face(0, a, b);
    else { face(a - sides, a, b); face(a - sides, b, b - sides); }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices); geometry.computeVertexNormals();
  const ear = new Mesh(geometry, materials.skin);
  ear.name = 'ear.' + side;
  return ear;
}

/** Moustache or beard geometry, seated on the skull surface. */
function facialHairGeometry(anatomy: Anatomy, materials: HumanMaterials): Group {
  const group = new Group();
  group.name = 'facial-hair';
  const head = anatomy.head;
  const h = anatomy.height;
  const style = anatomy.params['style.facialHair'];
  if (style === 'none' || style === 'stubble') return group;

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const cols = 28;
  const rows = 7;
  const innerAngle = -1.15;
  const outerAngle = 1.15;
  const bottomT = 0.995;
  const topFor = (angle: number): number => {
    const frontness = Math.max(0, Math.cos(angle));
    return 0.73 + frontness * 0.07;
  };
  const grid: number[][] = [];
  for (let y = 0; y < rows; y += 1) {
    const row: number[] = [];
    for (let x = 0; x <= cols; x += 1) {
      const angle = innerAngle + (outerAngle - innerAngle) * (x / cols);
      const top = topFor(angle);
      const t = top + (bottomT - top) * (y / (rows - 1));
      const point = sampleHeadSurface(head, t, angle, h * 0.0035);
      row.push(positions.length / 3);
      positions.push(point.x, point.y - anatomy.headBoneY, point.z);
      uvs.push(x / cols, y / (rows - 1));
    }
    grid.push(row);
  }
  for (let y = 0; y < rows - 1; y += 1) {
    for (let x = 0; x < cols; x += 1) {
      const a = grid[y][x];
      const b = grid[y][x + 1];
      const c = grid[y + 1][x + 1];
      const d = grid[y + 1][x];
      indices.push(a, b, c, a, c, d);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  withVertexColor(geometry, [0.92, 0.9, 0.9]);
  const beard = new Mesh(geometry, materials.facialHair);
  beard.material.side = DoubleSide;
  beard.name = 'beard';
  group.add(beard);

  // Moustache: two tapered tubes above the upper lip.
  for (const s of [-1, 1]) {
    const points = [
      new Vector3(0, head.mouthY + h * 0.012 - anatomy.headBoneY, head.mouthZ + h * 0.004),
      new Vector3(s * head.mouthHalfWidth * 0.45, head.mouthY + h * 0.014 - anatomy.headBoneY, head.mouthZ + h * 0.0035),
      new Vector3(s * head.mouthHalfWidth * 0.9, head.mouthY + h * 0.008 - anatomy.headBoneY, head.mouthZ + h * 0.001),
    ];
    const moustache = new Mesh(curvedTube(points, h * 0.0032, 14, 5, 0.35), materials.facialHair);
    moustache.name = `moustache.${s}`;
    group.add(moustache);
  }
  return group;
}

export function buildFace(anatomy: Anatomy, materials: HumanMaterials, blockout: boolean): FaceBuild {
  const group = new Group();
  group.name = 'face';
  const eyes: Mesh[] = [];

  for (const side of ['L', 'R'] as const) {
    const eye = eyeGeometry(anatomy, side, materials);
    group.add(eye);
    eye.traverse((child) => { if (child instanceof Mesh) eyes.push(child); });
    if (!blockout) group.add(browGeometry(anatomy, side, materials));
    if (!anatomy.measured) group.add(earGeometry(anatomy, side, materials));
  }
  if (!blockout) group.add(facialHairGeometry(anatomy, materials));
  return { group, eyes };
}
