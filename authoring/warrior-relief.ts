import { warriorPanelWidth } from '../src/core/recipes/heroic';
import { frontSampler } from './cross-sections';
import type { SurfaceMesh } from '../src/core/mesh/sections';

/** Symmetric anterior relief on the exposed torso. The origin and floor are
 * already registered by the feet. Never sample the duplicated posterior. */
export function measureWarriorRelief(surface: SurfaceMesh, waistY: number, shoulderY: number, waistWidth: number, capWidth: number, centerX: number) {
  const rows = 35, columns = 19, bottom = -0.20, top = 1.15, rise = shoulderY - waistY;
  const radius = capWidth * 0.345;
  const at = frontSampler(surface, centerX - radius, centerX + radius, waistY + bottom * rise, waistY + top * rise);
  const raw = Array.from({length: rows}, (_, r) => {
    const v = bottom + (top - bottom) * r / (rows - 1), y = waistY + v * rise;
    const half = warriorPanelWidth(waistWidth, capWidth, v);
    return Array.from({length: columns}, (_, c) => {
      const x = c / (columns - 1) * half, l = at(centerX - x, y), r = at(centerX + x, y);
      if (l === undefined || r === undefined) throw new Error('Anterior torso sample falls outside the exposed warrior at y=' + y.toFixed(1) + ' mm.');
      return (l + r) / 2;
    });
  });
  // Remove the smooth chest wall and posture. Reflect across the sternum,
  // preserve slopes at the other edges, and store only the regional relief.
  const blur = (line: number[], sigma: number, mirror: boolean) => line.map((_, i) => {
    let sum = 0, total = 0;
    for (let delta = -Math.ceil(2.5 * sigma); delta <= Math.ceil(2.5 * sigma); delta++) {
      const j = i + delta, end = line.length - 1;
      const value = j < 0 ? (mirror ? line[-j] : 2 * line[0] - line[-j])
        : j > end ? 2 * line[end] - line[2 * end - j] : line[j];
      const w = Math.exp(-0.5 * (delta / sigma) ** 2);
      sum += value * w; total += w;
    }
    return sum / total;
  });
  const smooth = (sx: number, sy: number) => {
    const across = raw.map(row => blur(row, sx, true));
    return Array.from({length: columns}, (_, c) => blur(across.map(row => row[c]), sy, false));
  };
  const tissue = smooth(0.85, 0.82), wall = smooth(3.4, 5.0);
  return { bottom, top, rows: raw.map((row, r) => row.map((_, c) => Math.round((tissue[c][r] - wall[c][r]) / waistWidth * 10000) / 10000)) };
}
