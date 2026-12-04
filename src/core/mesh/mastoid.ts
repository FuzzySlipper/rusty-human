import { smoothstep, type MeshBuilder } from './geometry';

/** The source skull sections include the pinna in their silhouette. Remove
 * residual slicing ridges from its scalp bed before fitting the folded ear.
 * Use a fixed physical footprint at all mesh densities. */
export function smoothMastoid(skull: MeshBuilder, centers: number[], sides: number) {
  const count = centers.length - 1, source = skull.positions.slice();
  const kernel = (sigma: number) => {
    const radius = Math.ceil(2.5 * sigma);
    const w = Array.from({ length: 2 * radius + 1 }, (_, k) => Math.exp(-0.5 * ((k - radius) / sigma) ** 2));
    const total = w.reduce((a, b) => a + b);
    return w.map(weight => weight / total);
  };
  const vertical = kernel(count * 0.038), angular = kernel(sides * 0.020);
  const halfV = (vertical.length - 1) / 2, halfA = (angular.length - 1) / 2;
  const across = source.slice();
  const ca = angular.map((_, i) => Math.cos((i - halfA) * Math.PI * 2 / sides));
  const sa = angular.map((_, i) => Math.sin((i - halfA) * Math.PI * 2 / sides));
  for (let r = 0; r <= count; r++) for (let i = 0; i < sides; i++) {
    const index = (r * sides + i) * 3, center = centers[r];
    let x = 0, y = 0, z = 0;
    for (let j = -halfA; j <= halfA; j++) {
      const at = (r * sides + (i + j + sides) % sides) * 3, k = j + halfA;
      // Align neighboring meridians before averaging. Cartesian smoothing
      // shortens the radius even on a perfectly circular cranium.
      const px = source[at], pz = source[at + 2] - center;
      x += angular[k] * (px * ca[k] - pz * sa[k]);
      y += angular[k] * source[at + 1];
      z += angular[k] * (px * sa[k] + pz * ca[k]);
    }
    across[index] = x; across[index + 1] = y; across[index + 2] = center + z;
  }
  for (let r = 1; r < count; r++) for (let i = 0; i < sides; i++) {
    const angle = 2 * Math.PI * i / sides, t = r / count;
    const influence = smoothstep(0, 0.09, t) * (1 - smoothstep(0.48, 0.65, t)) * (1 - smoothstep(0.28, 0.66, Math.cos(angle)));
    if (!influence) continue;
    const index = (r * sides + i) * 3, available = Math.min(halfV, r, count - r);
    for (let k = 0; k < 3; k++) {
      let sum = 0, total = 0;
      for (let j = -available; j <= available; j++) {
        sum += vertical[j + halfV] * across[index + j * sides * 3 + k]; total += vertical[j + halfV];
      }
      skull.positions[index + k] += influence * (sum / total - source[index + k]);
    }
  }
}
