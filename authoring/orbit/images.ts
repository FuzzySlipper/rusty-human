import { readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import type { Raster } from './surface';

export interface Pixels { width: number; height: number; data: Buffer }
export const readPixels = (path: string): Pixels => PNG.sync.read(readFileSync(path));
export function image(width: number, height: number, pixel: (i: number) => ArrayLike<number>): PNG {
  const out = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    const c = pixel(i);
    out.data[i * 4] = c[0]; out.data[i * 4 + 1] = c[1]; out.data[i * 4 + 2] = c[2]; out.data[i * 4 + 3] = c[3] ?? 255;
  }
  return out;
}
export const writePixels = (path: string, pixels: PNG) => writeFileSync(path, PNG.sync.write(pixels));
export const GREEN = [0, 220, 0] as const;
export function isSubject(im: Pixels, i: number) {
  const j = i * 4, r = im.data[j], g = im.data[j + 1], b = im.data[j + 2];
  return im.data[j + 3] >= 128 && !(g > 65 && g - r > 42 && g - b > 35 && g > 1.3 * Math.max(r, b));
}
export function cutout(im: Pixels) {
  const out = new PNG({ width: im.width, height: im.height });
  for (let i = 0; i < im.width * im.height; i++) if (isSubject(im, i)) {
    im.data.copy(out.data, i * 4, i * 4, i * 4 + 4);
  }
  return out;
}

/** Pad a non-square portrait image symmetrically with its corner backdrop color to a square canvas (preserving aspect ratio). */
export function padToSquare(im: Pixels): Pixels {
  if (im.width === im.height) return im;
  const side = Math.max(im.width, im.height);
  const bg = [im.data[0], im.data[1], im.data[2], im.data[3]];
  const ox = Math.floor((side - im.width) / 2);
  const oy = Math.floor((side - im.height) / 2);
  const data = Buffer.alloc(side * side * 4);
  for (let i = 0; i < side * side; i++) {
    data[i * 4] = bg[0];
    data[i * 4 + 1] = bg[1];
    data[i * 4 + 2] = bg[2];
    data[i * 4 + 3] = bg[3];
  }
  for (let y = 0; y < im.height; y++) {
    const srcOff = y * im.width * 4;
    const dstOff = ((y + oy) * side + ox) * 4;
    im.data.copy(data, dstOff, srcOff, srcOff + im.width * 4);
  }
  return { width: side, height: side, data };
}

export function sampleMask(im: Pixels, size: number) {
  const mask = new Uint8Array(size * size);
  const sampled = new Uint8Array(size * size * 3);
  let fgCount = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = Math.floor((x + 0.5) * im.width / size), sy = Math.floor((y + 0.5) * im.height / size);
    const idx = sy * im.width + sx;
    const ok = Number(isSubject(im, idx));
    mask[y * size + x] = ok;
    fgCount += ok;
    const o = (y * size + x) * 3;
    sampled[o] = im.data[idx * 4];
    sampled[o + 1] = im.data[idx * 4 + 1];
    sampled[o + 2] = im.data[idx * 4 + 2];
  }
  // If alpha or green-screen already isolated the figure (< 94% foreground), keep exact legacy behavior.
  if (fgCount < size * size * 0.94) return mask;

  // Opaque solid-backdrop painting fallback: flood-fill background from border pixels using 4-corner RGB prototypes.
  const corners: Array<[number, number, number]> = [
    [0, 0],
    [size - 1, 0],
    [0, size - 1],
    [size - 1, size - 1],
  ].map(([cx, cy]) => {
    const o = (cy * size + cx) * 3;
    return [sampled[o], sampled[o + 1], sampled[o + 2]] as [number, number, number];
  });
  const bgDistSq = 22 * 22;
  const isBgColor = (i: number): boolean => {
    const o = i * 3;
    const r = sampled[o], g = sampled[o + 1], b = sampled[o + 2];
    for (const [cr, cg, cb] of corners) {
      const dr = r - cr, dg = g - cg, db = b - cb;
      if (dr * dr + dg * dg + db * db <= bgDistSq) return true;
    }
    return false;
  };
  const bg = new Uint8Array(size * size);
  const queue = new Int32Array(size * size);
  let qHead = 0, qTail = 0;
  const push = (i: number) => {
    if (bg[i] || !isBgColor(i)) return;
    bg[i] = 1;
    queue[qTail++] = i;
  };
  for (let x = 0; x < size; x++) {
    push(x);
    push((size - 1) * size + x);
  }
  for (let y = 1; y < size - 1; y++) {
    push(y * size);
    push(y * size + size - 1);
  }
  while (qHead < qTail) {
    const cur = queue[qHead++];
    const cx = cur % size, cy = (cur - cx) / size;
    if (cx > 0) push(cur - 1);
    if (cx + 1 < size) push(cur + 1);
    if (cy > 0) push(cur - size);
    if (cy + 1 < size) push(cur + size);
  }
  let floodFg = 0;
  for (let i = 0; i < size * size; i++) {
    mask[i] = bg[i] ? 0 : 1;
    floodFg += mask[i];
  }
  return floodFg > 0 ? mask : new Uint8Array(size * size).fill(1);
}
export function bounds(mask: Uint8Array, width: number) {
  let left = width, right = -1, top = mask.length / width, bottom = -1, count = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) {
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); count++;
  }
  return { left, right, top, bottom, count };
}
export function hasFigure(im: Pixels, size = 112) {
  const box = bounds(sampleMask(im, size), size);
  return box.count > size * size * 0.025 && box.count < size * size * 0.8 && box.bottom - box.top > size * 0.35;
}

/** Match the initial drawing to the pose-guide canvas by stature and centre.
 * Record that single similarity transform. Orbit views use their actual cameras. */
export function registerFront(drawing: Pixels, guide: Pixels) {
  const extent = (im: Pixels) => bounds(Uint8Array.from({ length: im.width * im.height }, (_, i) => +isSubject(im, i)), im.width);
  const a = extent(drawing), b = extent(guide);
  if (a.bottom <= a.top || b.bottom <= b.top) return { pixels: drawing, transform: null };
  const scale = (b.bottom - b.top) / (a.bottom - a.top);
  const dx = (b.left + b.right - scale * (a.left + a.right)) / 2, dy = b.bottom - scale * a.bottom;
  const pixels = image(guide.width, guide.height, i => {
    const x = Math.round((i % guide.width - dx) / scale), y = Math.round((Math.floor(i / guide.width) - dy) / scale);
    if (x < 0 || x >= drawing.width || y < 0 || y >= drawing.height) return GREEN;
    const j = 4 * (y * drawing.width + x);
    return [drawing.data[j], drawing.data[j + 1], drawing.data[j + 2], drawing.data[j + 3]];
  });
  return { pixels, transform: { scale, dx, dy } };
}

export function guideImages(r: Raster, size: number) {
  const clay = image(size, size, i => r.mask[i] ? [r.shade[i], r.shade[i], r.shade[i]] : GREEN);
  const depth = image(size, size, i => {
    const value = r.mask[i] ? Math.round(40 + 215 * Math.min(1, Math.max(0, (r.depth[i] + 0.45) / 0.9))) : 0;
    return [value, value, value];
  });
  return { clay, depth };
}
export function overlap(pred: Uint8Array, truth: Uint8Array, begin = 0, end = truth.length) {
  let both = 0, either = 0;
  for (let i = begin; i < end; i++) { both += pred[i] & truth[i]; either += pred[i] | truth[i]; }
  return either ? both / either : 0;
}
export function overlay(pred: Uint8Array, truth: Uint8Array, size: number) {
  return image(size, size, i => pred[i] && truth[i] ? [208, 210, 200] : pred[i] ? [56, 176, 205] : truth[i] ? [230, 148, 75] : [27, 34, 42]);
}
