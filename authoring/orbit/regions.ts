// Registered regional intersection/union follows img2threejs' compare_region_passes.
// Portrait windows and scanline residuals are specific to this factory. See NOTICE.
import { bounds, type Pixels } from './images';

export interface Window {
  id: string;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  paintMask?: Uint8Array;
  meshId?: number;
}
export interface RegionReading {
  id: string;
  iou: number;
  rowEdgeErrorPx: number | null;
  sharedRows: number;
  basis: 'visible skin and mesh ID' | 'silhouette window';
  /** Displacement from mesh to painting, in the evaluation canvas (Y down). */
  dxPx: number | null;
  dyPx: number | null;
  referenceCenter: [number, number];
  meshCenter: [number, number] | null;
}
const round = (v: number) => Number(v.toFixed(4));

function runs(mask: Uint8Array, n: number, y: number, gap: number) {
  const row: [number, number][] = [];
  for (let x = 0; x < n; x++)
    if (mask[y * n + x]) {
      const last = row.at(-1);
      if (last && x - last[1] <= gap + 1) last[1] = x;
      else row.push([x, x]);
    }
  return row;
}

/** Define windows ONCE from the painting. An isolated hand can be identified
 * beside the pelvis. A profile that hides the hand supplies no hand score. */
export function portraitWindows(mask: Uint8Array, n: number, yaw: number, boots: boolean, painting?: Pixels): Window[] {
  const b = bounds(mask, n),
    h = b.bottom - b.top + 1,
    w = b.right - b.left + 1;
  if (!b.count) return [];
  const cx = (b.left + b.right) / 2;
  const row = (fraction: number) => Math.round(b.top + h * fraction);
  const viewsBothSides = Math.abs(Math.cos((yaw * Math.PI) / 180)) > 0.45;
  const regions: Window[] = [];
  const add = (id: string, x0: number, x1: number, y0: number, y1: number) =>
    regions.push({
      id,
      x0: Math.max(0, Math.floor(x0)),
      x1: Math.min(n - 1, Math.ceil(x1)),
      y0: Math.max(0, Math.floor(y0)),
      y1: Math.min(n - 1, Math.ceil(y1)),
    });
  if (viewsBothSides)
    for (const side of [-1, 1]) {
      let left = n,
        right = -1,
        top = n,
        bottom = -1,
        seen = 0;
      for (let y = row(0.5); y <= Math.min(n - 1, row(0.615)); y++) {
        const pieces = runs(mask, n, y, Math.round(0.005 * h));
        if (pieces.length < 2) continue;
        const [a, z] = pieces[side < 0 ? 0 : pieces.length - 1];
        if (side * ((a + z) / 2 - cx) < 0.25 * w || z - a > w * 0.24) continue;
        left = Math.min(left, a);
        right = Math.max(right, z);
        top = Math.min(top, y);
        bottom = y;
        seen++;
      }
      if (seen >= h * 0.035) {
        const pad = 0.019 * h;
        add('hand.' + (side < 0 ? 'image-left' : 'image-right'), left - pad, right + pad, top - pad, bottom + pad);
        const box = regions.at(-1)!;
        if (painting) {
          const observed = visibleHand(painting, mask, n, box, top, bottom);
          if (observed) {
            box.paintMask = observed;
            box.meshId = side * Math.cos((yaw * Math.PI) / 180) > 0 ? 1 : 2;
          }
        }
      }
    }
  // If perspective closes the gap between the two ankles, measure the visible
  // footwear jointly. Dividing a single profile at the centre invents a second foot.
  const footRow = Math.min(b.bottom, row(0.94));
  const split = viewsBothSides && runs(mask, n, footRow, 1).length >= 2;
  for (const side of split ? [-1, 1] : [0]) {
    const x0 = side === 1 ? Math.floor(cx) + 1 : Math.max(0, Math.floor(b.left - 0.02 * h));
    const x1 = side === -1 ? Math.floor(cx) : Math.min(n - 1, Math.ceil(b.right + 0.02 * h));
    const tag = side === 0 ? 'visible' : side < 0 ? 'image-left' : 'image-right';
    add('foot.' + tag, x0, x1, row(0.86), b.bottom + h * 0.018);
    if (!boots) continue;
    const widths = new Float32Array(n);
    for (let y = Math.max(0, row(0.58)); y <= Math.min(n - 1, row(0.91)); y++) {
      for (let x = x0; x <= x1; x++) widths[y] += mask[y * n + x];
    }
    let best = 0,
      hem = 0;
    const k = Math.max(1, Math.round(h * 0.012));
    for (let y = row(0.64); y <= row(0.84); y++) {
      let drop = 0;
      for (let j = 1; j <= k; j++) drop += (widths[y - j] - widths[y + j]) / k;
      if (drop > best) {
        best = drop;
        hem = y;
      }
    }
    if (best >= Math.max(1, 0.006 * h)) add('cuff.' + tag, x0, x1, hem - h * 0.08, hem + h * 0.045);
  }
  return regions;
}

/** Learn skin chromaticity from the distal portion of the isolated hand in
 * this painting. Ambiguous skin/sleeve colours fall back to the silhouette. */
function visibleHand(im: Pixels, mask: Uint8Array, n: number, box: Window, top: number, bottom: number) {
  const chroma = (x: number, y: number) => {
    const j = 4 * (Math.floor(((y + 0.5) * im.height) / n) * im.width + Math.floor(((x + 0.5) * im.width) / n));
    const r = im.data[j],
      g = im.data[j + 1],
      b = im.data[j + 2],
      sum = Math.max(1, r + g + b);
    return [r / sum, g / sum];
  };
  const samples: number[][] = [];
  for (let y = Math.ceil(top + 0.48 * (bottom - top)); y <= bottom; y++)
    for (let x = box.x0; x <= box.x1; x++) {
      if (mask[y * n + x] && mask[y * n + x - 1] && mask[y * n + x + 1]) samples.push(chroma(x, y));
    }
  if (samples.length < 4) return;
  const quantile = (a: number[], q: number) => a.sort((x, y) => x - y)[Math.floor((a.length - 1) * q)];
  const red = quantile(
      samples.map((c) => c[0]),
      0.5,
    ),
    green = quantile(
      samples.map((c) => c[1]),
      0.5,
    );
  const distance = (c: number[]) => Math.hypot(c[0] - red, c[1] - green);
  const radius = Math.max(0.044, Math.min(0.095, quantile(samples.map(distance), 0.85) + 0.018));
  const selected = new Uint8Array(mask.length);
  let skin = 0,
    total = 0;
  for (let y = box.y0; y <= box.y1; y++)
    for (let x = box.x0; x <= box.x1; x++) {
      const i = y * n + x;
      if (!mask[i]) continue;
      total++;
      if (distance(chroma(x, y)) <= radius) {
        selected[i] = 1;
        skin++;
      }
    }
  if (skin >= 8 && skin > total * 0.2 && skin < total * 0.95) return selected;
}

export function readRegions(
  pred: Uint8Array,
  truth: Uint8Array,
  n: number,
  windows: Window[],
  ids?: Uint8Array,
): RegionReading[] {
  return windows.map((box) => {
    let both = 0,
      either = 0,
      na = 0,
      nb = 0,
      ax = 0,
      ay = 0,
      bx = 0,
      by = 0,
      edges = 0,
      rows = 0;
    for (let y = box.y0; y <= box.y1; y++) {
      let al = n,
        ar = -1,
        bl = n,
        br = -1;
      for (let x = box.x0; x <= box.x1; x++) {
        const i = y * n + x,
          a = box.paintMask && ids ? box.paintMask[i] : truth[i];
        const b = box.paintMask && ids ? Number(ids[i] === box.meshId) : pred[i];
        both += a & b;
        either += a | b;
        if (a) {
          na++;
          ax += x;
          ay += y;
          al = Math.min(al, x);
          ar = x;
        }
        if (b) {
          nb++;
          bx += x;
          by += y;
          bl = Math.min(bl, x);
          br = x;
        }
      }
      if (ar >= 0 && br >= 0) {
        edges += (Math.abs(al - bl) + Math.abs(ar - br)) / 2;
        rows++;
      }
    }
    const ra: [number, number] = [ax / Math.max(1, na), ay / Math.max(1, na)];
    const rb: [number, number] | null = nb ? [bx / nb, by / nb] : null;
    return {
      id: box.id,
      basis: box.paintMask && ids ? 'visible skin and mesh ID' : 'silhouette window',
      iou: round(either ? both / either : 0),
      rowEdgeErrorPx: rows ? round(edges / rows) : null,
      sharedRows: rows,
      dxPx: rb ? round(ra[0] - rb[0]) : null,
      dyPx: rb ? round(ra[1] - rb[1]) : null,
      referenceCenter: ra,
      meshCenter: rb,
    };
  });
}
