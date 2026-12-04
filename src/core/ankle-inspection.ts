import { Triangle, Vector3 } from 'three';
import type { HumanModel } from './human';
import type { Side } from './rig/bones';

/** Measure changes of face normal across actual, deformed skin edges. The
 * duplicate rim vertices on the two selectable meshes are one physical edge.
 * Select the malleolus/instep region in bind space so it follows a bent leg. */
export function inspectAnkle(human: HumanModel, side: Side) {
  const footName = `body.foot.${side}`, legName = `body.leg.${side}`;
  const foot = human.anatomy.feet[side], ankle = foot.ankle, length = foot.toeTip.z - foot.heel.z;
  const seam = human.seams.find(s => s.sourcePart === footName && s.targetPart === legName)!;
  const legCount = human.meshes[legName].geometry.getAttribute('position').count;
  const weld = new Map(seam.sourceIndices.map((i, j) => [i, seam.targetIndices[j]]));
  const edges = new Map<string, Vector3>();
  const turns: number[] = [];
  human.root.updateWorldMatrix(true, false); human.root.updateMatrixWorld(true);
  const toModel = human.root.matrixWorld.clone().invert();
  for (const name of [legName, footName]) {
    const mesh = human.meshes[name], pos = mesh.geometry.getAttribute('position'), index = mesh.geometry.index!;
    const local = toModel.clone().multiply(mesh.matrixWorld);
    const points = new Map<number, Vector3>(), relevant = new Uint8Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i), z = pos.getZ(i) - ankle.z;
      if (y >= ankle.y * 0.67 && y <= ankle.y * 1.63 && z >= -length * 0.32 && z <= length * 0.48) relevant[i] = 1;
    }
    const point = (i: number) => {
      if (!points.has(i)) points.set(i, mesh.getVertexPosition(i, new Vector3()).applyMatrix4(local));
      return points.get(i)!;
    };
    const id = (i: number) => name === legName ? i : weld.get(i) ?? legCount + i;
    for (let i = 0; i < index.count; i += 3) {
      const ids = [index.getX(i), index.getX(i + 1), index.getX(i + 2)];
      if (!ids.some(j => relevant[j])) continue;
      const normal = Triangle.getNormal(point(ids[0]), point(ids[1]), point(ids[2]), new Vector3());
      for (let j = 0; j < 3; j++) {
        const a = ids[j], b = ids[(j + 1) % 3];
        if (!relevant[a] || !relevant[b]) continue;
        const x = id(a), y = id(b), key = x < y ? x + '/' + y : y + '/' + x;
        const other = edges.get(key);
        if (other) turns.push(other.angleTo(normal) * 180 / Math.PI);
        else edges.set(key, normal);
      }
    }
  }
  turns.sort((a,b) => a - b);
  return { side, edges: turns.length, foldedEdges: turns.filter(a => a > 90).length,
    p95TurnDeg: turns[Math.floor(turns.length * 0.95)] ?? 0, maxTurnDeg: turns.at(-1) ?? 0 };
}
