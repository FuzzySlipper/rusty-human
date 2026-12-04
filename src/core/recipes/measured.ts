import { Vector3 } from 'three';
import { FINGERS, type FingerId } from '../rig/bones';
import { validateExtremities, type ExtremityRecipe } from './extremities';

export type XYZ = [number, number, number];
export const markerNames = ['pelvis', 'spine', 'chest', 'neck', 'head', 'chin', 'eye',
  'clavicle', 'shoulder', 'elbow', 'wrist', 'knuckle', 'hip', 'knee', 'ankle', 'ball', 'toe'] as const;
export type Marker = typeof markerNames[number];

export interface BodySection {
  y: number;
  halfWidth: number;
  offsetX?: number;
  /** Absolute depths at equally spaced angles from the midline to the side. */
  front: number[];
  back: number[];
}

export interface LimbSection {
  /** Shoulder/hip = 0, elbow/knee = 1, wrist/ankle = 2. */
  t: number;
  radii: number[];
}

export interface SkullSection {
  /** Plane height at the front of the chin, and rise per mm toward the back. */
  y: number;
  tilt: number;
  centerZ: number;
  /** Symmetric radial distances, anterior to posterior around one side. */
  radii: number[];
}

/** A local skin-depth field on an anatomical plane. Null lies outside skin. */
export interface FeaturePatch {
  uMin: number; vMin: number; du: number; dv: number;
  rows: (number | null)[][];
}

export interface LidColumn { x: number; lower: number; upper: number }

export interface MeasuredRecipe {
  extremities?: ExtremityRecipe;
  format: 'parahuman-sections/1';
  id: string;
  heightMm: number;
  source: string;
  landmarksMm: Record<Marker, XYZ>;
  fingerJointsMm: Record<FingerId, XYZ[]>;
  eyeRadiiMm: XYZ;
  eyelidMm: LidColumn[];
  facePatch: FeaturePatch;
  earPatch: FeaturePatch;
  /** Intrinsic ear skin displacements in mm over the earPatch window. */
  auricleMm?: XYZ[][];
  shoulderPatch: FeaturePatch;
  ankleSections: BodySection[];
  footMm: { width: number; heelZ: number; tipZ: number };
  crotchMm: number;
  pelvisArchMm: number[];
  head: SkullSection[];
  trunk: BodySection[];
  arm: LimbSection[];
  leg: LimbSection[];
}

export function interpolate(a: number, b: number, t: number): number { return a + (b - a) * t; }

/** Shape-preserving cubic interpolation through ordered samples. Local extrema
 * have a horizontal tangent, which keeps deep lip creases from overshooting. */
function cubic(prev: number, a: number, b: number, next: number, t: number, left: number, span: number, right: number): number {
  const slope = (x: number, y: number) => x * y > 0 ? 2 * x * y / (x + y) : 0;
  const delta = b - a;
  const m0 = left ? slope((a - prev) * span / left, delta) : delta;
  const m1 = right ? slope(delta, (next - b) * span / right) : delta;
  return interpolate(a, b, t) + t * (1 - t) * ((1 - t) * (m0 - delta) + t * (delta - m1));
}

function sectionBlend<T>(rows: readonly T[], at: number, coord: (row: T) => number) {
  let hi = 1;
  while (hi < rows.length - 1 && coord(rows[hi]) < at) hi++;
  const a = rows[hi - 1], b = rows[hi], before = rows[Math.max(0, hi - 2)], after = rows[Math.min(hi + 1, rows.length - 1)];
  const span = coord(b) - coord(a);
  const t = Math.max(0, Math.min(1, (at - coord(a)) / span));
  return (get: (row: T) => number) => cubic(get(before), get(a), get(b), get(after), t, coord(a) - coord(before), span, coord(after) - coord(b));
}

export function sectionAt(rows: BodySection[], y: number): BodySection {
  const blend = sectionBlend(rows, y, row => row.y);
  return {
    y, halfWidth: blend(row => row.halfWidth), offsetX: blend(row => row.offsetX ?? 0),
    front: rows[0].front.map((_, i) => blend(row => row.front[i])),
    back: rows[0].back.map((_, i) => blend(row => row.back[i])),
  };
}

export function sectionDepth(section: BodySection, fractionAcross: number, front: boolean): number {
  const samples = front ? section.front : section.back;
  const k = Math.asin(Math.min(1, Math.abs(fractionAcross))) / (Math.PI / 2) * (samples.length - 1);
  const i = Math.min(samples.length - 2, Math.floor(k));
  return cubic(samples[Math.max(0, i - 1)], samples[i], samples[i + 1], samples[Math.min(samples.length - 1, i + 2)], k - i, i ? 1 : 0, 1, i + 2 < samples.length ? 1 : 0);
}

/** Ratio from an interior centre to the measured contour along the ray
 * through (x,z). Used only on the connected pelvis above the crotch. */
export function contourRadiusRatio(section: BodySection, x: number, z: number): number | undefined {
  const center = (section.front[0] + section.back[0]) / 2, dz = z - center;
  let hit = Infinity;
  for (const samples of [section.front, section.back]) {
    let ax = 0, az = samples[0] - center;
    for (let i = 1; i < samples.length; i++) {
      const bx = section.halfWidth * Math.sin(i / (samples.length - 1) * Math.PI / 2), bz = samples[i] - center;
      const ex = bx - ax, ez = bz - az, det = x * ez - dz * ex;
      if (Math.abs(det) > 1e-8) {
        const r = (ax * ez - az * ex) / det, u = (ax * dz - az * x) / det;
        if (r > 0 && u >= 0 && u <= 1) hit = Math.min(hit, r);
      }
      ax = bx; az = bz;
    }
  }
  return Number.isFinite(hit) ? hit : undefined;
}

export function limbRadii(rows: LimbSection[], t: number): number[] {
  const blend = sectionBlend(rows, t, row => row.t);
  return rows[0].radii.map((_, i) => blend(row => row.radii[i]));
}

export function skullSection(rows: SkullSection[], y: number): SkullSection {
  const blend = sectionBlend(rows, y, row => row.y);
  return { y, tilt: blend(row => row.tilt), centerZ: blend(row => row.centerZ),
    radii: rows[0].radii.map((_, i) => blend(row => row.radii[i])) };
}

export function skullRadius(radii: number[], angle: number): number {
  const k = Math.acos(Math.max(-1, Math.min(1, Math.cos(angle)))) / Math.PI * (radii.length - 1);
  const i = Math.min(radii.length - 2, Math.floor(k));
  return cubic(radii[Math.max(0, i - 1)], radii[i], radii[i + 1], radii[Math.min(radii.length - 1, i + 2)], k - i, 1, 1, 1);
}

export function patchDepth(patch: FeaturePatch, u: number, v: number): number | undefined {
  const fx = (u - patch.uMin) / patch.du, fy = (v - patch.vMin) / patch.dv;
  const cols = patch.rows[0].length, rows = patch.rows.length;
  if (fx < 0 || fy < 0 || fx > cols - 1 || fy > rows - 1) return;
  const x = Math.min(cols - 2, Math.floor(fx)), y = Math.min(rows - 2, Math.floor(fy));
  const a = patch.rows[y][x], b = patch.rows[y][x + 1], c = patch.rows[y + 1][x], d = patch.rows[y + 1][x + 1];
  if (a === null || b === null || c === null || d === null) return;
  return interpolate(interpolate(a, b, fx - x), interpolate(c, d, fx - x), fy - y);
}

export function lidHeights(columns: LidColumn[], x: number): [number, number] | undefined {
  if (x < columns[0].x || x > columns[columns.length - 1].x) return;
  const blend = sectionBlend(columns, x, c => c.x);
  return [blend(c => c.lower), blend(c => c.upper)];
}

export function radialAt(radii: readonly number[], angle: number): number {
  const n = radii.length, k = ((angle / (2 * Math.PI) % 1 + 1) % 1) * n;
  const i = Math.floor(k) % n;
  return cubic(radii[(i + n - 1) % n], radii[i], radii[(i + 1) % n], radii[(i + 2) % n], k - Math.floor(k), 1, 1, 1);
}

export function limbFrame(tangent: Vector3): { u: Vector3; v: Vector3 } {
  const u = new Vector3(1, 0, 0).addScaledVector(tangent, -tangent.x);
  if (u.lengthSq() < 1e-6) u.set(0, 0, 1).addScaledVector(tangent, -tangent.z);
  u.normalize();
  return { u, v: new Vector3().crossVectors(tangent, u).normalize() };
}

export function limbAxis(a: Vector3, b: Vector3, c: Vector3, t: number) {
  const upper = b.clone().sub(a).normalize(), lower = c.clone().sub(b).normalize();
  // Spread the section frame's change of direction across the joint band.
  const blend = Math.max(0, Math.min(1, (t - 0.84) / 0.32));
  const tangent = upper.lerp(lower, blend).normalize();
  const origin = t <= 1 ? a.clone().lerp(b, t) : b.clone().lerp(c, t - 1);
  return { origin, tangent, ...limbFrame(tangent) };
}

/** Validate dimensions at the import boundary before they can become vertex
 * positions or a stale table can put an elbow section at the wrong joint. */
export function readMeasuredRecipe(value: unknown): MeasuredRecipe {
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const numbers = (v: unknown, n: number): boolean => Array.isArray(v) && v.length === n && v.every(finite);
  if (!object(value) || value.format !== 'parahuman-sections/1' || typeof value.id !== 'string'
    || typeof value.source !== 'string' || !finite(value.heightMm) || value.heightMm <= 0) {
    throw new Error('Expected a parahuman-sections/1 recipe with a positive heightMm.');
  }
  for (const key of markerNames) {
    if (!object(value.landmarksMm) || !numbers(value.landmarksMm[key], 3)) throw new Error('Invalid recipe landmark: ' + key);
  }
  if (!finite(value.crotchMm) || !Array.isArray(value.pelvisArchMm) || value.pelvisArchMm.length < 3 || !value.pelvisArchMm.every(finite)
    || !numbers(value.eyeRadiiMm, 3) || !object(value.footMm)
    || !['width', 'heelZ', 'tipZ'].every(k => finite((value.footMm as Record<string, unknown>)[k]))) {
    throw new Error('Invalid measured eye or foot dimensions');
  }
  for (const digit of FINGERS) {
    const chain = object(value.fingerJointsMm) ? value.fingerJointsMm[digit] : undefined;
    if (!Array.isArray(chain) || chain.length !== 4 || !chain.every(p => numbers(p, 3))) throw new Error('Invalid measured finger chain: ' + digit);
  }
  for (const key of ['facePatch', 'earPatch', 'shoulderPatch']) {
    const patch = value[key];
    if (!object(patch) || !finite(patch.uMin) || !finite(patch.vMin) || !finite(patch.du) || patch.du <= 0 || !finite(patch.dv) || patch.dv <= 0
      || !Array.isArray(patch.rows) || patch.rows.length < 2 || !Array.isArray(patch.rows[0])) throw new Error('Invalid feature patch: ' + key);
    const width = patch.rows[0].length;
    if (width < 2 || !patch.rows.every(row => Array.isArray(row) && row.length === width && row.every(v => v === null || finite(v)))) throw new Error('Invalid depth row: ' + key);
  }
  if (value.auricleMm !== undefined) {
    const rows = value.auricleMm;
    // Ragged or incomplete rows would map folds to unrelated skull vertices.
    if (!Array.isArray(rows) || rows.length < 2 || !Array.isArray(rows[0]) || rows[0].length < 2
      || !rows.every(row => Array.isArray(row) && row.length === rows[0].length && row.every(v => numbers(v, 3)))) {
      throw new Error('Invalid auricleMm surface grid');
    }
  }
  if (!Array.isArray(value.eyelidMm) || value.eyelidMm.length < 2 || !value.eyelidMm.every((col, i, cols) =>
    object(col) && finite(col.x) && finite(col.lower) && finite(col.upper) && col.lower <= col.upper && (!i || col.x > cols[i - 1].x))) throw new Error('Invalid eyelid opening');
  for (const region of ['head', 'trunk', 'ankleSections', 'arm', 'leg'] as const) {
    const loft = region === 'trunk' || region === 'ankleSections', skull = region === 'head';
    const rows = value[region];
    if (!Array.isArray(rows) || rows.length < 2) throw new Error('Too few measured sections in ' + region);
    let last = -Infinity, count = 0;
    for (const [i, row] of rows.entries()) {
      const at = object(row) ? row[loft || skull ? 'y' : 't'] : undefined;
      const samples = row?.[loft ? 'front' : 'radii'];
      if (i === 0 && Array.isArray(samples)) count = samples.length;
      if (!finite(at) || at <= last || count < 3 || !numbers(samples, count) || (skull && (!finite(row.tilt) || !finite(row.centerZ))) || (loft
        ? !numbers(row.back, count) || !finite(row.halfWidth) || row.halfWidth <= 0
        : samples.some((n: number) => n <= 0))) throw new Error(`Invalid ${region} section ${i}`);
      last = at;
    }
  }
  if (value.extremities !== undefined) validateExtremities(value.extremities);
  return value as unknown as MeasuredRecipe;
}
