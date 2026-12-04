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

export function sampleMask(im: Pixels, size: number) {
  const mask = new Uint8Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const sx = Math.floor((x + 0.5) * im.width / size), sy = Math.floor((y + 0.5) * im.height / size);
    mask[y * size + x] = Number(isSubject(im, sy * im.width + sx));
  }
  return mask;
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
