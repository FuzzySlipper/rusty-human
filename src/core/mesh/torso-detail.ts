import { Vector3 } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId } from '../rig/bones';
import { mix, smoothstep, type MeshBuilder } from './geometry';

/** Sample the sternum, pectoral/bust contours and abdomen between the coarse
 * circumferential spokes. Reuse the actual socket-fitted edges on each side
 * and the original rims at the ends of the panel. */
export function refineAnteriorTorso(mesh: MeshBuilder, anatomy: Anatomy, sides: number, cageEnd: number,
  boneIndex: ReadonlyMap<BoneId, number>) {
  const startY = anatomy.hipY + (anatomy.shoulderY - anatomy.hipY) * 0.245;
  const first = anatomy.torsoCage.findIndex(r => r.y >= startY), last = anatomy.shoulderOpening.top, steps = 3;
  const columns = Math.round(sides * 0.25) - Math.round(sides * (anatomy.measured ? 0.084 : 0.115));
  const cage = mesh.indices.slice(0, cageEnd), sockets = mesh.indices.slice(cageEnd);
  mesh.indices.length = 0;
  const cache = new Map<number, number>(), residual = new Map<number, Vector3>();
  const bones: BoneId[] = [];
  for (const [id, i] of boneIndex) bones[i] = id;
  const point = (row: number, column: number) => {
    const ring = anatomy.torsoCage[row], p = ring.outline!(column * Math.PI * 2 / sides);
    return new Vector3(p.x, ring.y + (p.y ?? 0), ring.centerZ + p.z);
  };
  const fit = (row: number, col: number, id: number) => {
    if (!residual.has(id)) residual.set(id, mesh.positionAt(id).sub(point(row, col)));
    return residual.get(id)!;
  };
  const vertex = (row: number, col: number, step: number) => {
    const a = row * sides + col, next = (col + 1) % sides, b = row * sides + next;
    if (step === 0) return a;
    if (step === steps) return b;
    if (row === first || row === last) return step < steps / 2 ? a : b;
    const key = a * steps + step, existing = cache.get(key);
    if (existing !== undefined) return existing;
    const t = step / steps, column = col + t;
    const fine = point(row, column).addScaledVector(fit(row, col, a), 1 - t).addScaledVector(fit(row, next, b), t);
    const level = (anatomy.torsoCage[row].y - anatomy.hipY) / (anatomy.shoulderY - anatomy.hipY);
    const detail = Math.max(anatomy.build.heroic, anatomy.build.curves) * smoothstep(0.25, 0.37, level);
    const p = mesh.positionAt(a).lerp(mesh.positionAt(b), t).lerp(fine, detail);
    const color = (k: number) => mix(mesh.colors[a * 3 + k], mesh.colors[b * 3 + k], t);
    const weights = [a, b].flatMap((id, j) => [0,1,2,3].map(k => ({
      bone: bones[mesh.skinIndices[id * 4 + k]], weight: mesh.skinWeights[id * 4 + k] * (j ? t : 1 - t),
    })));
    const id = mesh.vertex(p.x,p.y,p.z,column / sides,mesh.uvs[a * 2 + 1],[color(0),color(1),color(2)],weights);
    cache.set(key, id);
    return id;
  };
  for (let offset = 0; offset < cage.length; offset += 6) {
    const origin = cage[offset], row = Math.floor(origin / sides), col = origin % sides;
    if (row < first || row >= last || (col >= columns && col < sides - columns)) {
      mesh.indices.push(...cage.slice(offset, offset + 6));
      continue;
    }
    for (let k = 0; k < steps; k++) {
      const a = vertex(row,col,k), b = vertex(row,col,k+1), c = vertex(row+1,col,k+1), d = vertex(row+1,col,k);
      if (a !== b) mesh.triangle(a,b,c);
      if (c !== d) mesh.triangle(a,c,d);
    }
  }
  const end = mesh.indices.length;
  for (const i of sockets) mesh.indices.push(i);
  return end;
}
