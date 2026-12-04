import type { MeshBuilder } from './geometry';

/** Relax small sampling ridges before computing normals. Each chord is
 * interpolated at its relative edge lengths so that irregular station spacing
 * does not slide a straight feature along the limb. End rims stay in place. */
export function fairMeasuredRings(mesh: MeshBuilder, start: number, rows: number, sides: number, passes: number, relaxEndAngles = false): void {
  const positions = mesh.positions;
  const begin = start * 3, end = begin + rows * sides * 3;
  const length = (src: number[], i: number, j: number) =>
    Math.hypot(src[i] - src[j], src[i + 1] - src[j + 1], src[i + 2] - src[j + 2]);
  for (let pass = 0; pass < passes; pass++) {
    const src = positions.slice(begin, end);
    for (let r = 0; r < rows; r++) {
      const boundary = r === 0 || r === rows - 1;
      if (boundary && !relaxEndAngles) continue;
      for (let i = 0; i < sides; i++) {
        const p = (r * sides + i) * 3;
        const left = (r * sides + (i + sides - 1) % sides) * 3, right = (r * sides + (i + 1) % sides) * 3;
        const down = Math.max(0, p - sides * 3), up = Math.min(src.length - 3, p + sides * 3);
        const a = length(src, left, p), b = length(src, right, p);
        const u = a / (a + b || 1);
        const c = boundary ? 0 : length(src, down, p), d = boundary ? 0 : length(src, up, p);
        const v = c / (c + d || 1);
        for (let k = 0; k < 3; k++) {
          const across = src[left + k] * (1 - u) + src[right + k] * u - src[p + k];
          const along = boundary ? 0 : src[down + k] * (1 - v) + src[up + k] * v - src[p + k];
          positions[begin + p + k] = src[p + k] + 0.32 * (across + along);
        }
      }
    }
  }
}
