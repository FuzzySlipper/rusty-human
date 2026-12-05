import { Vector3, type BufferGeometry, type Mesh } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId } from '../rig/bones';
import type { GarmentPart } from './clothes';
import { MeshBuilder, smoothstep } from './geometry';

/** A garment piece cut from the bind skin. Every vertex keeps the skin point
 * and normal it stands over, so its shape is a height above the skin. */
export interface ShellPiece {
  builder: MeshBuilder;
  /** Skin point under each shell vertex (bind space, metres). */
  base: Float64Array;
  /** Unit skin normal at that point. */
  normal: Float64Array;
  /** Skin vertices `a`, `b` and the fraction `t` from a to b that each shell vertex was cut at. */
  source: Float64Array;
}

/** Cut a shell on the actual bind surface. Duplicate skin rims already share
 * positions, normals and weights, so pieces cut from neighbouring parts weld
 * along them and move together. The shell starts at `ease` over the skin. */
export function cutShell(geometry: BufferGeometry, boneIndex: ReadonlyMap<BoneId, number>, bones: BoneId[],
  distance: (i: number) => number, ease: number, indexLimit = geometry.index!.count): ShellPiece {
  const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
  const joints = geometry.getAttribute('skinIndex'), weights = geometry.getAttribute('skinWeight'), faces = geometry.index!;
  const builder = new MeshBuilder(boneIndex), cache = new Map<number, number>();
  const signed = Float64Array.from({ length: pos.count }, (_, i) => distance(i));
  const base: number[] = [], normals: number[] = [], source: number[] = [];
  const p = new Vector3(), n = new Vector3(), other = new Vector3();
  const vertex = (a: number, b = a) => {
    const key = Math.min(a, b) * pos.count + Math.max(a, b);
    const found = cache.get(key);
    if (found !== undefined) return found;
    const t = a === b ? 0 : signed[a] / (signed[a] - signed[b]);
    n.fromBufferAttribute(normal, a).lerp(other.fromBufferAttribute(normal, b), t).normalize();
    p.fromBufferAttribute(pos, a).lerp(other.fromBufferAttribute(pos, b), t);
    base.push(p.x, p.y, p.z); normals.push(n.x, n.y, n.z); source.push(a, b, t);
    p.addScaledVector(n, ease);
    const skin = [a, b].flatMap((i, end) => [0, 1, 2, 3].map(k => ({
      bone: bones[joints.getComponent(i, k)], weight: weights.getComponent(i, k) * (end ? t : 1 - t),
    })));
    const edge = a === b ? signed[a] : 0;
    const shade = 0.985 - 0.045 * (1 - smoothstep(0, 0.008, edge));
    const id = builder.vertex(p.x, p.y, p.z, uv.getX(a) + t * (uv.getX(b) - uv.getX(a)),
      uv.getY(a) + t * (uv.getY(b) - uv.getY(a)), [shade, shade, shade], skin);
    cache.set(key, id);
    return id;
  };
  for (let i = 0; i < indexLimit; i += 3) {
    const polygon: number[] = [];
    for (let j = 0; j < 3; j++) {
      const a = faces.getX(i + j), b = faces.getX(i + (j + 1) % 3);
      if (signed[a] >= 0) polygon.push(vertex(a));
      if (signed[a] * signed[b] < 0) polygon.push(vertex(a, b));
    }
    for (let j = 1; j < polygon.length - 1; j++) builder.triangle(polygon[0], polygon[j], polygon[j + 1]);
  }
  return { builder, base: Float64Array.from(base), normal: Float64Array.from(normals), source: Float64Array.from(source) };
}

export interface DrapeOptions {
  /** Least distance from the skin, metres. */
  ease: number;
  /** Largest distance the cloth may stand off the skin when it bridges a hollow, metres. */
  bridge: number;
  /** Relaxation sweeps. More sweeps let the cloth span wider hollows. */
  iterations: number;
  /** Optional floor per welded skin point: the height of cloth worn underneath, metres. */
  under?: ReadonlyMap<string, number>;
  /** Pull toward a band's measured height (its third value) against the
   * membrane's tension; 0 leaves a pure membrane that settles on the floor
   * wherever the body is convex. */
  hold?: number;
  /** Smooth the height field over the skin instead of the cloth surface. A
   * measured garment already spans its hollows; relaxing its heights removes
   * noise without the membrane's pull toward the floor over a convex limb. */
  heightsOnly?: boolean;
}

export interface DrapeResult {
  /** Final height over the skin for every welded skin point, metres. */
  heights: Map<string, number>;
  /** Largest and mean height over all welded points, metres. */
  maxHeight: number;
  meanHeight: number;
}

/** Skin points shared by two pieces (a sleeve and its armhole) carry the same
 * bind position to well under a tenth of a millimetre. */
export const weldKey = (b: ArrayLike<number>, i: number) =>
  `${Math.round(b[i * 3] * 1e5)},${Math.round(b[i * 3 + 1] * 1e5)},${Math.round(b[i * 3 + 2] * 1e5)}`;

/**
 * Relax a garment into a taut membrane over the body.
 *
 * Each shell vertex moves only along its own skin normal and never closer to
 * the skin than its floor. A Laplacian sweep pulls the cloth toward the
 * average of its neighbours: over a convex shape that pulls inward and the
 * floor holds it, while over a hollow (between the pectorals, under the bust,
 * the small of the back, the waist) it lifts the cloth so it spans the hollow
 * instead of following it. Pieces of one garment are welded where they share
 * skin points, so a sleeve meets its torso without a step and the shading
 * normals agree across the join.
 *
 * `bandAt` may give a point its own height band (captured clothing supplies
 * measured heights); other points use `options.ease` up to `options.bridge`.
 */
export function drapeShell(pieces: ShellPiece[], options: DrapeOptions,
  bandAt?: (key: string) => readonly [number, number, number?] | undefined): DrapeResult {
  const ids = new Map<string, number>(), keys: string[] = [];
  const local = pieces.map(piece => {
    const count = piece.base.length / 3, map = new Int32Array(count);
    for (let i = 0; i < count; i++) {
      const key = weldKey(piece.base, i);
      let id = ids.get(key);
      if (id === undefined) { id = keys.push(key) - 1; ids.set(key, id); }
      map[i] = id;
    }
    return map;
  });
  const n = keys.length;
  const base = new Float64Array(n * 3), normal = new Float64Array(n * 3);
  pieces.forEach((piece, k) => local[k].forEach((id, i) => {
    for (let c = 0; c < 3; c++) { base[id * 3 + c] = piece.base[i * 3 + c]; normal[id * 3 + c] += piece.normal[i * 3 + c]; }
  }));
  for (let i = 0; i < n; i++) {
    const l = Math.hypot(normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]) || 1;
    for (let c = 0; c < 3; c++) normal[i * 3 + c] /= l;
  }
  const neighbours: Set<number>[] = Array.from({ length: n }, () => new Set());
  pieces.forEach((piece, k) => {
    const ix = piece.builder.indices, map = local[k];
    for (let t = 0; t < ix.length; t += 3) for (let j = 0; j < 3; j++) {
      const a = map[ix[t + j]], b = map[ix[t + (j + 1) % 3]];
      if (a !== b) { neighbours[a].add(b); neighbours[b].add(a); }
    }
  });
  const adjacency = neighbours.map(s => Int32Array.from(s));
  const floor = new Float64Array(n), ceiling = new Float64Array(n), rest = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    const band = bandAt?.(keys[i]);
    if (band?.[2] !== undefined) rest[i] = band[2];
    floor[i] = band ? band[0] : options.ease;
    const below = options.under?.get(keys[i]);
    if (below !== undefined) floor[i] = Math.max(floor[i], below + options.ease * 0.5);
    ceiling[i] = Math.max(floor[i], band ? band[1] : options.bridge);
  }
  // Projected successive over-relaxation, the usual solver for a membrane
  // held off an obstacle: update in place, overshoot by `omega`, then clamp
  // to the allowed band. Plain Jacobi sweeps need hundreds of passes before a
  // hollow a few vertices wide starts to fill.
  const hold = options.hold ?? 0;
  const height = Float64Array.from(floor, (f, i) => Number.isNaN(rest[i]) ? f : Math.min(ceiling[i], Math.max(f, rest[i])));
  const omega = 1.7;
  for (let sweep = 0; sweep < options.iterations; sweep++) {
    for (let i = 0; i < n; i++) {
      const around = adjacency[i];
      if (!around.length) continue;
      const nx = normal[i * 3], ny = normal[i * 3 + 1], nz = normal[i * 3 + 2];
      let lift = 0;
      if (options.heightsOnly) for (const j of around) lift += height[j];
      else for (const j of around) {
        lift += (base[j * 3] + normal[j * 3] * height[j] - base[i * 3]) * nx
          + (base[j * 3 + 1] + normal[j * 3 + 1] * height[j] - base[i * 3 + 1]) * ny
          + (base[j * 3 + 2] + normal[j * 3 + 2] * height[j] - base[i * 3 + 2]) * nz;
      }
      const target = hold && !Number.isNaN(rest[i])
        ? (lift / around.length + hold * rest[i]) / (1 + hold) : lift / around.length;
      height[i] = Math.min(ceiling[i], Math.max(floor[i], height[i] + omega * (target - height[i])));
    }
  }
  // Write positions back and shade with the cloth's own welded normals.
  const shade = new Float64Array(n * 3), a = new Vector3(), b = new Vector3(), c = new Vector3();
  const point = (id: number, out: Vector3) => out.set(
    base[id * 3] + normal[id * 3] * height[id],
    base[id * 3 + 1] + normal[id * 3 + 1] * height[id],
    base[id * 3 + 2] + normal[id * 3 + 2] * height[id]);
  pieces.forEach((piece, k) => {
    const map = local[k], positions = piece.builder.positions, ix = piece.builder.indices;
    map.forEach((id, i) => { point(id, a); positions[i * 3] = a.x; positions[i * 3 + 1] = a.y; positions[i * 3 + 2] = a.z; });
    for (let t = 0; t < ix.length; t += 3) {
      point(map[ix[t]], a); point(map[ix[t + 1]], b); point(map[ix[t + 2]], c);
      b.sub(a); c.sub(a); b.cross(c);
      for (let j = 0; j < 3; j++) {
        const id = map[ix[t + j]];
        shade[id * 3] += b.x; shade[id * 3 + 1] += b.y; shade[id * 3 + 2] += b.z;
      }
    }
  });
  pieces.forEach((piece, k) => {
    const out: number[] = [];
    for (const id of local[k]) {
      const l = Math.hypot(shade[id * 3], shade[id * 3 + 1], shade[id * 3 + 2]) || 1;
      out.push(shade[id * 3] / l, shade[id * 3 + 1] / l, shade[id * 3 + 2] / l);
    }
    piece.builder.shadingNormals = out;
  });
  const heights = new Map<string, number>();
  let maxHeight = 0, sum = 0;
  for (let i = 0; i < n; i++) { heights.set(keys[i], height[i]); maxHeight = Math.max(maxHeight, height[i]); sum += height[i]; }
  return { heights, maxHeight, meanHeight: n ? sum / n : 0 };
}

/** Shade the pieces with normals welded on shared positions, so a sleeve and
 * the body it is joined to meet without a lighting seam. */
export function weldShading(builders: MeshBuilder[]): void {
  const sums = new Map<string, Vector3>(), a = new Vector3(), b = new Vector3(), c = new Vector3();
  for (const builder of builders) {
    const p = builder.positions, ix = builder.indices;
    for (let t = 0; t < ix.length; t += 3) {
      a.fromArray(p, ix[t] * 3); b.fromArray(p, ix[t + 1] * 3).sub(a); c.fromArray(p, ix[t + 2] * 3).sub(a);
      b.cross(c);
      for (let j = 0; j < 3; j++) {
        const key = weldKey(p, ix[t + j]);
        const sum = sums.get(key);
        if (sum) sum.add(b); else sums.set(key, b.clone());
      }
    }
  }
  for (const builder of builders) {
    const out: number[] = [];
    for (let i = 0; i < builder.vertexCount; i++) {
      const n = sums.get(weldKey(builder.positions, i))?.clone().normalize() ?? new Vector3(0, 1, 0);
      out.push(n.x, n.y, n.z);
    }
    builder.shadingNormals = out;
  }
}

/** Cut lines for one limb tube: positive inside the sleeve or trouser leg. */
function limbCuts(anatomy: Anatomy, geom: BufferGeometry, side: 'L' | 'R', arm: boolean, short: boolean) {
  const positions = geom.getAttribute('position');
  const { sides, rings } = geom.userData.tubeGrid as { sides: number; rings: number };
  const start = arm ? anatomy.arms[side].shoulder : anatomy.legs[side].hip;
  const joint = arm ? anatomy.arms[side].elbow : anatomy.legs[side].knee;
  const end = arm ? anatomy.arms[side].wrist : anatomy.legs[side].ankle;
  const upper = joint.clone().sub(start);
  const lower = end.clone().sub(joint);
  const length = short ? upper.length() * (arm ? 0.56 : 0.82) : lower.length() * (arm ? 0.91 : 0.94);
  const axis = (short ? upper : lower).normalize(), origin = short ? start : joint;
  const center = new Vector3(), point = new Vector3();
  const cuts = Array.from({ length: rings }, (_, r) => {
    center.set(0, 0, 0);
    for (let j = 0; j < sides; j++) center.add(point.fromBufferAttribute(positions, r * sides + j));
    return length - center.divideScalar(sides).sub(origin).dot(axis);
  });
  return (i: number) => cuts[Math.floor(i / sides)];
}

export function buildFittedGarments(anatomy: Anatomy, boneIndex: ReadonlyMap<BoneId, number>,
  skin: Record<string, Mesh>, cageIndexCount: number): GarmentPart[] {
  const { params, height: h, hipY, waistY, neckBaseY } = anatomy;
  const top = params['outfit.top'], bottom = params['outfit.bottom'], loose = 1 - params['outfit.fit'];
  const shirtEase = h * (0.007 + 0.010 * loose), pantEase = h * (0.003 + 0.006 * loose);
  const bones: BoneId[] = [];
  for (const [id, i] of boneIndex) bones[i] = id;
  const torso = skin['body.torso'].geometry, pos = torso.getAttribute('position');
  const pieces: Record<'top' | 'bottom', { part: string; piece: ShellPiece }[]> = { top: [], bottom: [] };
  if (top !== 'none') {
    const tank = top === 'tank', collar = neckBaseY - h * (tank ? 0.023 : 0.001);
    const hem = hipY + h * 0.006;
    pieces.top.push({ part: 'top', piece: cutShell(torso, boneIndex, bones, i => {
      const y = pos.getY(i);
      const scoop = h * (tank ? 0.038 : 0.011) * Math.max(0, Math.min(1, pos.getZ(i) / (h * 0.060)));
      return Math.min(y - hem, collar - scoop - y);
    }, shirtEase, tank ? cageIndexCount : undefined) });
  }
  if (bottom !== 'none') {
    pieces.bottom.push({ part: 'bottom', piece: cutShell(torso, boneIndex, bones, i => waistY + h * 0.012 - pos.getY(i), pantEase) });
  }
  for (const side of ['L', 'R'] as const) {
    if (top !== 'none' && top !== 'tank') {
      const geom = skin[`body.arm.${side}`].geometry;
      pieces.top.push({ part: 'sleeve.' + side,
        piece: cutShell(geom, boneIndex, bones, limbCuts(anatomy, geom, side, true, top === 'tee'), shirtEase) });
    }
    if (bottom !== 'none') {
      const geom = skin[`body.leg.${side}`].geometry;
      pieces.bottom.push({ part: 'pant.' + side,
        piece: cutShell(geom, boneIndex, bones, limbCuts(anatomy, geom, side, false, bottom === 'shorts'), pantEase) });
    }
  }
  // Trousers first, so the shirt hangs over their waistband rather than through it.
  const lower = pieces.bottom.length
    ? drapeShell(pieces.bottom.map(p => p.piece), { ease: pantEase, bridge: h * (0.010 + 0.014 * loose), iterations: 40 })
    : undefined;
  if (pieces.top.length) drapeShell(pieces.top.map(p => p.piece),
    { ease: shirtEase, bridge: h * (0.018 + 0.030 * loose), iterations: 60, under: lower?.heights });
  const parts: GarmentPart[] = [];
  for (const garment of ['top', 'bottom'] as const) for (const { part, piece } of pieces[garment]) {
    parts.push({ name: 'outfit.' + part, part, material: garment, builder: piece.builder });
  }
  return parts;
}
