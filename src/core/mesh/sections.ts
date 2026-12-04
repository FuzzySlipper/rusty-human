import { Vector2, Vector3, type Mesh } from 'three';

export type Triangle = [number, number, number];
/** Indexed surface in millimetres, +Y up and +Z forward once registered. */
export interface SurfaceMesh { points: Vector3[]; faces: Triangle[] }

export type Edge = [Vector2, Vector2];
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);

export function sliceMesh(mesh: SurfaceMesh, origin: Vector3, normal = Y, u = X, v = Z): Edge[] {
  const offset = normal.dot(origin);
  const distances = mesh.points.map(p => normal.dot(p) - offset);
  const ou = u.dot(origin), ov = v.dot(origin);
  const segments: Edge[] = [];
  for (const face of mesh.faces) {
    const hits: Vector2[] = [];
    for (let i = 0; i < 3; i++) {
      const a = face[i], b = face[(i + 1) % 3], da = distances[a], db = distances[b];
      if ((da < 0) === (db < 0)) continue;
      const p = mesh.points[a].clone().lerp(mesh.points[b], da / (da - db));
      hits.push(new Vector2(u.dot(p) - ou, v.dot(p) - ov));
    }
    if (hits.length === 2 && hits[0].distanceToSquared(hits[1]) > 1e-14) segments.push([hits[0], hits[1]]);
  }
  return segments;
}

export function connectedContours(edges: Edge[]): Edge[][] {
  const links = new Map<string, number[]>();
  const key = (p: Vector2) => Math.round(p.x * 1000) + '/' + Math.round(p.y * 1000);
  edges.forEach((edge, i) => edge.forEach(p => {
    const k = key(p);
    const bucket = links.get(k);
    if (bucket) bucket.push(i); else links.set(k, [i]);
  }));
  const visited = new Set<number>();
  const parts: Edge[][] = [];
  for (let i = 0; i < edges.length; i++) {
    if (visited.has(i)) continue;
    const part: Edge[] = [], queue = [i];
    while (queue.length) {
      const j = queue.pop()!;
      if (visited.has(j)) continue;
      visited.add(j);
      const edge = edges[j]; part.push(edge);
      for (const p of edge) {
        for (const n of links.get(key(p))!) if (!visited.has(n)) queue.push(n);
      }
    }
    parts.push(part);
  }
  return parts;
}

/** Pick the midline skin contour, excluding separate limbs and mouth loops. */
export function centralContour(edges: Edge[]): Edge[] {
  let best: Edge[] = [], bestSpan = 0;
  for (const part of connectedContours(edges)) {
    const x = part.flat().map(p => p.x);
    const lo = Math.min(...x), hi = Math.max(...x);
    if (lo <= 0 && hi >= 0 && hi - lo > bestSpan) { best = part; bestSpan = hi - lo; }
  }
  return best;
}

export function depthAtX(edges: Edge[], x: number): [number, number] | undefined {
  let lo = Infinity, hi = -Infinity;
  for (const [a, b] of edges) {
    if (x < Math.min(a.x, b.x) || x > Math.max(a.x, b.x) || Math.abs(a.x - b.x) < 1e-10) continue;
    const z = a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x);
    lo = Math.min(lo, z); hi = Math.max(hi, z);
  }
  return Number.isFinite(lo) ? [hi, lo] : undefined;
}

/** The first exit of an interior ray measures this limb even if the opposite
 * limb or the trunk also intersects the slice. */
export function radiusAlong(edges: Edge[], angle: number, surface: 'first' | 'outer' = 'first'): number | undefined {
  const dx = Math.sin(angle), dy = Math.cos(angle);
  let hit = surface === 'first' ? Infinity : -Infinity;
  for (const [a, b] of edges) {
    const ex = b.x - a.x, ey = b.y - a.y, det = dx * ey - dy * ex;
    if (Math.abs(det) < 1e-10) continue;
    const distance = (a.x * ey - a.y * ex) / det;
    const fraction = (a.x * dy - a.y * dx) / det;
    if (distance > 0 && fraction >= -1e-9 && fraction <= 1 + 1e-9) hit = surface === 'first' ? Math.min(hit, distance) : Math.max(hit, distance);
  }
  return Number.isFinite(hit) ? hit : undefined;
}

/** Flatten the visible bind/posed scene into the authoring frame in mm,
 * applying skinning and node transforms before combining primitives. */
export function surfaceFromMeshes(meshes: Mesh[]): SurfaceMesh {
  const points: Vector3[] = [], faces: Triangle[] = [];
  for (const mesh of meshes) {
    const offset = points.length, geometry = mesh.geometry, positions = geometry.getAttribute('position');
    for (let i = 0; i < positions.count; i++) {
      points.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).multiplyScalar(1000));
    }
    const indices = geometry.index, length = indices?.count ?? positions.count;
    for (let i = 0; i < length; i += 3) {
      faces.push([offset + (indices?.getX(i) ?? i), offset + (indices?.getX(i + 1) ?? i + 1), offset + (indices?.getX(i + 2) ?? i + 2)]);
    }
  }
  return { points, faces };
}
