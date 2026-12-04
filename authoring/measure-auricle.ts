import { Vector2 } from 'three';
import { earBed, earWindow } from '../src/core/recipes/auricle';
import { patchDepth, type FeaturePatch, type XYZ } from '../src/core/recipes/measured';
import { smoothstep } from '../src/core/mesh/geometry';
import type { SurfaceMesh } from './reference-mesh';

/** Unfold the connected ear skin into a regular chart. Side projection alone
 * records just the first hit and loses the back of the helix and the concha. */
export function measureAuricle(mesh: SurfaceMesh, patch: FeaturePatch): XYZ[][] | undefined {
  const window = earWindow(patch), left = patch.uMin, bottom = patch.vMin;
  const right = left + window.width, top = bottom + window.height;
  const candidates = mesh.faces.filter(face => {
    const p = face.map(i => mesh.points[i]);
    return p.every(v => v.x > 0) && Math.max(...p.map(v => v.z)) >= left && Math.min(...p.map(v => v.z)) <= right
      && Math.max(...p.map(v => v.y)) >= bottom && Math.min(...p.map(v => v.y)) <= top;
  });
  // The same window can contain a disconnected piece of the mouth interior.
  // Follow the skin connected to the outermost point of the pinna.
  if (!candidates.length) return;
  const incident = new Map<number, number[]>();
  candidates.forEach((face, f) => face.forEach(i => {
    const list = incident.get(i) ?? []; list.push(f); incident.set(i, list);
  }));
  const tip = [...incident.keys()].reduce((a, b) => mesh.points[a].x > mesh.points[b].x ? a : b);
  const found = new Set<number>(), queue = [...incident.get(tip)!];
  while (queue.length) {
    const f = queue.pop()!;
    if (found.has(f)) continue;
    found.add(f);
    for (const i of candidates[f]) for (const neighbor of incident.get(i)!) if (!found.has(neighbor)) queue.push(neighbor);
  }
  const faces = candidates.filter((_, i) => found.has(i));
  const ids = [...new Set(faces.flat())], uv = new Map(ids.map(i => [i, new Vector2(mesh.points[i].z, mesh.points[i].y)]));
  const links = new Map(ids.map(i => [i, new Map<number, number>()]));
  // Positive mean-value weights preserve the local metric while unwrapping
  // the double-backed parts of the cartilage. Keep the scalp border fixed.
  for (const face of faces) for (let k = 0; k < 3; k++) {
    const i = face[k], j = face[(k + 1) % 3], n = face[(k + 2) % 3];
    const a = mesh.points[j].clone().sub(mesh.points[i]), b = mesh.points[n].clone().sub(mesh.points[i]);
    const angle = Math.tan(a.angleTo(b) / 2), neighbors = links.get(i)!;
    neighbors.set(j, (neighbors.get(j) ?? 0) + angle / a.length());
    neighbors.set(n, (neighbors.get(n) ?? 0) + angle / b.length());
  }
  const active = ids.filter(i => {
    const p = uv.get(i)!;
    return Math.min(p.x - left, right - p.x, p.y - bottom, top - p.y) > 4;
  });
  for (const i of active) {
    const neighbors = links.get(i)!;
    const sum = [...neighbors.values()].reduce((a, b) => a + b, 0);
    for (const [j, w] of neighbors) neighbors.set(j, w / sum);
  }
  for (let pass = 0; pass < 1000; pass++) {
    let motion = 0;
    for (const i of active) {
      let x = 0, y = 0;
      for (const [j, w] of links.get(i)!) { const q = uv.get(j)!; x += w * q.x; y += w * q.y; }
      const p = uv.get(i)!;
      motion = Math.max(motion, Math.abs(x - p.x), Math.abs(y - p.y));
      p.set(x, y);
    }
    if (motion < 0.0001) break;
  }

  const bed = earBed(patch), cols = 49, levels = 53;
  const rows = Array.from({ length: levels }, () => Array<XYZ | undefined>(cols).fill(undefined));
  for (const [i, j, k] of faces) {
    const a = uv.get(i)!, b = uv.get(j)!, c = uv.get(k)!;
    const bz = b.x - a.x, by = b.y - a.y, cz = c.x - a.x, cy = c.y - a.y, det = bz * cy - by * cz;
    if (Math.abs(det) < 1e-9) continue;
    const u0 = Math.max(0, Math.ceil((Math.min(a.x, b.x, c.x) - left) / window.width * (cols - 1)));
    const u1 = Math.min(cols - 1, Math.floor((Math.max(a.x, b.x, c.x) - left) / window.width * (cols - 1)));
    const v0 = Math.max(0, Math.ceil((Math.min(a.y, b.y, c.y) - bottom) / window.height * (levels - 1)));
    const v1 = Math.min(levels - 1, Math.floor((Math.max(a.y, b.y, c.y) - bottom) / window.height * (levels - 1)));
    for (let v = v0; v <= v1; v++) for (let u = u0; u <= u1; u++) {
      const z = left + u * window.width / (cols - 1), y = bottom + v * window.height / (levels - 1);
      const s = ((z - a.x) * cy - (y - a.y) * cz) / det, t = (bz * (y - a.y) - by * (z - a.x)) / det;
      if (s < -1e-7 || t < -1e-7 || s + t > 1 + 1e-7) continue;
      const p = mesh.points[i].clone().multiplyScalar(1 - s - t).addScaledVector(mesh.points[j], s).addScaledVector(mesh.points[k], t);
      const fade = smoothstep(0, 5, Math.min(z - left, right - z, y - bottom, top - y));
      const mm = (value: number) => Math.round(value * fade * 100) / 100;
      rows[v][u] = [mm(p.x - (patchDepth(bed, z, y) ?? p.x)), mm(p.y - y), mm(p.z - z)];
    }
  }
  // An incomplete donor window keeps its original side-depth field.
  if (!rows.every(row => row.every(v => v !== undefined))) return;
  // A sub-cell low-pass removes facets from the triangulated donor while
  // retaining the free edge on both sides of its return.
  const chart = rows as XYZ[][];
  return chart.map((row, j) => row.map((p, i) => {
    if (i === 0 || j === 0 || i === cols - 1 || j === levels - 1) return p;
    const out: XYZ = [0, 0, 0];
    for (let k = 0; k < 3; k++) out[k] = Math.round(100 * (0.52 * p[k] + 0.12 *
      (row[i - 1][k] + row[i + 1][k] + chart[j - 1][i][k] + chart[j + 1][i][k]))) / 100;
    return out;
  }));
}
