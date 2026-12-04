import { Vector3 } from 'three';
import type { Anatomy } from '../anatomy';
import { auricleOffset, earCoordinates, earLandmarks, innerEarRelief } from '../recipes/auricle';
import type { BoneId } from '../rig/bones';
import { catmullRom, mix, type MeshBuilder } from './geometry';

/** Sample the folded ear directly on the finished scalp. Only its immediate
 * footprint needs extra triangles. The original rim and rig remain shared. */
export function shapeEars(skull: MeshBuilder, anatomy: Anatomy, sides: number, boneIndex: ReadonlyMap<BoneId, number>) {
  const count = (skull.vertexCount - 1) / sides - 1, plan = anatomy.head.auricle;
  if (!plan) return;
  const firstRow = Math.floor(count * (anatomy.measured ? 0.08 : 0.25)), lastRow = Math.ceil(count * (anatomy.measured ? 0.51 : 0.62));
  const firstCol = Math.floor(sides * (anatomy.measured ? 0.203 : 0.192)), lastCol = Math.ceil(sides * (anatomy.measured ? 0.348 : 0.284));
  const within = (i: number) => (i >= firstCol && i < lastCol) || (i >= sides - lastCol && i < sides - firstCol);
  const original = skull.positions.slice(), indices: number[] = [];
  for (let r = 0; r < count; r++) for (let i = 0; i < sides; i++) {
    if (r >= firstRow && r < lastRow && within(i)) continue;
    const face = (r * sides + i) * 6;
    for (let k = 0; k < 6; k++) indices.push(skull.indices[face + k]);
  }
  indices.push(...skull.indices.slice(count * sides * 6));
  skull.indices.length = 0;
  for (const index of indices) skull.indices.push(index);

  const names: BoneId[] = [];
  for (const [bone, i] of boneIndex) names[i] = bone;
  const centers = Array.from({ length: count + 1 }, (_, r) => plan.rowCenterFactor ? anatomy.head.sectionAt(1 - r / count).centerZ : 0);
  const accent = 0.18 * Math.max(0, auricleOffset(plan.rows, ...earLandmarks.helix)[0] - auricleOffset(plan.rows, ...earLandmarks.concha)[0]);
  const samples: Record<string, number> = {}, closest = new Map<string, number>();
  const sculpt = (p: Vector3, center: number, index: number) => {
    const [u, v] = earCoordinates(plan, p.y, p.z, center);
    if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return;
    const sign = Math.sign(p.x), d = auricleOffset(plan.rows, u, v);
    p.x += sign * (d[0] + accent * innerEarRelief(u, v)) * plan.scale[0]; p.y += d[1] * plan.scale[1]; p.z += d[2] * plan.scale[2];
    for (const [label, target] of Object.entries(earLandmarks)) {
      const distance = ((u - target[0]) * plan.width) ** 2 + ((v - target[1]) * plan.height) ** 2;
      const key = 'ear.' + (sign > 0 ? 'L.' : 'R.') + label;
      if (distance < (closest.get(key) ?? Infinity)) { closest.set(key, distance); samples[key] = index; }
    }
  };
  const p = new Vector3();
  for (let r = 0; r <= count; r++) for (let i = 0; i < sides; i++) {
    const index = r * sides + i;
    p.fromArray(original, index * 3); sculpt(p, centers[r], index); p.toArray(skull.positions, index * 3);
  }

  const subdivisions = anatomy.measured ? 2 : 3;
  for (const left of [firstCol, sides - lastCol]) {
    const nx = (lastCol - firstCol) * subdivisions, ny = (lastRow - firstRow) * subdivisions;
    const grid = new Int32Array((nx + 1) * (ny + 1)).fill(-1);
    const at = (x: number, y: number) => {
      if (x === 0 || x === nx) y = Math.round(y / subdivisions) * subdivisions;
      if (y === 0 || y === ny) x = Math.round(x / subdivisions) * subdivisions;
      const key = y * (nx + 1) + x;
      if (grid[key] >= 0) return grid[key];
      const col = left + x / subdivisions, row = firstRow + y / subdivisions;
      const i = Math.floor(col), r = Math.floor(row), a = r * sides + i;
      const u = col - i, v = row - r;
      if (!u && !v) return grid[key] = a;
      const coordinate = (k: number) => {
        const line = (j: number) => {
          const n = ((r + j) * sides + i) * 3 + k;
          return catmullRom(original[n - 3], original[n], original[n + 3], original[n + 6], u);
        };
        return catmullRom(line(-1), line(0), line(1), line(2), v);
      };
      p.set(coordinate(0), coordinate(1), coordinate(2));
      sculpt(p, mix(centers[r], centers[r + 1], v), skull.vertexCount);
      const weights = [[a, (1 - u) * (1 - v)], [a + 1, u * (1 - v)], [a + sides, (1 - u) * v], [a + sides + 1, u * v]]
        .flatMap(([id, w]) => [0, 1, 2, 3].map(k => ({ bone: names[skull.skinIndices[id * 4 + k]], weight: w * skull.skinWeights[id * 4 + k] })));
      const tint = (k: number) => mix(mix(skull.colors[a * 3 + k], skull.colors[(a + 1) * 3 + k], u),
        mix(skull.colors[(a + sides) * 3 + k], skull.colors[(a + sides + 1) * 3 + k], u), v);
      return grid[key] = skull.vertex(p.x, p.y, p.z, col / sides, row / count, [tint(0), tint(1), tint(2)], weights);
    };
    for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
      const a = at(x, y), b = at(x + 1, y), c = at(x + 1, y + 1), d = at(x, y + 1);
      if (a !== b && b !== c && a !== c) skull.triangle(a, b, c);
      if (a !== c && c !== d && a !== d) skull.triangle(a, c, d);
    }
  }
  skull.surfaceSamples = samples;
}
