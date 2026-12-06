import {
  DEFAULT_PARAMS,
  PARAM_BY_ID,
  PORTRAIT_STANCE,
  type HumanParams,
  type PortraitStance,
} from '../../src/core';
import { bounds, image, sampleMask, type Pixels } from './images';
import { PART_ID, raster, type BodyRecipe, type Framing, type PartId, type Surface } from './surface';
import type { PNG } from 'pngjs';

export type BoundaryName = 'neckline' | 'belt' | 'hem' | 'sleeveEnd' | 'bootCuff';

export interface BoundaryMeasurement {
  name: BoundaryName;
  /** Boundary height in centimetres above the figure's lowest sole pixel (null if absent). */
  modelCmFromFloor: number | null;
  paintingCmFromFloor: number | null;
  /** Signed difference (model - painting) in cm: positive = model boundary sits higher than painting. */
  offsetCm: number | null;
  absOffsetCm: number | null;
  modelPixels: number;
  paintingPixels: number;
}

export interface BoundaryWidthMeasurement {
  name: 'hemWidth' | 'bootCuffWidth';
  modelCm: number | null;
  paintingCm: number | null;
  offsetCm: number | null;
}

export interface BoundHitFlag {
  handle: string;
  value: number;
  min: number;
  max: number;
  bound: 'min' | 'max';
}

export interface PartIoUEntry {
  part: string;
  partId: number;
  iou: number;
  modelPixels: number;
  paintingPixels: number;
}

export interface GarmentBoundaryReport {
  yaw: number;
  size: number;
  cmPerPx: number;
  silhouetteIoU: number;
  boundaries: BoundaryMeasurement[];
  widths: BoundaryWidthMeasurement[];
  partIoU: PartIoUEntry[];
  /** Weighted boundary alignment score in [0, 1] (1 = 0 cm error across all active boundaries). */
  boundaryScore: number;
  /** Any numeric parameter or stance handle that finished at its declared min or max bound. */
  atBoundHandles: BoundHitFlag[];
  /** Raw rasterized semantic part-ID buffers (model vs color-segmented painting) for optional visualization. */
  modelIds: Uint8Array;
  modelMask: Uint8Array;
  paintingIds: Uint8Array;
  paintingMask: Uint8Array;
}

export const STANCE_BOUNDS: Record<keyof PortraitStance, [number, number]> = {
  arms: [-24, 16],
  armsL: [-24, 16],
  armsR: [-24, 16],
  armPitch: [-25, 25],
  armPitchL: [-25, 25],
  armPitchR: [-25, 25],
  elbowFlex: [-60, 45],
  elbowFlexL: [-60, 45],
  elbowFlexR: [-60, 45],
  legs: [-10, 10],
  forearms: [-15, 15],
  forearmsL: [-15, 15],
  forearmsR: [-15, 15],
  palmFacing: [-24, 30],
  toeOut: [-5, 35],
  handCurl: [0, 0.5],
  fingerSpread: [0, 1],
};

type Rgb = [number, number, number];

function parseHexRgb(hex: string): Rgb {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return [128, 128, 128];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Perceptual redmean RGB distance (handles skin vs brown leather vs dark cloth cleanly). */
function colorDist(a: Rgb, b: Rgb): number {
  const rMean = 0.5 * (a[0] + b[0]);
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.sqrt((2 + rMean / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rMean) / 256) * db * db);
}

interface ColorPrototype {
  partId: PartId;
  name: string;
  shades: Rgb[];
  /** Expected normalized vertical band [vMin, vMax] from crown (0) to sole (1). */
  vMin: number;
  vMax: number;
  /** Penalty per unit outside [vMin, vMax]. */
  vPenalty: number;
}

function buildRecipePrototypes(params: HumanParams): ColorPrototype[] {
  const mkShades = (hex: string): Rgb[] => {
    const base = parseHexRgb(hex);
    const scale = (k: number): Rgb => [
      Math.min(255, Math.round(base[0] * k)),
      Math.min(255, Math.round(base[1] * k)),
      Math.min(255, Math.round(base[2] * k)),
    ];
    return [scale(0.68), base, scale(1.22)];
  };

  const protos: ColorPrototype[] = [
    {
      partId: PART_ID.body,
      name: 'skin',
      shades: mkShades(params['style.skinTone']),
      vMin: 0.02,
      vMax: 0.96,
      vPenalty: 40,
    },
  ];
  if (params['style.hairStyle'] !== 'bald') {
    protos.push({
      partId: PART_ID.hair,
      name: 'hair',
      shades: mkShades(params['style.hairColor']),
      vMin: 0.0,
      vMax: params['style.hairStyle'] === 'long' || params['style.hairStyle'] === 'braid' || params['style.hairStyle'] === 'twin-braids' ? 0.36 : 0.22,
      vPenalty: 420,
    });
  }
  if (params['outfit.top'] !== 'none') {
    protos.push({
      partId: PART_ID.top,
      name: 'top',
      shades: mkShades(params['outfit.topColor']),
      vMin: 0.14,
      vMax: params['outfit.top'] === 'robe' ? 0.94 : 0.72,
      vPenalty: 260,
    });
  }
  if (params['outfit.bottom'] !== 'none') {
    protos.push({
      partId: PART_ID.bottom,
      name: 'bottom',
      shades: mkShades(params['outfit.bottomColor']),
      vMin: 0.38,
      vMax: 0.96,
      vPenalty: 320,
    });
  }
  if (params['outfit.belt'] !== 'none') {
    protos.push({
      partId: PART_ID.belt,
      name: 'belt',
      shades: mkShades(params['outfit.accentColor']),
      vMin: 0.31,
      vMax: 0.54,
      vPenalty: 540,
    });
  }
  if (params['outfit.shoes'] !== 'barefoot') {
    protos.push({
      partId: PART_ID.shoeL,
      name: 'boots',
      shades: mkShades(params['outfit.shoeColor']),
      vMin: 0.62,
      vMax: 1.0,
      vPenalty: 460,
    });
  }
  if (params['outfit.cloak'] !== 'none') {
    protos.push({
      partId: PART_ID.outerwear,
      name: 'outerwear',
      shades: mkShades(params['outfit.cloakColor']),
      vMin: 0.14,
      vMax: params['outfit.cloak'] === 'long' ? 0.96 : 0.80,
      vPenalty: 220,
    });
  }
  if (params['outfit.armor'] !== 'none') {
    protos.push({
      partId: PART_ID.armor,
      name: 'armor',
      shades: mkShades(params['outfit.armorColor']),
      vMin: 0.16,
      vMax: 0.94,
      vPenalty: 160,
    });
  }
  return protos;
}

/** Segment a painting's foreground pixels into semantic part IDs using the recipe's own palette colors. */
export function segmentPaintingByRecipe(
  painting: Pixels,
  size: number,
  recipe: Pick<BodyRecipe, 'params'>,
  maskOverride?: Uint8Array,
): { mask: Uint8Array; ids: Uint8Array } {
  const params: HumanParams = { ...DEFAULT_PARAMS, ...recipe.params };
  const mask = maskOverride ?? sampleMask(painting, size);
  const box = bounds(mask, size);
  const figH = Math.max(1, box.bottom - box.top);
  const protos = buildRecipePrototypes(params);
  const raw = new Uint8Array(size * size);

  for (let y = 0; y < size; y++) {
    const sy = Math.min(painting.height - 1, Math.floor(((y + 0.5) * painting.height) / size));
    const vNorm = (y - box.top) / figH;
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      if (!mask[i]) continue;
      const sx = Math.min(painting.width - 1, Math.floor(((x + 0.5) * painting.width) / size));
      const pIdx = (sy * painting.width + sx) * 4;
      const pxRgb: Rgb = [painting.data[pIdx], painting.data[pIdx + 1], painting.data[pIdx + 2]];

      let bestId: PartId = PART_ID.body;
      let bestCost = Infinity;
      for (const proto of protos) {
        let cDist = Infinity;
        for (const shade of proto.shades) {
          const d = colorDist(pxRgb, shade);
          if (d < cDist) cDist = d;
        }
        const vOver = vNorm < proto.vMin ? proto.vMin - vNorm : vNorm > proto.vMax ? vNorm - proto.vMax : 0;
        const cost = cDist + vOver * proto.vPenalty;
        if (cost < bestCost) {
          bestCost = cost;
          bestId = proto.partId;
        }
      }
      raw[i] = bestId;
    }
  }

  // Single 3x3 majority filter pass over foreground pixels to suppress 1-px speckle
  const ids = new Uint8Array(raw);
  const counts = new Uint8Array(12);
  for (let y = 1; y < size - 1; y++) {
    for (let x = 1; x < size - 1; x++) {
      const i = y * size + x;
      if (!mask[i]) continue;
      counts.fill(0);
      let bestId = raw[i];
      let bestC = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const ni = (y + dy) * size + (x + dx);
          if (!mask[ni]) continue;
          const id = raw[ni];
          const c = ++counts[id];
          if (c > bestC) {
            bestC = c;
            bestId = id;
          }
        }
      }
      ids[i] = bestId;
    }
  }
  return { mask, ids };
}

function normalizePartId(id: number): PartId {
  if (id === PART_ID.handL || id === PART_ID.handR) return PART_ID.body;
  if (id === PART_ID.shoeR) return PART_ID.shoeL;
  return id as PartId;
}

function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const idx = Math.max(0, Math.min(sorted.length - 1, Math.round(p * (sorted.length - 1))));
  return sorted[idx];
}

interface ExtractedBoundaries {
  floorRow: number;
  lines: Record<BoundaryName, { row: number | null; pixels: number }>;
  hemWidthPx: number | null;
  bootCuffWidthPx: number | null;
}

function extractBoundaries(
  mask: Uint8Array,
  ids: Uint8Array,
  size: number,
  useSkirtForHem: boolean,
): ExtractedBoundaries {
  const box = bounds(mask, size);
  const figH = Math.max(1, box.bottom - box.top);
  const figW = Math.max(1, box.right - box.left);
  const cx = 0.5 * (box.left + box.right);
  const floorRow = box.bottom;

  const isTopLike = (id: number) => id === PART_ID.top || id === PART_ID.outerwear;
  const isHemPart = (id: number) => (useSkirtForHem ? id === PART_ID.bottom : id === PART_ID.top);
  const isBootLike = (id: number) => id === PART_ID.shoeL || id === PART_ID.shoeR;

  // Measure neckline across the central sternum/neck opening (not out at the high shoulder/collar sides).
  const neckXLo = Math.max(0, Math.floor(cx - 0.065 * figW));
  const neckXHi = Math.min(size - 1, Math.ceil(cx + 0.065 * figW));
  const hemXLo = Math.max(0, Math.floor(cx - 0.18 * figW));
  const hemXHi = Math.min(size - 1, Math.ceil(cx + 0.18 * figW));
  const sleeveInnerX = 0.27 * figW;

  const yNeckLo = Math.max(0, Math.floor(box.top + 0.12 * figH));
  const yNeckHi = Math.min(size - 1, Math.ceil(box.top + 0.36 * figH));
  const yBeltLo = Math.max(0, Math.floor(box.top + 0.30 * figH));
  const yBeltHi = Math.min(size - 1, Math.ceil(box.top + 0.55 * figH));
  const ySleeveLo = Math.max(0, Math.floor(box.top + 0.18 * figH));
  const ySleeveHi = Math.min(size - 1, Math.ceil(box.top + 0.62 * figH));
  const yCuffLo = Math.max(0, Math.floor(box.top + 0.58 * figH));

  const neckRowCounts = new Uint16Array(size);
  const hemRowCounts = new Uint16Array(size);
  const bootRowCounts = new Uint16Array(size);
  const beltRows: number[] = [];
  const sleeveColsL: number[] = [];
  const sleeveColsR: number[] = [];
  const neckCols: number[] = [];

  let neckPx = 0, beltPx = 0, hemPx = 0, sleevePx = 0, cuffPx = 0;

  for (let x = box.left; x <= box.right; x++) {
    let topNeckY = size;
    let botSleeveY = -1;

    for (let y = box.top; y <= box.bottom; y++) {
      const i = y * size + x;
      if (!mask[i]) continue;
      const id = ids[i];

      if (x >= neckXLo && x <= neckXHi && y >= yNeckLo && y <= yNeckHi && isTopLike(id)) {
        neckPx++;
        neckRowCounts[y]++;
        if (y < topNeckY) topNeckY = y;
      }
      if (x >= hemXLo && x <= hemXHi && y >= yBeltLo && y <= yBeltHi && id === PART_ID.belt) {
        beltPx++;
        beltRows.push(y);
      }
      if (x >= hemXLo && x <= hemXHi && isHemPart(id)) {
        hemPx++;
        hemRowCounts[y]++;
      }
      if (Math.abs(x - cx) >= sleeveInnerX && y >= ySleeveLo && y <= ySleeveHi && id === PART_ID.top) {
        sleevePx++;
        if (y > botSleeveY) botSleeveY = y;
      }
      if (y >= yCuffLo && isBootLike(id)) {
        cuffPx++;
        bootRowCounts[y]++;
      }
    }
    if (topNeckY < size) neckCols.push(topNeckY);
    if (botSleeveY >= 0) {
      if (x < cx) sleeveColsL.push(botSleeveY);
      else sleeveColsR.push(botSleeveY);
    }
  }

  // Row-supported boundary detection avoids single-pixel color-matching speckles.
  // Require majority coverage across the center neck opening so high collar sides don't mask a scooped front neckline.
  const minNeckSpan = Math.max(3, Math.round((neckXHi - neckXLo + 1) * 0.6));
  let neckRow: number | null = null;
  for (let y = yNeckLo; y <= yNeckHi; y++) {
    if (neckRowCounts[y] >= minNeckSpan) {
      neckRow = y;
      break;
    }
  }
  if (neckRow === null && neckCols.length >= 3) neckRow = percentile(neckCols, 0.5);

  const beltRow = beltRows.length >= 6 ? percentile(beltRows, 0.5) : null;

  const minHemSpan = Math.max(4, Math.round(0.08 * figW));
  let hemRow: number | null = null;
  for (let y = box.bottom; y >= box.top; y--) {
    if (hemRowCounts[y] >= minHemSpan) {
      hemRow = y;
      break;
    }
  }

  const slL = sleeveColsL.length >= 2 ? percentile(sleeveColsL, 0.85) : null;
  const slR = sleeveColsR.length >= 2 ? percentile(sleeveColsR, 0.85) : null;
  const sleeveRow = slL !== null && slR !== null ? 0.5 * (slL + slR) : slL ?? slR;

  const minBootSpan = Math.max(5, Math.round(0.08 * figW));
  let cuffRow: number | null = null;
  for (let y = yCuffLo; y <= box.bottom - 2; y++) {
    if (bootRowCounts[y] >= minBootSpan && bootRowCounts[y + 1] >= minBootSpan) {
      cuffRow = y;
      break;
    }
  }

  const spanNearRow = (row: number | null, pred: (id: number) => boolean): number | null => {
    if (row === null) return null;
    const r0 = Math.max(0, Math.round(row) - 3);
    const r1 = Math.min(size - 1, Math.round(row) + 2);
    let minX = size, maxX = -1;
    for (let y = r0; y <= r1; y++) {
      for (let x = box.left; x <= box.right; x++) {
        const i = y * size + x;
        if (mask[i] && pred(ids[i])) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }
    return maxX > minX ? maxX - minX + 1 : null;
  };

  return {
    floorRow,
    lines: {
      neckline: { row: neckRow, pixels: neckPx },
      belt: { row: beltRow, pixels: beltPx },
      hem: { row: hemRow, pixels: hemPx },
      sleeveEnd: { row: sleeveRow, pixels: sleevePx },
      bootCuff: { row: cuffRow, pixels: cuffPx },
    },
    hemWidthPx: spanNearRow(hemRow !== null ? hemRow - 2 : null, isHemPart),
    bootCuffWidthPx: spanNearRow(cuffRow !== null ? cuffRow + 4 : null, isBootLike),
  };
}

/** Flag any numeric parameter or stance angle that sits at its declared min or max bound
 * (skipping handles untouched at their factory default unless `includeDefaultAtBound` is true). */
export function findAtBoundHandles(
  recipe: Pick<BodyRecipe, 'params' | 'stance'>,
  includeDefaultAtBound = false,
): BoundHitFlag[] {
  const hits: BoundHitFlag[] = [];
  for (const [key, raw] of Object.entries(recipe.params)) {
    if (typeof raw !== 'number') continue;
    const def = PARAM_BY_ID.get(key as keyof HumanParams);
    if (!def || def.kind !== 'range') continue;
    const eps = Math.max(def.step * 0.25, 1e-4);
    if (!includeDefaultAtBound && Math.abs(raw - def.default) <= eps) continue;
    if (raw <= def.min + eps) {
      hits.push({ handle: key, value: Number(raw.toFixed(4)), min: def.min, max: def.max, bound: 'min' });
    } else if (raw >= def.max - eps) {
      hits.push({ handle: key, value: Number(raw.toFixed(4)), min: def.min, max: def.max, bound: 'max' });
    }
  }
  for (const [key, [min, max]] of Object.entries(STANCE_BOUNDS) as [keyof PortraitStance, [number, number]][]) {
    const val = recipe.stance[key];
    if (typeof val !== 'number') continue;
    const eps = 1e-3;
    const defVal = PORTRAIT_STANCE[key] ?? (key === 'fingerSpread' ? 1 : undefined);
    if (!includeDefaultAtBound && defVal !== undefined && Math.abs(val - defVal) <= eps) continue;
    if (val <= min + eps) {
      hits.push({ handle: `stance.${key}`, value: Number(val.toFixed(4)), min, max, bound: 'min' });
    } else if (val >= max - eps) {
      hits.push({ handle: `stance.${key}`, value: Number(val.toFixed(4)), min, max, bound: 'max' });
    }
  }
  return hits;
}

const PART_NAMES: Array<[PartId, string]> = [
  [PART_ID.body, 'skin'],
  [PART_ID.hair, 'hair'],
  [PART_ID.top, 'top'],
  [PART_ID.bottom, 'bottom'],
  [PART_ID.belt, 'belt'],
  [PART_ID.shoeL, 'boots'],
  [PART_ID.outerwear, 'outerwear'],
  [PART_ID.armor, 'armor'],
];

const PART_PALETTE: Record<number, Rgb> = {
  [PART_ID.body]: [216, 174, 144],
  [PART_ID.handL]: [238, 198, 166],
  [PART_ID.handR]: [232, 188, 156],
  [PART_ID.shoeL]: [152, 102, 68],
  [PART_ID.shoeR]: [134, 88, 58],
  [PART_ID.hair]: [86, 62, 50],
  [PART_ID.top]: [78, 152, 212],
  [PART_ID.bottom]: [88, 106, 142],
  [PART_ID.belt]: [228, 174, 68],
  [PART_ID.outerwear]: [192, 86, 92],
  [PART_ID.armor]: [176, 188, 204],
};

/** Render a crisp false-color part-ID PNG for visual inspection and contact sheets. */
export function renderPartIdImage(mask: Uint8Array, ids: Uint8Array, size: number): PNG {
  return image(size, size, (i) => (mask[i] ? (PART_PALETTE[ids[i]] ?? [200, 200, 200]) : [18, 22, 28]));
}

/**
 * Render a semantic part-ID raster of the posed surface and compare it against
 * the painting segmented by the recipe's own palette colors.
 * Reports neckline, belt, hem, sleeve-end and boot-cuff offsets in centimetres,
 * per-part IoU, a combined boundary score in [0, 1], and handles that finished at a bound.
 */
export function analyzeGarmentBoundaries(
  surface: Surface,
  framing: Framing,
  painting: Pixels,
  recipe: Pick<BodyRecipe, 'params' | 'stance'>,
  size = 256,
  yaw = 0,
  precomputedPainting?: { mask: Uint8Array; ids: Uint8Array },
): GarmentBoundaryReport {
  const params: HumanParams = { ...DEFAULT_PARAMS, ...recipe.params };
  const r = raster(surface, framing, yaw, size, false, undefined, true);
  const modelMask = r.mask;
  const modelIds = r.ids ?? new Uint8Array(size * size);
  const seg = precomputedPainting ?? segmentPaintingByRecipe(painting, size, recipe);
  const paintingMask = seg.mask;
  const paintingIds = seg.ids;

  const cmPerPx = (framing.orthoScale / size) * 100;
  const useSkirtForHem = params['outfit.bottom'] === 'skirt' && params['outfit.top'] !== 'robe';

  const mExt = extractBoundaries(modelMask, modelIds, size, useSkirtForHem);
  const pExt = extractBoundaries(paintingMask, paintingIds, size, useSkirtForHem);

  const round2 = (v: number) => Number(v.toFixed(2));
  const round4 = (v: number) => Number(v.toFixed(4));

  const names: BoundaryName[] = ['neckline', 'belt', 'hem', 'sleeveEnd', 'bootCuff'];
  const boundaries: BoundaryMeasurement[] = [];
  const scoreTerms: number[] = [];

  for (const name of names) {
    const m = mExt.lines[name];
    const p = pExt.lines[name];
    const mCm = m.row !== null ? round2((mExt.floorRow - m.row) * cmPerPx) : null;
    const pCm = p.row !== null ? round2((pExt.floorRow - p.row) * cmPerPx) : null;
    const offsetCm = mCm !== null && pCm !== null ? round2(mCm - pCm) : null;
    const absOffsetCm = offsetCm !== null ? round2(Math.abs(offsetCm)) : null;
    boundaries.push({
      name,
      modelCmFromFloor: mCm,
      paintingCmFromFloor: pCm,
      offsetCm,
      absOffsetCm,
      modelPixels: m.pixels,
      paintingPixels: p.pixels,
    });
    if (absOffsetCm !== null) {
      // Smooth exponential score: 0 cm -> 1.0, 5 cm -> 0.72, 15 cm -> 0.37
      scoreTerms.push(Math.exp(-absOffsetCm / 15));
    }
  }

  const makeWidth = (
    name: 'hemWidth' | 'bootCuffWidth',
    mPx: number | null,
    pPx: number | null,
  ): BoundaryWidthMeasurement => {
    const mCm = mPx !== null ? round2(mPx * cmPerPx) : null;
    const pCm = pPx !== null ? round2(pPx * cmPerPx) : null;
    const offsetCm = mCm !== null && pCm !== null ? round2(mCm - pCm) : null;
    if (offsetCm !== null) scoreTerms.push(Math.exp(-Math.abs(offsetCm) / 18));
    return { name, modelCm: mCm, paintingCm: pCm, offsetCm };
  };

  const widths: BoundaryWidthMeasurement[] = [
    makeWidth('hemWidth', mExt.hemWidthPx, pExt.hemWidthPx),
    makeWidth('bootCuffWidth', mExt.bootCuffWidthPx, pExt.bootCuffWidthPx),
  ];

  // Silhouette & per-part IoU
  let silInter = 0, silUnion = 0;
  const partInter = new Map<PartId, number>();
  const partUnion = new Map<PartId, number>();
  const partModel = new Map<PartId, number>();
  const partPaint = new Map<PartId, number>();

  for (let i = 0; i < size * size; i++) {
    const mm = modelMask[i];
    const pm = paintingMask[i];
    if (mm && pm) silInter++;
    if (mm || pm) silUnion++;
    const mid = mm ? normalizePartId(modelIds[i]) : -1;
    const pid = pm ? normalizePartId(paintingIds[i]) : -1;
    if (mid >= 0) partModel.set(mid as PartId, (partModel.get(mid as PartId) ?? 0) + 1);
    if (pid >= 0) partPaint.set(pid as PartId, (partPaint.get(pid as PartId) ?? 0) + 1);
    if (mid >= 0 && mid === pid) {
      partInter.set(mid as PartId, (partInter.get(mid as PartId) ?? 0) + 1);
      partUnion.set(mid as PartId, (partUnion.get(mid as PartId) ?? 0) + 1);
    } else {
      if (mid >= 0) partUnion.set(mid as PartId, (partUnion.get(mid as PartId) ?? 0) + 1);
      if (pid >= 0) partUnion.set(pid as PartId, (partUnion.get(pid as PartId) ?? 0) + 1);
    }
  }

  const partIoU: PartIoUEntry[] = [];
  for (const [pid, label] of PART_NAMES) {
    const mp = partModel.get(pid) ?? 0;
    const pp = partPaint.get(pid) ?? 0;
    if (mp < 8 && pp < 8) continue;
    const u = partUnion.get(pid) ?? 0;
    const inter = partInter.get(pid) ?? 0;
    partIoU.push({
      part: label,
      partId: pid,
      iou: u ? round4(inter / u) : 0,
      modelPixels: mp,
      paintingPixels: pp,
    });
  }

  const boundaryScore = scoreTerms.length
    ? round4(scoreTerms.reduce((a, b) => a + b, 0) / scoreTerms.length)
    : 0;

  return {
    yaw,
    size,
    cmPerPx: round4(cmPerPx),
    silhouetteIoU: silUnion ? round4(silInter / silUnion) : 0,
    boundaries,
    widths,
    partIoU,
    boundaryScore,
    atBoundHandles: findAtBoundHandles({
      params: { ...recipe.params },
      stance: { ...PORTRAIT_STANCE, ...recipe.stance },
    }),
    modelIds,
    modelMask,
    paintingIds,
    paintingMask,
  };
}
