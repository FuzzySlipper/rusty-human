import { Vector3 } from 'three';
import type { HumanModel } from './human';
import type { Side } from './rig/bones';

interface Point { x: number; y: number }

/** Measure enclosed daylight in an orthographic skin projection. A fingertip
 * touching the palm can still leave a conspicuous hole beside the index. */
function pockets(projected: Point[], indices: ArrayLike<number>, step: number) {
  const xs = projected.map(p => p.x), ys = projected.map(p => p.y);
  const x0 = Math.min(...xs) - 2 * step, y0 = Math.min(...ys) - 2 * step;
  const w = Math.ceil((Math.max(...xs) - x0) / step) + 3, h = Math.ceil((Math.max(...ys) - y0) / step) + 3;
  const grid = new Uint8Array(w * h);
  const pts = projected.map(p => ({ x: (p.x - x0) / step, y: (p.y - y0) / step }));
  for (let f = 0; f < indices.length; f += 3) {
    const a = pts[indices[f]], b = pts[indices[f + 1]], c = pts[indices[f + 2]];
    const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y, det = bx * cy - by * cx;
    if (Math.abs(det) < 1e-12) continue;
    const x1 = Math.floor(Math.max(a.x, b.x, c.x)), y1 = Math.floor(Math.max(a.y, b.y, c.y));
    for (let y = Math.ceil(Math.min(a.y, b.y, c.y)); y <= y1; y++) {
      for (let x = Math.ceil(Math.min(a.x, b.x, c.x)); x <= x1; x++) {
        const u = ((x - a.x) * cy - (y - a.y) * cx) / det, v = (bx * (y - a.y) - by * (x - a.x)) / det;
        if (u >= 0 && v >= 0 && u + v <= 1) grid[y * w + x] = 1;
      }
    }
  }
  function fill(start: number) {
    const queue = [start]; grid[start] = 2;
    for (let i = 0; i < queue.length; i++) {
      const at = queue[i], x = at % w;
      const visit = (n: number) => { if (grid[n] === 0) { grid[n] = 2; queue.push(n); } };
      if (x > 0) visit(at - 1);
      if (x < w - 1) visit(at + 1);
      if (at >= w) visit(at - w);
      if (at < w * (h - 1)) visit(at + w);
    }
    return queue.length;
  }
  fill(0);
  let largest = 0, total = 0;
  for (let i = 0; i < grid.length; i++) if (grid[i] === 0) {
    const size = fill(i); largest = Math.max(largest, size); total += size;
  }
  return { largestPocketMm2: largest * step * step, totalPocketMm2: total * step * step, samplePitchMm: step };
}

export function inspectFistSilhouette(human: HumanModel, side: Side) {
  human.root.updateWorldMatrix(true, false); human.root.updateMatrixWorld(true);
  const hand = human.anatomy.hands[side], mesh = human.meshes[`body.hand.${side}`], g = mesh.geometry;
  const local = human.skeleton.bones.get(`hand.${side}`)!.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  const radial: Point[] = [], distal: Point[] = [], p = new Vector3();
  for (let i = 0; i < g.getAttribute('position').count; i++) {
    mesh.getVertexPosition(i, p).applyMatrix4(local).multiplyScalar(1000);
    radial.push({ x: p.dot(hand.direction), y: p.dot(hand.palmNormal) });
    distal.push({ x: p.dot(hand.widthAxis), y: p.dot(hand.palmNormal) });
  }
  const pitch = hand.palmLength * 1000 / 120;
  return { side, radial: pockets(radial, g.index!.array, pitch), distal: pockets(distal, g.index!.array, pitch) };
}
