import { catmullRom, gaussian, smoothstep } from '../mesh/geometry';
import { interpolate, type FeaturePatch, type XYZ } from './measured';

/** Parameter space on the side of the head. U points toward the face and V
 * points up. The stored vector may run back underneath the free ear rim. */
export function earWindow(patch: FeaturePatch) {
  const width = patch.du * (patch.rows[0].length - 1), height = patch.dv * (patch.rows.length - 1);
  return { width, height, z: patch.uMin + width * 0.65, y: patch.vMin + height * 0.54 };
}

/** Reconstruct the scalp bed through the four margins surrounding the ear.
 * Subtracting it during measurement makes the folded surface portable. */
export function earBed(patch: FeaturePatch): FeaturePatch {
  const ny = patch.rows.length - 1, nx = patch.rows[0].length - 1;
  const rows = patch.rows.map((row, j) => row.map((value, i) => {
    const l = row[0], r = row[nx], top = patch.rows[ny], bottom = patch.rows[0];
    if (l === null || r === null || top[i] === null || bottom[i] === null) return value;
    const u = i / nx, v = j / ny;
    const low = interpolate(bottom[0] ?? l, bottom[nx] ?? r, u);
    const high = interpolate(top[0] ?? l, top[nx] ?? r, u);
    return interpolate(l, r, u) + interpolate(bottom[i]! - low, top[i]! - high, v);
  }));
  return { ...patch, rows };
}

export function auricleOffset(rows: XYZ[][], u: number, v: number): XYZ {
  if (u <= 0 || u >= 1 || v <= 0 || v >= 1) return [0, 0, 0];
  const fx = u * (rows[0].length - 1), fy = v * (rows.length - 1);
  const i = Math.floor(fx), j = Math.floor(fy);
  const sample = (k: number) => {
    const line = (r: number) => {
      const row = rows[Math.min(rows.length - 1, Math.max(0, r))];
      return catmullRom(row[Math.max(0, i - 1)][k], row[i][k], row[i + 1][k], row[Math.min(row.length - 1, i + 2)][k], fx - i);
    };
    return catmullRom(line(j - 1), line(j), line(j + 1), line(j + 2), fy - j);
  };
  // Leave the surrounding temple and nape on their own cranial surface.
  const footprint = ((u - 0.735) / 0.24) ** 2 + ((v - 0.51) / 0.40) ** 2;
  const weight = 1 - smoothstep(0.70, 1.35, footprint);
  return [sample(0) * weight, sample(1) * weight, sample(2) * weight];
}

export interface AuriclePlan {
  rows: XYZ[][];
  /** World dimensions of the fitted chart, and metres per mm of its relief. */
  width: number;
  height: number;
  scale: XYZ;
  centerY: number;
  centerZ: number;
  rowCenterFactor: number;
}

export function earCoordinates(plan: AuriclePlan, y: number, z: number, rowCenterZ: number): [number, number] {
  const center = plan.centerZ + plan.rowCenterFactor * rowCenterZ;
  return [0.65 + (z - center) / plan.width, 0.54 + (y - plan.centerY) / plan.height];
}

/** Small relief on the antihelix and its two crura, in intrinsic chart
 * coordinates. The measured helix supplies the scale of the accent. */
export function innerEarRelief(u: number, v: number) {
  const stemU = 0.746 + 0.056 * (1 - smoothstep(0.40, 0.56, v));
  const stem = gaussian(u - stemU, 0.021) * smoothstep(0.37, 0.46, v) * (1 - smoothstep(0.55, 0.60, v));
  const upperU = 0.746 - 0.029 * smoothstep(0.55, 0.68, v);
  const upper = gaussian(u - upperU, 0.022) * smoothstep(0.53, 0.58, v) * (1 - smoothstep(0.61, 0.685, v));
  const lowerV = 0.564 + 0.035 * smoothstep(0.74, 0.85, u);
  const lower = gaussian(v - lowerV, 0.017) * smoothstep(0.71, 0.77, u) * (1 - smoothstep(0.80, 0.865, u));
  const tragus = gaussian(u - 0.87, 0.022) * gaussian(v - 0.50, 0.036);
  return 1 - (1 - stem) * (1 - upper) * (1 - lower) + 0.4 * tragus;
}

export const earLandmarks = {
  helix: [0.67, 0.56], posteriorRoot: [0.59, 0.56], concha: [0.83, 0.53],
  upperRim: [0.71, 0.70], lobule: [0.79, 0.35], tragus: [0.87, 0.50],
} as const;
