import type { SurfaceMesh } from '../src/core/mesh/sections';
export { sliceMesh, connectedContours, centralContour, depthAtX, radiusAlong, type Edge } from '../src/core/mesh/sections';

/** Orthographic anterior depth, restricted to a feature-sized window before
 * probing the eye or mouth. Internal faces lose to the outward envelope. */
export function frontSampler(mesh: SurfaceMesh, xMin: number, xMax: number, yMin: number, yMax: number) {
  const triangles = mesh.faces.map(([i, j, k]) => [mesh.points[i], mesh.points[j], mesh.points[k]] as const)
    .filter(tri => Math.min(...tri.map(p => p.x)) <= xMax && Math.max(...tri.map(p => p.x)) >= xMin
      && Math.min(...tri.map(p => p.y)) <= yMax && Math.max(...tri.map(p => p.y)) >= yMin);
  return (x: number, y: number): number | undefined => {
    let z = -Infinity;
    for (const [a, b, c] of triangles) {
      const bx = b.x - a.x, by = b.y - a.y, cx = c.x - a.x, cy = c.y - a.y;
      const det = bx * cy - by * cx;
      if (Math.abs(det) < 1e-10) continue;
      const u = ((x - a.x) * cy - (y - a.y) * cx) / det, v = (bx * (y - a.y) - by * (x - a.x)) / det;
      if (u < -1e-8 || v < -1e-8 || u + v > 1.00000001) continue;
      z = Math.max(z, a.z + u * (b.z - a.z) + v * (c.z - a.z));
    }
    return Number.isFinite(z) ? z : undefined;
  };
}
