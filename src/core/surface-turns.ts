import { Triangle, Vector3 } from 'three';
import type { HumanModel } from './human';

/** Dihedral angles of the posed skin. Select in bind space and identify
 * duplicate part rims as one edge, including the edges across the join. */
export function surfaceTurns(human: HumanModel, parts: readonly string[],
  contains: (x: number, y: number, z: number, part: string, index: number) => boolean) {
  human.root.updateWorldMatrix(true, false); human.root.updateMatrixWorld(true);
  const inverse = human.root.matrixWorld.clone().invert();
  const offsets = new Map<string, number>();
  let count = 0;
  for (const part of parts) {
    offsets.set(part, count);
    count += human.meshes[part].geometry.getAttribute('position').count;
  }
  const weld = new Map<number, number>();
  for (const seam of human.seams) {
    const from = offsets.get(seam.sourcePart), to = offsets.get(seam.targetPart);
    if (from === undefined || to === undefined) continue;
    seam.sourceIndices.forEach((i, j) => weld.set(from + i, to + seam.targetIndices[j]));
  }
  const edges = new Map<number, Vector3>(), turns: number[] = [];
  for (const part of parts) {
    const mesh = human.meshes[part], pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.index!;
    const offset = offsets.get(part)!, local = inverse.clone().multiply(mesh.matrixWorld);
    const points = new Map<number, Vector3>(), relevant = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) relevant[i] = +contains(pos.getX(i), pos.getY(i), pos.getZ(i), part, i);
    const point = (i: number) => {
      if (!points.has(i)) points.set(i, mesh.getVertexPosition(i, new Vector3()).applyMatrix4(local));
      return points.get(i)!;
    };
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      if (!ids.some(j => relevant[j])) continue;
      const normal = Triangle.getNormal(point(ids[0]), point(ids[1]), point(ids[2]), new Vector3());
      for (let j = 0; j < 3; j++) {
        const a = ids[j], b = ids[(j + 1) % 3];
        if (!relevant[a] || !relevant[b]) continue;
        const x = weld.get(offset + a) ?? offset + a, y = weld.get(offset + b) ?? offset + b;
        const key = Math.min(x, y) * count + Math.max(x, y), other = edges.get(key);
        if (other) turns.push(other.angleTo(normal) * 180 / Math.PI);
        else edges.set(key, normal);
      }
    }
  }
  turns.sort((a, b) => a - b);
  return { edges: turns.length, foldedEdges: turns.filter(a => a > 90).length,
    p95TurnDeg: turns[Math.floor(turns.length * 0.95)] ?? 0, maxTurnDeg: turns.at(-1) ?? 0 };
}
