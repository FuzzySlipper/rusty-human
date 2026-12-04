// Surface-space adaptation of img2threejs visual-hull carving. See NOTICE.
import { MathUtils, Vector3 } from 'three';
import type { HumanModel, WigSurface } from '../../src/core';
import { sampleHeadSurface } from '../../src/core/mesh/head';
import { bounds, hasFigure, image, overlap, sampleMask, type Pixels } from './images';
import type { InputView } from './fit';
import { camera, raster, snapshot, type Framing } from './surface';

const N = 384,
  columns = 56,
  rows = 22;
const median = (a: number[]) => a.slice().sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
type Ink = [number, number, number];
function ink(im: Pixels, x: number, y: number): Ink {
  const j = 4 * (Math.floor(((y + 0.5) * im.height) / N) * im.width + Math.floor(((x + 0.5) * im.width) / N));
  const r = im.data[j],
    g = im.data[j + 1],
    b = im.data[j + 2],
    sum = Math.max(1, r + g + b);
  return [r / sum, g / sum, Math.log(16 + 0.21 * r + 0.72 * g + 0.07 * b)];
}
const distance = (a: Ink, b: Ink) => Math.hypot(a[0] - b[0], a[1] - b[1], 0.12 * (a[2] - b[2]));
const typical = (s: Ink[]): Ink => [median(s.map((c) => c[0])), median(s.map((c) => c[1])), median(s.map((c) => c[2]))];
function headPixels(im: Pixels) {
  const fg = sampleMask(im, N),
    b = bounds(fg, N),
    h = b.bottom - b.top + 1,
    xs: number[] = [];
  for (let y = b.top; y < b.top + 0.07 * h; y++) for (let x = b.left; x <= b.right; x++) if (fg[y * N + x]) xs.push(x);
  const cx = median(xs);
  const strip = (low: number, high: number, half: number) => {
    const samples: Ink[] = [];
    for (let y = Math.ceil(b.top + low * h); y <= Math.floor(b.top + high * h); y++)
      for (let x = Math.ceil(cx - half * h); x <= cx + half * h; x++) if (fg[y * N + x]) samples.push(ink(im, x, y));
    return samples;
  };
  return { fg, b, h, cx, crown: strip(0.005, 0.023, 0.03), face: strip(0.079, 0.118, 0.018) };
}

/** Approximate Euclidean pixel distances, positive inside the observed mask. */
function distanceField(mask: Uint8Array) {
  const d = Float32Array.from(mask, (v, i) => {
    const x = i % N,
      y = Math.floor(i / N);
    return (x && mask[i - 1] !== v) ||
      (x < N - 1 && mask[i + 1] !== v) ||
      (y && mask[i - N] !== v) ||
      (y < N - 1 && mask[i + N] !== v)
      ? 0.5
      : N;
  });
  for (const sign of [1, -1])
    for (let k = 0; k < d.length; k++) {
      const i = sign === 1 ? k : d.length - 1 - k,
        x = i % N,
        hasX = sign === 1 ? x > 0 : x < N - 1,
        j = i - sign * N;
      if (hasX) d[i] = Math.min(d[i], d[i - sign] + 1);
      if (j >= 0 && j < d.length) {
        d[i] = Math.min(d[i], d[j] + 1);
        if (hasX) d[i] = Math.min(d[i], d[j - sign] + Math.SQRT2);
        if (sign === 1 ? x < N - 1 : x > 0) d[i] = Math.min(d[i], d[j + sign] + Math.SQRT2);
      }
    }
  return d.map((v, i) => (mask[i] ? v : -v));
}
function observation(v: InputView, framing: Framing, skin: Ink) {
  const { fg, b, h, cx, crown } = headPixels(v.image),
    hair = new Uint8Array(N * N),
    pigment = typical(crown);
  const spread = median(crown.map((c) => distance(c, pigment)));
  const chroma = (a: Ink, b: Ink) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  // Where hue separates hair from face, a bright specular forehead remains skin.
  const separatesByHue = chroma(pigment, skin) > 0.025;
  const materialDistance = separatesByHue ? chroma : distance;
  for (let y = b.top; y < Math.min(N, b.top + 0.205 * h); y++)
    for (let x = Math.max(0, Math.floor(cx - 0.14 * h)); x <= Math.min(N - 1, cx + 0.14 * h); x++) {
      const i = y * N + x;
      if (!fg[i]) continue;
      const sample = ink(v.image, x, y),
        d = distance(sample, pigment);
      if (
        d < Math.max(0.1, Math.min(0.18, spread * 3 + 0.06)) &&
        materialDistance(sample, pigment) < materialDistance(sample, skin) * 1.04
      )
        hair[i] = 1;
    }
  // Forehead highlights and eyebrows can share grey hair's colour. The
  // frontal hairline ends at the first sustained skin run in central columns.
  const front = Math.max(0, Math.cos((v.yaw * Math.PI) / 180)),
    core = 0.03 * h * front;
  for (let x = Math.ceil(cx - core); x <= Math.floor(cx + core); x++) {
    let skinRun = 0,
      belowHairline = false;
    for (let y = Math.ceil(b.top + 0.032 * h); y < Math.min(N, b.top + 0.205 * h); y++) {
      const i = y * N + x,
        c = ink(v.image, x, y);
      skinRun = fg[i] && materialDistance(c, skin) < materialDistance(c, pigment) * 0.78 ? skinRun + 1 : 0;
      if (skinRun >= Math.max(2, Math.round(0.008 * h))) belowHairline = true;
      if (belowHairline) hair[i] = 0;
    }
  }
  const connected = new Uint8Array(hair.length),
    queue: number[] = [];
  for (let i = b.top * N; i < Math.min(hair.length, Math.ceil(b.top + 0.045 * h) * N); i++)
    if (hair[i]) {
      connected[i] = 1;
      queue.push(i);
    }
  for (let k = 0; k < queue.length; k++) {
    const i = queue[k],
      x = i % N;
    for (const step of [-N - 1, -N, -N + 1, -1, 1, N - 1, N, N + 1]) {
      const j = i + step;
      if (j < 0 || j >= hair.length || Math.abs((j % N) - x) > 1 || !hair[j] || connected[j]) continue;
      connected[j] = 1;
      queue.push(j);
    }
  }
  return {
    yaw: v.yaw,
    role: v.role,
    hair: connected,
    shape: distanceField(fg),
    pigment: distanceField(connected),
    cam: camera(framing, v.yaw),
    contrast: distance(pigment, skin),
    hairPixels: connected.reduce((a, b) => a + b, 0),
    im: v.image,
  };
}
export type WigObservation = ReturnType<typeof observation>;

export function wigObservations(source: InputView[], f: Framing) {
  const valid = source.filter((v) => hasFigure(v.image)),
    front = valid.reduce<InputView | undefined>(
      (best, v) => (!best || Math.cos((v.yaw * Math.PI) / 180) > Math.cos((best.yaw * Math.PI) / 180) ? v : best),
      undefined,
    );
  if (!front) return [];
  // The skin exemplar comes from the frontal face, including for the rear view.
  const skin = typical(headPixels(front.image).face);
  return valid.map((v) => observation(v, f, skin)).filter((v) => v.contrast > 0.036 && v.hairPixels > 20);
}

/** Carve along outward scalp rays using registered subject silhouettes.
 * Visible hair pigments determine each meridian's lower edge. A small inner
 * lining closes the wig at its scalp mount. No face vertices are displaced. */
export function carveWig(h: HumanModel, f: Framing, views: WigObservation[]): WigSurface | undefined {
  if (views.length < 3) return;
  const azimuths = views.map((v) => ((v.yaw % 360) + 360) % 360).sort((a, b) => a - b);
  const gap = Math.max(...azimuths.map((a, i) => (azimuths[i + 1] ?? azimuths[0] + 360) - a));
  if (gap > 180) return;
  const head = h.anatomy.head,
    headBone = h.skeleton.bones.get('head')!;
  const tmp = new Vector3(),
    world = new Vector3(),
    c = head.center,
    target = new Vector3(...f.target);
  const transform = (p: Vector3) => world.copy(p).sub(head.boneOrigin).applyMatrix4(headBone.matrixWorld).sub(target);
  const field = (v: WigObservation, a: Float32Array, p: Vector3) => {
    const { right, up } = v.cam,
      s = N / f.orthoScale;
    const x = (p.x * right[0] + p.z * right[2]) * s + N / 2 - 0.5,
      y = N / 2 - (p.x * up[0] + p.y * up[1] + p.z * up[2]) * s - 0.5;
    const x0 = Math.floor(x),
      y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= N - 1 || y0 >= N - 1) return -N;
    const i = y0 * N + x0,
      u = x - x0,
      w = y - y0;
    return (a[i] * (1 - u) + a[i + 1] * u) * (1 - w) + (a[i + N] * (1 - u) + a[i + N + 1] * u) * w;
  };
  const normal = (p: Vector3) =>
    p
      .clone()
      .sub(c)
      .divide(new Vector3(head.halfWidth ** 2, (head.height / 2) ** 2, head.halfDepth ** 2))
      .normalize();
  const sample = (t: number, angle: number) => {
    const p = sampleHeadSurface(head, t, angle),
      n = normal(p);
    const nw = n.clone().transformDirection(headBone.matrixWorld),
      limit = head.halfWidth * 0.62;
    let reach = 0;
    for (let step = 1; step <= 26; step++) {
      const d = (limit * step) / 26,
        xyz = transform(tmp.copy(p).addScaledVector(n, d));
      let outside = 0;
      for (const view of views) if (field(view, view.shape, xyz) < -0.65) outside++;
      // Permit one inconsistent silhouette in a dense generated bank.
      if (outside > Math.floor(views.length * 0.1)) break;
      reach = d;
    }
    const xyz = transform(tmp.copy(p).addScaledVector(n, Math.max(0.001, reach * 0.8)));
    let yes = 0,
      total = 0;
    for (const view of views) {
      const dir = view.cam.v_to_cam,
        weight = Math.max(0, nw.x * dir[0] + nw.y * dir[1] + nw.z * dir[2]) ** 4;
      yes += weight * MathUtils.smoothstep(field(view, view.pigment, xyz), -1.5, 1.5);
      total += weight;
    }
    return { p, n, reach: Math.max(0.002, reach), support: total ? yes / total : 0 };
  };
  const angle = (i: number) => (i * 2 * Math.PI) / columns;
  const forehead = MathUtils.clamp((head.crownY - head.browY) / head.height - 0.055, 0.17, 0.4);
  const hems = Array.from({ length: columns }, (_, i) => {
    const a = angle(i),
      max = MathUtils.lerp(0.96, forehead, MathUtils.smoothstep(Math.cos(a), 0.28, 0.86));
    let last = 0.14,
      consecutive = 0,
      gap = 0;
    for (let t = 0.06; t <= max; t += 0.025) {
      consecutive = sample(t, a).support >= 0.44 ? consecutive + 1 : 0;
      gap = consecutive ? 0 : gap + 1;
      if (t > 0.2 && gap >= 3) break;
      if (consecutive >= 2) last = t;
    }
    return last;
  });
  const wrap = (i: number) => (i + columns) % columns;
  const hem = hems.map(
    (t, i) => (t * 4 + 2 * (hems[wrap(i - 1)] + hems[wrap(i + 1)]) + hems[wrap(i - 2)] + hems[wrap(i + 2)]) / 10,
  );
  const samples = Array.from({ length: rows }, (_, r) => hem.map((end, i) => sample((end * (r + 1)) / rows, angle(i))));
  const pos: number[] = [],
    indices: number[] = [];
  const vertex = (p: Vector3) => {
    pos.push(
      +((p.x - c.x) / head.halfWidth).toFixed(6),
      +((p.y - c.y) / head.height).toFixed(6),
      +((p.z - c.z) / head.halfDepth).toFixed(6),
    );
    return pos.length / 3 - 1;
  };
  const top = sample(0, 0);
  for (const outer of [true, false]) {
    const start = pos.length / 3;
    vertex(top.p.clone().addScaledVector(top.n, outer ? top.reach : -0.002));
    for (let r = 0; r < rows; r++)
      for (let i = 0; i < columns; i++) {
        const s = samples[r][i];
        const smooth =
          (4 * s.reach +
            samples[r][wrap(i - 1)].reach +
            samples[r][wrap(i + 1)].reach +
            samples[Math.max(0, r - 1)][i].reach +
            samples[Math.min(rows - 1, r + 1)][i].reach) /
          8;
        vertex(s.p.clone().addScaledVector(s.n, outer ? smooth : -0.002));
      }
    const tri = (a: number, b: number, c: number) =>
      indices.push(start + a, start + (outer ? b : c), start + (outer ? c : b));
    for (let i = 0; i < columns; i++) {
      const j = wrap(i + 1);
      tri(0, 1 + i, 1 + j);
      for (let r = 0; r < rows - 1; r++) {
        const a = 1 + r * columns + i,
          b = 1 + r * columns + j;
        tri(a, a + columns, b + columns);
        tri(a, b + columns, b);
      }
    }
  }
  const layer = 1 + rows * columns,
    rim = 1 + (rows - 1) * columns;
  for (let i = 0; i < columns; i++) {
    const a = rim + i,
      b = rim + wrap(i + 1);
    indices.push(a, a + layer, b + layer, a, b + layer, b);
  }
  return { schema: 'parahuman-wig/1', positions: pos, indices };
}

export function measureWig(h: HumanModel, f: Framing, observations: WigObservation[]) {
  const s = snapshot(h, false);
  return observations.map((v) => {
    const r = raster(s, f, v.yaw, N, false, undefined, true),
      modeled = r.ids!.map((k) => +(k === 5));
    return {
      yaw: v.yaw,
      role: v.role,
      hairIou: overlap(modeled, v.hair),
      figureIou: overlap(r.mask, sampleMask(v.im, N)),
      hairPixels: v.hairPixels,
      modelHairPixels: modeled.reduce((a, b) => a + b, 0),
    };
  });
}
export function hairMaskPreview(v: WigObservation) {
  return image(N, N, (i) => {
    const x = i % N,
      y = Math.floor(i / N),
      j = 4 * (Math.floor(((y + 0.5) * v.im.height) / N) * v.im.width + Math.floor(((x + 0.5) * v.im.width) / N));
    return v.hair[i] ? [244, 193, 93] : [v.im.data[j] * 0.55, v.im.data[j + 1] * 0.55, v.im.data[j + 2] * 0.55];
  });
}
