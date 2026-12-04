import type { MeshBuilder } from './geometry';

export interface FairingReport {
  /** Welded skin points the pass moved. */
  points: number;
  /** Largest and mean distance a point moved, metres. */
  maxShift: number;
  meanShift: number;
}

const key = (p: number[], i: number) =>
  `${Math.round(p[i * 3] * 1e5)},${Math.round(p[i * 3 + 1] * 1e5)},${Math.round(p[i * 3 + 2] * 1e5)}`;

/**
 * Remove short-wavelength ripple from the joined skin without shrinking it.
 *
 * The torso is assembled from several passes (loft, refined anterior panel,
 * pelvis and bust warps), and their small disagreements show as ripples one
 * row apart and creases along the stitching fans. A Taubin pass (a smoothing
 * step followed by a slightly larger inflating step) removes wavelengths of a
 * few edges and keeps the long ones: ribs, pectorals, glutes and limb tapers.
 * Each step moves a point only along its normal, so the UV layout and the rim
 * correspondences do not slide.
 *
 * Builders are welded on shared bind positions, so a rim duplicated on the
 * torso and an arm moves as one point. Every point shared with a `pinned`
 * builder (head, hands, limbs) stays fixed, as do open borders, and the pass
 * reaches full strength only `fade` edges away from them.
 */
export function fairSkin(builders: MeshBuilder[], pinned: MeshBuilder[], iterations: number,
  fade = 6, lambda = 0.5, mu = -0.53): FairingReport {
  const ids = new Map<string, number>(), first: number[] = [];
  const local = builders.map(b => {
    const map = new Int32Array(b.vertexCount);
    for (let i = 0; i < b.vertexCount; i++) {
      const k = key(b.positions, i);
      let id = ids.get(k);
      if (id === undefined) { id = ids.size; ids.set(k, id); first.push(i); }
      map[i] = id;
    }
    return map;
  });
  const n = ids.size;
  const p = new Float64Array(n * 3);
  builders.forEach((b, k) => local[k].forEach((id, i) => {
    p[id * 3] = b.positions[i * 3]; p[id * 3 + 1] = b.positions[i * 3 + 1]; p[id * 3 + 2] = b.positions[i * 3 + 2];
  }));
  const start = Float64Array.from(p);
  const fixed = new Uint8Array(n);
  for (const b of pinned) for (let i = 0; i < b.vertexCount; i++) {
    const id = ids.get(key(b.positions, i));
    if (id !== undefined) fixed[id] = 1;
  }
  // Edges counted per welded pair: an edge used once is an open border.
  const edgeUse = new Map<number, number>();
  const neighbours: Set<number>[] = Array.from({ length: n }, () => new Set());
  const faces: number[] = [];
  builders.forEach((b, k) => {
    const ix = b.indices, map = local[k];
    for (let t = 0; t < ix.length; t += 3) {
      const tri = [map[ix[t]], map[ix[t + 1]], map[ix[t + 2]]];
      if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) continue;
      faces.push(...tri);
      for (let j = 0; j < 3; j++) {
        const a = tri[j], c = tri[(j + 1) % 3];
        neighbours[a].add(c); neighbours[c].add(a);
        const e = Math.min(a, c) * n + Math.max(a, c);
        edgeUse.set(e, (edgeUse.get(e) ?? 0) + 1);
      }
    }
  });
  for (const [e, count] of edgeUse) if (count === 1) { fixed[Math.floor(e / n)] = 1; fixed[e % n] = 1; }
  const adjacency = neighbours.map(s => Int32Array.from(s));
  // Fade the pass out over the last few rings before a pinned point, so the
  // hand-tuned junction geometry (armpit, collar, hip openings) is kept and
  // the interior meets it without a new crease.
  const ring = new Int32Array(n).fill(-1), queue: number[] = [];
  for (let i = 0; i < n; i++) if (fixed[i]) { ring[i] = 0; queue.push(i); }
  for (let q = 0; q < queue.length; q++) for (const j of adjacency[queue[q]]) {
    if (ring[j] < 0) { ring[j] = ring[queue[q]] + 1; queue.push(j); }
  }
  const strength = Float64Array.from(ring, r => r < 0 ? 1 : Math.min(1, r / fade) ** 2);
  const normal = new Float64Array(n * 3), delta = new Float64Array(n);
  const computeNormals = () => {
    normal.fill(0);
    for (let t = 0; t < faces.length; t += 3) {
      const a = faces[t] * 3, b = faces[t + 1] * 3, c = faces[t + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      for (const v of [a, b, c]) { normal[v] += nx; normal[v + 1] += ny; normal[v + 2] += nz; }
    }
    for (let i = 0; i < n; i++) {
      const l = Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]) || 1;
      normal[i * 3] /= l; normal[i * 3 + 1] /= l; normal[i * 3 + 2] /= l;
    }
  };
  const step = (factor: number) => {
    computeNormals();
    for (let i = 0; i < n; i++) {
      const around = adjacency[i];
      if (fixed[i] || !around.length) { delta[i] = 0; continue; }
      let lx = 0, ly = 0, lz = 0;
      for (const j of around) { lx += p[j * 3]; ly += p[j * 3 + 1]; lz += p[j * 3 + 2]; }
      const m = around.length;
      delta[i] = factor * ((lx / m - p[i * 3]) * normal[i * 3] + (ly / m - p[i * 3 + 1]) * normal[i * 3 + 1]
        + (lz / m - p[i * 3 + 2]) * normal[i * 3 + 2]) * strength[i];
    }
    for (let i = 0; i < n; i++) {
      p[i * 3] += delta[i] * normal[i * 3]; p[i * 3 + 1] += delta[i] * normal[i * 3 + 1]; p[i * 3 + 2] += delta[i] * normal[i * 3 + 2];
    }
  };
  for (let it = 0; it < iterations; it++) { step(lambda); step(mu); }
  builders.forEach((b, k) => local[k].forEach((id, i) => {
    b.positions[i * 3] = p[id * 3]; b.positions[i * 3 + 1] = p[id * 3 + 1]; b.positions[i * 3 + 2] = p[id * 3 + 2];
  }));
  let maxShift = 0, sum = 0, moved = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(p[i * 3] - start[i * 3], p[i * 3 + 1] - start[i * 3 + 1], p[i * 3 + 2] - start[i * 3 + 2]);
    if (d > 1e-7) moved++;
    maxShift = Math.max(maxShift, d); sum += d;
  }
  return { points: moved, maxShift, meanShift: n ? sum / n : 0 };
}
