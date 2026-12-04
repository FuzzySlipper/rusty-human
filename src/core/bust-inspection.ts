import { Vector2, type BufferGeometry } from 'three';
import type { Anatomy } from './anatomy';
import { depthAtX, type Edge } from './mesh/sections';

/** Sagittal cuts through the bind skin. Projection is the greatest distance
 * forward of the chord between the lower ribs and upper chest on that side. */
export function inspectBust(geometry: BufferGeometry, anatomy: Anatomy) {
  const span = anatomy.shoulderY - anatomy.hipY;
  const bottom = anatomy.hipY + 0.40 * span, top = anatomy.shoulderY;
  const ribs = anatomy.torsoCage.reduce((a, b) => Math.abs(a.y - anatomy.chestY) < Math.abs(b.y - anatomy.chestY) ? a : b);
  const offset = ribs.halfWidth * 0.49;
  const cuts = [offset, -offset, 0].map(x => ({ x, edges: [] as Edge[] }));
  const pos = geometry.getAttribute('position'), indices = geometry.index!;
  let anteriorTriangles = 0;
  for (let i = 0; i < indices.count; i += 3) {
    const ids = [indices.getX(i), indices.getX(i + 1), indices.getX(i + 2)];
    const ys = ids.map(v => pos.getY(v)), xs = ids.map(v => pos.getX(v));
    if (Math.min(...ys) > top || Math.max(...ys) < bottom) continue;
    const z = ids.map(v => pos.getZ(v));
    if (z.every(v => v > ribs.centerZ) && Math.abs((xs[0] + xs[1] + xs[2]) / 3) < ribs.halfWidth * 0.86) anteriorTriangles++;
    const left = Math.min(...xs), right = Math.max(...xs);
    for (const cut of cuts) {
      if (cut.x < left || cut.x >= right) continue;
      const hits: Vector2[] = [];
      for (let j = 0; j < 3; j++) {
        const k = (j + 1) % 3;
        if ((xs[j] <= cut.x) === (xs[k] <= cut.x)) continue;
        const t = (cut.x - xs[j]) / (xs[k] - xs[j]);
        hits.push(new Vector2(ys[j] + t * (ys[k] - ys[j]), z[j] + t * (z[k] - z[j])));
      }
      if (hits.length === 2) cut.edges.push([hits[0], hits[1]]);
    }
  }
  const sides = cuts.slice(0, 2).map(({ edges }, i) => {
    const low = depthAtX(edges, bottom)?.[0], high = depthAtX(edges, top)?.[0];
    let peak: { projectionMm: number; sternumSetbackMm: number } | null = null;
    if (low !== undefined && high !== undefined) for (let step = 1; step < 48; step++) {
      const t = step / 48, y = bottom + t * (top - bottom);
      const front = depthAtX(edges, y)?.[0], sternum = depthAtX(cuts[2].edges, y)?.[0];
      if (front === undefined || sternum === undefined) continue;
      const projectionMm = 1000 * (front - (low + t * (high - low)));
      if (!peak || projectionMm > peak.projectionMm) peak = { projectionMm, sternumSetbackMm: 1000 * (front - sternum) };
    }
    return { side: i === 0 ? 'L' as const : 'R' as const, peak };
  });
  return { sides, anteriorTriangles };
}
