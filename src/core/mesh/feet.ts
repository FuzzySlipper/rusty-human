import { Vector3 } from 'three';
import type { Anatomy } from '../anatomy';
import { hingeFractions } from '../digits';
import type { BoneId, Side } from '../rig/bones';
import { footWeights } from '../rig/weights';
import { interpolate, radialAt } from '../recipes/measured';
import type { SkinBand } from '../recipes/extremities';
import { smoothstep } from './geometry';
import { bandDepth, growDigit, webFan, type DigitSkin } from './digit-surface';
import { connectSheets, rowLoop, SkinCage, type Cuff, type SkinRow } from './skin-cage';

function closedSection(band: SkinBand): NonNullable<SkinBand['outline']> {
  if (band.outline) return band.outline;
  // Older recipes carry only the measured dorsal and plantar graphs. Close
  // their side edges and evaluate the same radial parameterisation as a
  // newly measured foot, including at the heel's turn under the ankle.
  const cx = (band.min + band.max) / 2, cz = (bandDepth(band, 0.5, true) + bandDepth(band, 0.5, false)) / 2;
  const sheet = (zs: number[]) => zs.map((z, i) => ({ x: interpolate(band.min, band.max, i / (zs.length - 1)) - cx, z: z - cz }));
  const loop = [...sheet(band.dorsal), ...sheet(band.pad).reverse()];
  const radii = Array.from({ length: 64 }, (_, i) => {
    const a = 2 * Math.PI * i / 64, dx = Math.sin(a), dz = Math.cos(a);
    let first = Infinity;
    for (let j = 0; j < loop.length; j++) {
      const p = loop[j], q = loop[(j+1) % loop.length], ex = q.x - p.x, ez = q.z - p.z;
      const det = dx * ez - dz * ex;
      if (Math.abs(det) < 1e-10) continue;
      const distance = (p.x*ez - p.z*ex)/det, t = (p.x*dz - p.z*dx)/det;
      if (distance > 0 && t >= -1e-8 && t <= 1+1e-8) first = Math.min(first, distance);
    }
    return first;
  });
  return { x: cx, z: cz, radii };
}

/** Follow the whole measured perimeter, including the rounded side walls.
 * Earlier recipes store two sheets and can still be evaluated at these lanes. */
function footSection(band: SkinBand, outline: NonNullable<SkinBand['outline']>, j: number, columns: number, dorsal: boolean) {
  const a = Math.PI * (j + 0.5) / columns;
  const across = interpolate(-Math.cos(a), 2 * (j + 0.5) / columns - 1, smoothstep(0.47, 1, band.at));
  const halfDepth = (outline.radii[0] + radialAt(outline.radii, Math.PI)) / 2;
  const halfWidth = (radialAt(outline.radii, Math.PI / 2) + radialAt(outline.radii, -Math.PI / 2)) / 2;
  const angle = Math.atan2(across * halfWidth, (dorsal ? 1 : -1) * Math.sqrt(1 - across * across) * halfDepth);
  const radius = radialAt(outline.radii, angle);
  return [outline.x + radius * Math.sin(angle), outline.z + radius * Math.cos(angle)] as const;
}

function shinTransition(cage: SkinCage, rows: SkinRow[], cuff: Cuff, anatomy: Anatomy, side: Side) {
  const loops = rows.slice(0, 2).map(row => rowLoop(row));
  const cols = rows[0].dorsal.length, count = cols * 2, middle = Math.floor(cols / 2);
  // Limb tube phase zero points anteriorly. Its progression reverses in the
  // mirrored foot. Keep the same alignment for every body and mesh density.
  const lanes = Array.from({ length: count }, (_, i) => (middle + (side === 'L' ? i : -i) + count) % count);
  const rings: number[][] = [[], [], [], []];
  lanes.forEach((lane, i) => {
    const k = i * cuff.ring.length / count, a = cuff.ring[Math.floor(k)], b = cuff.ring[(Math.floor(k) + 1) % cuff.ring.length];
    const sample = (offset: number) => cuff.limb.positionAt(a - offset).lerp(cuff.limb.positionAt(b - offset), k % 1);
    const top = sample(0), bottom = cage.vertices[loops[0][lane]].p, next = cage.vertices[loops[1][lane]].p;
    const span = top.distanceTo(bottom) / 3;
    const c1 = top.clone().addScaledVector(top.clone().sub(sample(cuff.ring.length)).normalize(), span);
    const c2 = bottom.clone().addScaledVector(next.clone().sub(bottom).normalize(), -span);
    rings.forEach((ring, r) => {
      const t = (r + 1) / (rings.length + 1), s = 1 - t;
      const p = top.clone().multiplyScalar(s ** 3).addScaledVector(c1, 3 * s * s * t)
        .addScaledVector(c2, 3 * s * t * t).addScaledVector(bottom, t ** 3);
      ring[lane] = cage.vertex(p, footWeights(p.z, p.y, anatomy, side), i / count, 0);
    });
  });
  const toSheet = (ring: number[]): SkinRow => ({ dorsal: ring.slice(0, cols), pad: ring.slice(cols).reverse() });
  connectSheets(cage, [...rings.map(toSheet), rows[0]]);
  return lanes.map(j => rings[0][j]);
}

export function buildFoot(anatomy: Anatomy, side: Side, index: ReadonlyMap<BoneId, number>, sides: number, cuff: Cuff, withToes = true) {
  const foot = anatomy.feet[side], shape = anatomy.extremities, sign = side === 'L' ? 1 : -1;
  const length = (foot.toeTip.z - foot.heel.z) / shape.footLength;
  const width = foot.width / shape.footWidth, up = new Vector3(0, 1, 0);
  const toes: DigitSkin[] = foot.toes.map((path, i) => ({
    name: 'toe' + (i + 1), path, hinges: hingeFractions(shape.toes[i].path), profile: shape.toes[i].profile, back: up, scale: width,
    rootT: i === 0 ? 0.35 : 0.38 + 0.012 * i,
    weights: (_t, p) => footWeights(p.z, p.y, anatomy, side),
  }));
  const fan = webFan(toes, side), cols = toes.length * 4 + 1;
  const cage = new SkinCage(), rows: SkinRow[] = [];
  for (const band of shape.foot) {
    const outline = closedSection(band);
    const theta = band.tilt * Math.PI / 180, row: SkinRow = { dorsal: [], pad: [] };
    for (let j = 0; j < cols; j++) {
      for (const face of ['dorsal', 'pad'] as const) {
        const [x, lift] = footSection(band, outline, j, cols, face === 'dorsal');
        const rawY = band.height + lift * Math.sin(theta);
        // Proximal sections meet this body's ankle; the foot pads are scaled
        // by foot length and retain the measured arch and heel contact.
        const forward = band.along + lift * Math.cos(theta) - shape.heel;
        const scaleY = interpolate(foot.ankle.y / shape.ankleHeight, length, smoothstep(0.22, 0.83, forward / shape.footLength));
        const y = rawY * scaleY;
        const p = new Vector3(foot.ankle.x + sign * width * x, y + foot.soleY,
          foot.heel.z + length * forward);
        const id = cage.vertex(p, footWeights(p.z, p.y, anatomy, side), j / (cols - 1), band.at * 0.8);
        row[face].push(id);
      }
    }
    rows.push(row);
  }
  const web: SkinRow = { dorsal: [], pad: [] };
  for (const face of ['dorsal', 'pad'] as const) fan[face].forEach((p, j) => {
    web[face].push(cage.vertex(p, footWeights(p.z, p.y, anatomy, side), j / (cols - 1), 0.87));
  });
  rows.push(web);
  const rim = shinTransition(cage, rows, cuff, anatomy, side);
  connectSheets(cage, rows);
  if (withToes) toes.forEach((toe, i) => growDigit(cage, rowLoop(web, i * 4, 5), toe, side, sides >= 24));
  else {
    // A rounded closed forefoot under the shoe.
    const end: SkinRow = { dorsal: [], pad: [] };
    for (let j = 0; j < cols; j++) {
      const lane = Math.min(4, Math.floor(j / 4));
      for (const face of ['dorsal','pad'] as const) {
        const p = cage.vertices[web[face][j]].p.clone();
        p.z = interpolate(p.z, toes[lane].path.tip.z, 0.78);
        p.y = interpolate(p.y, toes[lane].path.tip.y, 0.70);
        end[face].push(cage.vertex(p, footWeights(p.z, p.y, anatomy, side), j / (cols - 1), 1));
      }
    }
    connectSheets(cage, [web, end]);
    for (let i = 0; i < cols - 1; i++) cage.face([end.dorsal[i], end.dorsal[i + 1], end.pad[i + 1], end.pad[i]]);
  }
  const surface = cage.finish(index, rim, side, sides > 16 ? 'subdivide' : 'smooth');
  const positions = surface.builder.positions;
  let lowest = Infinity;
  for (let i = 1; i < positions.length; i += 3) lowest = Math.min(lowest, positions[i]);
  for (let i = 1; i < positions.length; i += 3) {
    positions[i] -= (lowest - foot.soleY) * (1 - smoothstep(0.006, 0.026, positions[i] - lowest));
    if (!withToes) {
      // The concealed forefoot fits inside the shoe's rounded sole wall.
      // The ankle stays full width where it emerges above the shoe.
      const underShoe = 1 - smoothstep(0.44, 0.88, (positions[i] - foot.soleY) / foot.ankle.y);
      positions[i - 1] = interpolate(positions[i - 1], foot.ankle.x, underShoe * 0.16);
    }
  }
  return surface;
}
