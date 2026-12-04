import { Vector3, type BufferGeometry } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId, Side } from '../rig/bones';
import { MeshBuilder, gaussian, smoothstep, type WeightEntry } from './geometry';
import { fairSocket } from './loft-fairing';
import { torsoWeightsWithShoulders } from '../rig/weights';
import { contourRadiusRatio, interpolate, patchDepth, sectionAt } from '../recipes/measured';

export type BodyPartId = 'body.torso' | 'body.neck' | 'body.head' | `body.${'arm' | 'leg' | 'hand' | 'foot'}.${Side}`;

export interface BodySeam {
  sourcePart: BodyPartId;
  targetPart: BodyPartId;
  sourceIndices: number[];
  targetIndices: number[];
}

/** The rim of a rectangular opening in the torso's ring grid, outward wound. */
export function shoulderHole(anatomy: Anatomy, side: Side, sides: number) {
  const middle = sides * (side === 'L' ? 0.25 : 0.75);
  const halfSpan = Math.round(sides * (anatomy.measured ? 0.084 : 0.115));
  const left = Math.round(middle) - halfSpan;
  const right = Math.round(middle) + halfSpan;
  const { bottom, top } = anatomy.shoulderOpening;
  const rim: number[] = [];
  for (let i = left; i < right; i++) rim.push(bottom * sides + i);
  for (let r = bottom; r < top; r++) rim.push(r * sides + right);
  for (let i = right; i > left; i--) rim.push(top * sides + i);
  for (let r = top; r > bottom; r--) rim.push(r * sides + left);
  // Use the corresponding front corner on both sides so each sample has the
  // same anatomical meaning. The mirrored strip is wound on assembly.
  const ordered = side === 'L' ? rim : rim.map(index => {
    const row = Math.floor(index / sides), column = index % sides;
    return row * sides + left + right - column;
  });
  return { rim: ordered, contains: (r: number, i: number) => r >= bottom && r < top && i >= left && i < right };
}

export function hipOpenings(torso: MeshBuilder, anatomy: Anatomy, sides: number): Record<Side, number[]> {
  const front = torso.positionAt(0);
  const back = torso.positionAt(sides / 2);
  // A common perineal arch gives each leg a separate outlet in the same pelvis.
  const arch = [0];
  const divisions = sides / 4;
  for (let i = 1; i < divisions; i++) {
    const t = i / divisions;
    const p = front.clone().lerp(back, t);
    p.y += (anatomy.crotchY - p.y) * Math.sin(Math.PI * t);
    if (anatomy.measured) {
      const { recipe, unit } = anatomy.measured, curve = recipe.pelvisArchMm;
      const k = t * (curve.length - 1), i = Math.min(curve.length - 2, Math.floor(k));
      p.y = anatomy.hipY + (interpolate(curve[i], curve[i + 1], k - i) - recipe.landmarksMm.hip[1]) * unit;
    }
    arch.push(torso.vertex(0, p.y, p.z, 0.5, t, [0.98, 0.98, 0.98], [{ bone: 'hips', weight: 1 }]));
  }
  arch.push(sides / 2);
  const left = Array.from({ length: sides / 2 - 1 }, (_, i) => sides / 2 - i - 1);
  const right = Array.from({ length: sides / 2 - 1 }, (_, i) => sides - i - 1);
  return { L: [...arch, ...left], R: [...arch].reverse().concat(right) };
}

/** Normalized distance around a closed contour, starting at the anterior midline. */
export function loopLengths(points: Vector3[]): number[] {
  const lengths = [0];
  for (let i = 0; i < points.length; i++) lengths.push(lengths[i] + points[i].distanceTo(points[(i + 1) % points.length]));
  return lengths.map(length => length / lengths[points.length]);
}

/** Join ordered loops at their native resolutions, using every rim edge. */
function bridge(surface: MeshBuilder, a: number[], b: number[]): void {
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const ai = a[i % a.length], bj = b[j % b.length];
    const an = a[(i + 1) % a.length], bn = b[(j + 1) % b.length];
    const nextA = (i + 1) * b.length, nextB = (j + 1) * a.length;
    if (nextA === nextB) { surface.quad(ai, an, bn, bj); i++; j++; }
    else if (nextA < nextB) { surface.triangle(ai, an, bj); i++; }
    else { surface.triangle(ai, bn, bj); j++; }
  }
}

export function joinLimb(
  torso: MeshBuilder, opening: number[], limb: MeshBuilder, sides: number,
  region: 'arm' | 'leg', side: Side, anatomy: Anatomy,
): BodySeam {
  const sign = side === 'L' ? 1 : -1;
  const arm = region === 'arm';
  // First vertex is the lower/front armhole corner or an end of the crotch arch.
  const mirror = arm && side === 'R';
  const phase = Math.round(sides * (arm || side === 'L' ? -0.11 : 0.39));
  const limbIndices = Array.from({ length: sides }, (_, i) => ((mirror ? i - phase : phase - i) + 2 * sides) % sides);
  const edge = limbIndices.map(index => torso.copyVertex(limb, index));
  const moving: BoneId = arm ? `upperarm.${side}` : `thigh.${side}`;
  const base: BoneId = arm ? `clavicle.${side}` : 'hips';
  const direction = arm ? anatomy.arms[side].upperDirection : anatomy.legs[side].thighDirection;
  const transitionStart = torso.vertexCount;
  const firstIndex = torso.indices.length;
  let previous = opening;
  // Cubic longitudinal sections leave the torso tangentially and join the
  // limb along its axis. The same interpolation distributes the skin load.
  const sections = arm ? 9 : 5;
  for (let section = 1; section < sections; section++) {
    const t = section / sections;
    const row: number[] = [];
    for (let i = 0; i < sides; i++) {
      const u = i * opening.length / sides;
      const a = torso.positionAt(opening[Math.floor(u)]);
      a.lerp(torso.positionAt(opening[(Math.floor(u) + 1) % opening.length]), u % 1);
      const b = torso.positionAt(edge[i]);
      const outer = Math.max(0, sign * Math.sin(limbIndices[i] * 2 * Math.PI / sides));
      const c1 = a.clone().lerp(b, arm ? 0.44 : 0.18);
      c1.y = arm ? a.y + (b.y - a.y) * 0.22 : a.y + (b.y - a.y) * 0.34;
      const c2 = b.clone().addScaledVector(direction, -anatomy.height * (arm ? 0.024 : 0.018));
      if (arm) {
        const reach = a.distanceTo(b);
        const terminal = b.clone().sub(limb.positionAt(sides + limbIndices[i])).normalize();
        c2.copy(b).addScaledVector(terminal, reach * 0.33);
        c1.x += sign * reach * 0.16 * outer;
        c1.y += anatomy.height * (0.008 + 0.016 * anatomy.build.muscle) * outer;
        c2.y += anatomy.height * (0.011 + 0.010 * anatomy.build.muscle) * outer;
      }
      if (!arm) c2.y = b.y + (a.y - b.y) * 0.32;
      c2.x += sign * anatomy.height * (arm ? 0.005 : 0.002) * outer;
      const inv = 1 - t;
      const p = a.multiplyScalar(inv ** 3).addScaledVector(c1, 3 * inv * inv * t)
        .addScaledVector(c2, 3 * inv * t * t).addScaledVector(b, t ** 3);
      if (arm && anatomy.build.heroic > 0) {
        const anterior = Math.max(0, Math.cos(limbIndices[i] * 2 * Math.PI / sides));
        const cap = Math.sin(Math.PI * t) * anatomy.height * anatomy.build.heroic ** 2;
        p.z += cap * anterior * (0.011 * gaussian(t - 0.68, 0.17) - 0.006 * gaussian(t - 0.24, 0.127));
      }
      if (arm && anatomy.measured && outer > 0) {
        const basis = anatomy.measured, pivot = anatomy.arms[side].shoulder, marker = basis.recipe.landmarksMm.shoulder;
        const top = patchDepth(basis.recipe.shoulderPatch, marker[0] + sign * (p.x - pivot.x) / basis.unit,
          marker[2] + (p.z - pivot.z) / basis.unit);
        if (top !== undefined) {
          const lift = pivot.y + (top - marker[1]) * basis.unit - p.y;
          p.y += (Math.tanh(lift / (anatomy.height * 0.023)) * anatomy.height * 0.023
            + anatomy.height * 0.009 * anatomy.build.muscle) * outer * Math.sin(Math.PI * t);
        }
      }
      if (!arm && anatomy.measured) {
        const { recipe, unit } = anatomy.measured;
        const y = recipe.landmarksMm.hip[1] + (p.y - anatomy.hipY) / unit;
        if (y >= recipe.trunk[0].y) {
          const section = sectionAt(recipe.trunk, y);
          const center = (section.front[0] + section.back[0]) * unit / 2;
          const xScale = unit * anatomy.params['body.hipWidth'] * (1 + (anatomy.params['body.fat'] - 0.3) * 0.10);
          const zScale = unit * (1 + (anatomy.params['body.fat'] - 0.3) * 0.13);
          const fit = contourRadiusRatio(section, Math.abs(p.x) / xScale, center / unit + (p.z - center) / zScale);
          if (fit !== undefined) {
            // Deep midline vertices describe the perineal arch. The outer
            // thigh and glute instead follow the continuous pelvis contour.
            const distance = Math.abs(fit - 1) * Math.hypot(p.x, p.z - center) / unit;
            const w = smoothstep(0, 12, y - recipe.trunk[0].y) * (1 - smoothstep(12, 34, distance));
            const scale = interpolate(1, fit, w);
            p.x *= scale;
            p.z = center + (p.z - center) * scale;
          }
        }
      }
      const influence = t * t * (3 - 2 * t);
      const weights: WeightEntry[] = arm
        ? [...torsoWeightsWithShoulders(p.x, p.y, anatomy, side).map(w => ({ ...w, weight: w.weight * (1 - t) * (1 - influence) })),
          { bone: base, weight: t * (1 - influence) }, { bone: moving, weight: influence }]
        : [{ bone: base, weight: 1 - influence }, { bone: moving, weight: influence }];
      row.push(torso.vertex(p.x, p.y, p.z, i / sides, t, [0.985, 0.985, 0.985], weights));
    }
    bridge(torso, previous, row);
    previous = row;
  }
  bridge(torso, previous, edge);
  if (mirror) {
    for (let i = firstIndex; i < torso.indices.length; i += 3) {
      const b = torso.indices[i + 1]; torso.indices[i + 1] = torso.indices[i + 2]; torso.indices[i + 2] = b;
    }
  }
  if (arm) fairSocket(torso, opening, transitionStart, edge, limb, limbIndices, direction, Math.max(anatomy.build.heroic, anatomy.build.curves));
  return { sourcePart: 'body.torso', targetPart: `body.${region}.${side}`, sourceIndices: edge, targetIndices: limbIndices };
}

/** The two meshes stay independently selectable and share a shading normal. */
export function smoothSeam(source: BufferGeometry, target: BufferGeometry, seam: BodySeam): void {
  const a = source.getAttribute('normal'), b = target.getAttribute('normal');
  const left = new Vector3(), right = new Vector3();
  seam.sourceIndices.forEach((ti, i) => {
    const li = seam.targetIndices[i];
    left.fromBufferAttribute(a, ti).add(right.fromBufferAttribute(b, li)).normalize();
    a.setXYZ(ti, left.x, left.y, left.z);
    b.setXYZ(li, left.x, left.y, left.z);
  });
}

export function ringIndices(start: number, count: number, offset = 0, step = 1): number[] {
  return Array.from({ length: count }, (_, i) => start + (offset + step * i + count) % count);
}

/** Pair two open component ends. Positions and all four weights are copied
 * from the target, and both parts retain stable inspection/picking identities. */
export function connectRims(
  sourcePart: BodyPartId, source: MeshBuilder, opening: number[],
  targetPart: BodyPartId, target: MeshBuilder, targetIndices: number[],
): BodySeam {
  const sourceIndices = targetIndices.map(i => source.copyVertex(target, i));
  bridge(source, opening, sourceIndices);
  return { sourcePart, targetPart, sourceIndices, targetIndices };
}
