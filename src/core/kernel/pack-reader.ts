import { unzlibSync } from 'fflate';
import meshJson from './data/mpfb-mesh.json';
import proxyLowJson from './data/mpfb-proxy-low.json';
import macroJson from './data/mpfb-targets-macro.json';
import detailJson from './data/mpfb-targets-detail.json';
import skelJson from './data/mpfb-skeleton.json';

export interface EyeAnchorSpec {
  center: [number, number, number];
  radius: number;
  anchors: number[];
  offset: [number, number, number];
}

export interface UnpackedMeshPack {
  skinVerts: number;
  renderVerts: number;
  triangles: number;
  base: Float32Array;
  uvMap: Uint16Array;
  uv: Float32Array;
  tri: Uint16Array;
  skinTri: Uint16Array;
  regions: Uint8Array;
  eyeL: EyeAnchorSpec;
  eyeR: EyeAnchorSpec;
  landmarks: Record<string, number[]>;
}

export interface TargetSlice {
  offset: number;
  count: number;
}

export interface UnpackedTargetBank {
  unit: number;
  idx: Uint16Array;
  d: Int16Array;
  targets: ReadonlyMap<string, TargetSlice>;
}

export interface RawBoneSpec {
  name: string;
  parent: number;
  kind: 'main' | 'twist' | 'helper';
  /** Column-major 4x4 world rest matrix in glTF frame (metres, 0.01 scale on 3x3). */
  world: number[];
}

export interface TwistRuleEntry {
  kind: 'root' | 'wrist' | 'ankle';
  other: string;
  a0: number;
  shares: [number, number];
  A: number[][];
  B: number[][];
  Bl?: number[][];
  p?: number[];
}

export interface HelperRuleEntry {
  name: string;
  parent: string;
  drivers: [string, string][];
  A: number[][];
}

export interface RulesBoneEntry {
  name: string;
  parent: string | null;
  kind: 'main' | 'twist' | 'helper';
  /** Row-major 4x4 rest matrix in rules frame (+X front, +Y left, +Z up, 0.01 scale). */
  rest: number[][];
}

export interface SkeletonRulesSpec {
  bones: RulesBoneEntry[];
  twist_rule: Record<string, TwistRuleEntry>;
  helpers: HelperRuleEntry[];
  tscale: number;
  reference_height_m: number;
}

export interface UnpackedLowProxyVariant {
  id: string;
  skinVerts: number;
  renderVerts: number;
  triangles: number;
  xScale: [number, number, number];
  yScale: [number, number, number];
  zScale: [number, number, number];
  uvMap: Uint16Array;
  uv: Float32Array;
  tri: Uint16Array;
  skinTri: Uint16Array;
  srcV: Uint16Array;
  srcW: Float32Array;
  offset: Float32Array;
  regions: Uint8Array;
}

export interface UnpackedLowProxyPack {
  male: UnpackedLowProxyVariant;
  female: UnpackedLowProxyVariant;
}

export interface UnpackedSkeletonPack {
  bones: RawBoneSpec[];
  k: number;
  idx: Uint16Array;
  w: Float32Array;
  points: Float32Array;
  breastL: Array<[number, number]>;
  breastR: Array<[number, number]>;
  rules: SkeletonRulesSpec;
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function unpack<T extends ArrayBufferView>(
  b64: string,
  Ctor: new (buffer: ArrayBuffer, byteOffset: number, length: number) => T,
  bytesPerElement: number,
): T {
  const raw = unzlibSync(decodeBase64(b64));
  // Ensure aligned ArrayBuffer copy for TypedArrays > 1 byte
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  return new Ctor(copy.buffer, 0, copy.byteLength / bytesPerElement);
}

let cachedMesh: UnpackedMeshPack | null = null;
let cachedLowProxy: UnpackedLowProxyPack | null = null;
let cachedMacro: UnpackedTargetBank | null = null;
let cachedDetail: UnpackedTargetBank | null = null;
let cachedSkeleton: UnpackedSkeletonPack | null = null;

export function loadMpfbMesh(): UnpackedMeshPack {
  if (cachedMesh) return cachedMesh;
  cachedMesh = {
    skinVerts: meshJson.skinVerts,
    renderVerts: meshJson.renderVerts,
    triangles: meshJson.triangles,
    base: unpack(meshJson.base, Float32Array, 4),
    uvMap: unpack(meshJson.uvMap, Uint16Array, 2),
    uv: unpack(meshJson.uv, Float32Array, 4),
    tri: unpack(meshJson.tri, Uint16Array, 2),
    skinTri: unpack(meshJson.skinTri, Uint16Array, 2),
    regions: unpack(meshJson.regions, Uint8Array, 1),
    eyeL: meshJson.eyeL as EyeAnchorSpec,
    eyeR: meshJson.eyeR as EyeAnchorSpec,
    landmarks: meshJson.landmarks as Record<string, number[]>,
  };
  return cachedMesh;
}

function unpackBank(json: {
  unit: number;
  targets: (string | number)[][];
  idx: string;
  d: string;
}): UnpackedTargetBank {
  const idx = unpack(json.idx, Uint16Array, 2);
  const d = unpack(json.d, Int16Array, 2);
  const targets = new Map<string, TargetSlice>();
  let offset = 0;
  for (const entry of json.targets) {
    const name = String(entry[0]);
    const count = Number(entry[1]);
    targets.set(name, { offset, count });
    offset += count;
  }
  return { unit: json.unit, idx, d, targets };
}

export function loadMpfbMacroTargets(): UnpackedTargetBank {
  if (!cachedMacro) cachedMacro = unpackBank(macroJson);
  return cachedMacro;
}

export function loadMpfbDetailTargets(): UnpackedTargetBank {
  if (!cachedDetail) cachedDetail = unpackBank(detailJson);
  return cachedDetail;
}

export function loadMpfbSkeleton(): UnpackedSkeletonPack {
  if (cachedSkeleton) return cachedSkeleton;
  const idx8 = unpack(skelJson.idx, Uint8Array, 1);
  const w16 = unpack(skelJson.w, Uint16Array, 2);
  const w = new Float32Array(w16.length);
  for (let i = 0; i < w16.length; i++) w[i] = w16[i] / 65535;
  cachedSkeleton = {
    bones: skelJson.bones as RawBoneSpec[],
    k: skelJson.k,
    idx: Uint16Array.from(idx8),
    w,
    points: unpack(skelJson.points, Float32Array, 4),
    breastL: skelJson.breastL as Array<[number, number]>,
    breastR: skelJson.breastR as Array<[number, number]>,
    rules: skelJson.rules as unknown as SkeletonRulesSpec,
  };
  return cachedSkeleton;
}

function unpackLowProxyVariant(raw: (typeof proxyLowJson)['variants']['male']): UnpackedLowProxyVariant {
  return {
    id: raw.id,
    skinVerts: raw.skinVerts,
    renderVerts: raw.renderVerts,
    triangles: raw.triangles,
    xScale: raw.xScale as [number, number, number],
    yScale: raw.yScale as [number, number, number],
    zScale: raw.zScale as [number, number, number],
    uvMap: unpack(raw.uvMap, Uint16Array, 2),
    uv: unpack(raw.uv, Float32Array, 4),
    tri: unpack(raw.tri, Uint16Array, 2),
    skinTri: unpack(raw.skinTri, Uint16Array, 2),
    srcV: unpack(raw.srcV, Uint16Array, 2),
    srcW: unpack(raw.srcW, Float32Array, 4),
    offset: unpack(raw.offset, Float32Array, 4),
    regions: unpack(raw.regions, Uint8Array, 1),
  };
}

export function loadMpfbLowProxy(): UnpackedLowProxyPack {
  if (cachedLowProxy) return cachedLowProxy;
  cachedLowProxy = {
    male: unpackLowProxyVariant(proxyLowJson.variants.male),
    female: unpackLowProxyVariant(proxyLowJson.variants.female),
  };
  return cachedLowProxy;
}
