// Surface-space adaptation of img2threejs visual-hull carving. See NOTICE.
import { MathUtils, Matrix4, Vector3 } from 'three';
import type { HumanModel, WigSurface } from '../../src/core';
import { sampleHeadSurface } from '../../src/core/mesh/head';
import { bounds, hasFigure, image, overlap, padToSquare, sampleMask, type Pixels } from './images';
import type { InputView } from './fit';
import { camera, raster, snapshot, type Framing } from './surface';

const N = 384,
  columns = 56,
  rows = 24;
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
function rgbHex(r: number, g: number, b: number): string {
  const h = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}
function headPixels(raw: Pixels) {
  const im = padToSquare(raw);
  const fg = sampleMask(im, N),
    b = bounds(fg, N),
    h = b.bottom - b.top + 1,
    xs: number[] = [];
  for (let y = b.top; y < b.top + 0.08 * h; y++) for (let x = b.left; x <= b.right; x++) if (fg[y * N + x]) xs.push(x);
  const cx = median(xs);
  const strip = (low: number, high: number, half: number) => {
    const samples: Ink[] = [];
    for (let y = Math.ceil(b.top + low * h); y <= Math.floor(b.top + high * h); y++)
      for (let x = Math.ceil(cx - half * h); x <= cx + half * h; x++) if (fg[y * N + x]) samples.push(ink(im, x, y));
    return samples;
  };
  return { im, fg, b, h, cx, crown: strip(0.005, 0.032, 0.03), face: strip(0.082, 0.128, 0.018) };
}

/** Approximate Euclidean pixel distances, positive inside the observed mask. */
export function distanceField(mask: Uint8Array, size = N): Float32Array {
  const d = Float32Array.from(mask, (v, i) => {
    const x = i % size,
      y = Math.floor(i / size);
    return (x && mask[i - 1] !== v) ||
      (x < size - 1 && mask[i + 1] !== v) ||
      (y && mask[i - size] !== v) ||
      (y < size - 1 && mask[i + size] !== v)
      ? 0.5
      : size;
  });
  for (const sign of [1, -1])
    for (let k = 0; k < d.length; k++) {
      const i = sign === 1 ? k : d.length - 1 - k,
        x = i % size,
        hasX = sign === 1 ? x > 0 : x < size - 1,
        j = i - sign * size;
      if (hasX) d[i] = Math.min(d[i], d[i - sign] + 1);
      if (j >= 0 && j < d.length) {
        d[i] = Math.min(d[i], d[j] + 1);
        if (hasX) d[i] = Math.min(d[i], d[j - sign] + Math.SQRT2);
        if (sign === 1 ? x < size - 1 : x > 0) d[i] = Math.min(d[i], d[j + sign] + Math.SQRT2);
      }
    }
  return d.map((v, i) => (mask[i] ? v : -v));
}
function observation(v: InputView, framing: Framing, skin: Ink) {
  const { im, fg, b, h, cx, crown } = headPixels(v.image),
    hair = new Uint8Array(N * N),
    pigment = typical(crown);
  const spread = median(crown.map((c) => distance(c, pigment)));
  const chroma = (a: Ink, b: Ink) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  // Where hue separates hair from face, a bright specular forehead remains skin.
  const separatesByHue = chroma(pigment, skin) > 0.025;
  const materialDistance = separatesByHue ? chroma : distance;
  const maxY = Math.min(N, b.top + 0.34 * h);
  const darkHairBandY = Math.min(N, b.top + 0.165 * h);
  for (let y = b.top; y < maxY; y++)
    for (let x = Math.max(0, Math.floor(cx - 0.17 * h)); x <= Math.min(N - 1, cx + 0.17 * h); x++) {
      const i = y * N + x;
      if (!fg[i]) continue;
      const sample = ink(im, x, y),
        d = distance(sample, pigment);
      const matchesPigment =
        d < Math.max(0.12, Math.min(0.22, spread * 3.4 + 0.07)) &&
        materialDistance(sample, pigment) < materialDistance(sample, skin) * 1.06;
      // Shadowed side of painted hair can drop sharply in luminance while remaining much darker than lit face skin.
      const isDarkHairShadow =
        y < darkHairBandY &&
        Math.abs(x - cx) < 0.095 * h &&
        sample[2] < skin[2] - 0.38 &&
        sample[2] < pigment[2] + 0.18 &&
        chroma(sample, skin) > 0.015;
      if (matchesPigment || isDarkHairShadow) hair[i] = 1;
    }
  // Forehead highlights and eyebrows can share grey hair's colour. The
  // frontal hairline ends at the first sustained skin run in central columns.
  const front = Math.max(0, Math.cos((v.yaw * Math.PI) / 180)),
    core = 0.034 * h * front;
  for (let x = Math.ceil(cx - core); x <= Math.floor(cx + core); x++) {
    let skinRun = 0,
      belowHairline = false;
    for (let y = Math.ceil(b.top + 0.032 * h); y < maxY; y++) {
      const i = y * N + x,
        c = ink(im, x, y);
      skinRun = fg[i] && materialDistance(c, skin) < materialDistance(c, pigment) * 0.78 ? skinRun + 1 : 0;
      if (skinRun >= Math.max(2, Math.round(0.008 * h))) belowHairline = true;
      if (belowHairline) hair[i] = 0;
    }
  }
  const connected = new Uint8Array(hair.length),
    queue: number[] = [];
  for (let i = b.top * N; i < Math.min(hair.length, Math.ceil(b.top + 0.06 * h) * N); i++)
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
  const rs: number[] = [],
    gs: number[] = [],
    bs: number[] = [];
  for (let i = 0; i < connected.length; i++) {
    if (!connected[i]) continue;
    const x = i % N,
      y = (i - x) / N;
    const j = 4 * (Math.floor(((y + 0.5) * im.height) / N) * im.width + Math.floor(((x + 0.5) * im.width) / N));
    rs.push(im.data[j]);
    gs.push(im.data[j + 1]);
    bs.push(im.data[j + 2]);
  }
  const hairHex = rs.length ? rgbHex(median(rs), median(gs), median(bs)) : '#3a2c22';
  return {
    yaw: v.yaw,
    role: v.role,
    hair: connected,
    shape: distanceField(fg, N),
    pigment: distanceField(connected, N),
    cam: camera(framing, v.yaw),
    contrast: distance(pigment, skin),
    hairPixels: connected.reduce((a, b) => a + b, 0),
    hairHex,
    im,
  };
}
export type WigObservation = ReturnType<typeof observation>;

export function wigObservations(source: InputView[], f: Framing) {
  const valid = source.filter((v) => hasFigure(padToSquare(v.image))),
    front = valid.reduce<InputView | undefined>(
      (best, v) => (!best || Math.cos((v.yaw * Math.PI) / 180) > Math.cos((best.yaw * Math.PI) / 180) ? v : best),
      undefined,
    );
  if (!front) return [];
  // The skin exemplar comes from the frontal face, including for the rear view.
  const skin = typical(headPixels(front.image).face);
  return valid.map((v) => observation(v, f, skin)).filter((v) => v.contrast > 0.036 && v.hairPixels > 20);
}

function headRestToPosedMatrix(h: HumanModel): Matrix4 {
  const headBone = h.skeleton.bones.get('head')!;
  const restCol = h.skeleton.mpfbRig?.restWorldCol.get('head');
  if (restCol) {
    const restInv = new Matrix4().fromArray(restCol).invert();
    return headBone.matrixWorld.clone().multiply(restInv);
  }
  const o = h.anatomy.head.boneOrigin;
  return headBone.matrixWorld.clone().multiply(new Matrix4().makeTranslation(-o.x, -o.y, -o.z));
}

/** Carve along outward scalp rays using registered subject silhouettes.
 * Visible hair pigments determine each meridian's lower edge. A small inner
 * lining closes the wig at its scalp mount. No face vertices are displaced. */
export function carveWig(h: HumanModel, f: Framing, views: WigObservation[]): WigSurface | undefined {
  if (views.length < 3) return;
  const azimuths = views.map((v) => ((v.yaw % 360) + 360) % 360).sort((a, b) => a - b);
  const gap = Math.max(...azimuths.map((a, i) => (azimuths[i + 1] ?? azimuths[0] + 360) - a));
  if (gap > 180) return;
  h.root.updateMatrixWorld(true);
  const head = h.anatomy.head,
    headDelta = headRestToPosedMatrix(h);
  const tmp = new Vector3(),
    world = new Vector3(),
    c = head.center,
    target = new Vector3(...f.target);
  const transform = (p: Vector3) => world.copy(p).applyMatrix4(headDelta).sub(target);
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
    const nw = n.clone().transformDirection(headDelta);
    // Tighter reach right over the face/brow; wider reach at crown, sides, and back for buns/curls/volume.
    const frontFaceWeight = MathUtils.smoothstep(Math.cos(angle), 0.35, 0.85) * MathUtils.smoothstep(t, 0.12, 0.32);
    const limit = head.halfWidth * MathUtils.lerp(1.45, 0.45, frontFaceWeight);
    let reach = 0;
    const steps = 36;
    for (let step = 1; step <= steps; step++) {
      const d = (limit * step) / steps,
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
  return buildWigMeshFromSampler(head, sample);
}

/** Shared double-walled wig mesh builder from a scalp meridian sampler. */
function buildWigMeshFromSampler(
  head: HumanModel['anatomy']['head'],
  sample: (t: number, angle: number) => { p: Vector3; n: Vector3; reach: number; support: number },
): WigSurface {
  const c = head.center;
  const angle = (i: number) => (i * 2 * Math.PI) / columns;
  const forehead = MathUtils.clamp((head.crownY - head.browY) / head.height - 0.055, 0.17, 0.4);
  const hems = Array.from({ length: columns }, (_, i) => {
    const a = angle(i),
      max = MathUtils.lerp(0.96, forehead, MathUtils.smoothstep(Math.cos(a), 0.28, 0.86));
    let last = 0.14,
      consecutive = 0,
      gap = 0;
    for (let t = 0.06; t <= max; t += 0.025) {
      consecutive = sample(t, a).support >= 0.4 ? consecutive + 1 : 0;
      gap = consecutive ? 0 : gap + 1;
      if (t > 0.58 && gap >= 5) break;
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
    const tri = (a: number, b: number, cIdx: number) =>
      indices.push(start + a, start + (outer ? b : cIdx), start + (outer ? cIdx : b));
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

/**
 * Single-view portrait wig carver: revolves the observed front-view hair silhouette
 * and crown loft around the skull while keeping the frontal face cutout clean.
 * Use when fewer than 3 orbit views are available (e.g. from a single `source.png`).
 */
export function carveFrontWig(h: HumanModel, f: Framing, front: WigObservation): WigSurface | undefined {
  if (front.hairPixels < 20) return;
  h.root.updateMatrixWorld(true);
  const head = h.anatomy.head,
    headDelta = headRestToPosedMatrix(h);
  const tmp = new Vector3(),
    world = new Vector3(),
    c = head.center,
    target = new Vector3(...f.target);
  const transform = (p: Vector3) => world.copy(p).applyMatrix4(headDelta).sub(target);
  const field = (a: Float32Array, p: Vector3) => {
    const { right, up } = front.cam,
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

  // First sample lateral (+X/-X) and crown reaches directly from the front hair silhouette.
  const lateralProfile = (t: number, sideSign: 1 | -1): { reach: number; support: number } => {
    const a = sideSign > 0 ? Math.PI / 2 : -Math.PI / 2;
    const p = sampleHeadSurface(head, t, a);
    const n = normal(p);
    const limit = head.halfWidth * 1.45;
    let reach = 0;
    const steps = 36;
    for (let step = 1; step <= steps; step++) {
      const d = (limit * step) / steps;
      const xyz = transform(tmp.copy(p).addScaledVector(n, d));
      if (field(front.pigment, xyz) < -0.65) break;
      reach = d;
    }
    const probe = transform(tmp.copy(p).addScaledVector(n, Math.max(0.002, reach * 0.6)));
    const support = MathUtils.smoothstep(field(front.pigment, probe), -1.5, 1.5);
    return { reach: Math.max(0.003, reach), support };
  };

  // Crown loft measured straight up from the top of the scalp.
  const crownTop = (() => {
    const p = sampleHeadSurface(head, 0, 0);
    const n = normal(p);
    const limit = head.halfWidth * 1.55;
    let reach = 0;
    for (let step = 1; step <= 40; step++) {
      const d = (limit * step) / 40;
      const xyz = transform(tmp.copy(p).addScaledVector(n, d));
      if (field(front.pigment, xyz) < -0.65) break;
      reach = d;
    }
    return Math.max(0.005, reach);
  })();

  const sample = (t: number, angle: number) => {
    const p = sampleHeadSurface(head, t, angle);
    const n = normal(p);
    const sinA = Math.sin(angle);
    const cosA = Math.cos(angle);
    const sideSign: 1 | -1 = sinA >= 0 ? 1 : -1;
    const lat = lateralProfile(t, sideSign);
    const opp = lateralProfile(t, (sideSign * -1) as 1 | -1);
    const avgLat = 0.5 * (lat.reach + opp.reach);
    const avgSup = 0.5 * (lat.support + opp.support);

    if (t <= 0.01) {
      return { p, n, reach: crownTop, support: 1 };
    }

    // Measure direct front-projected pigment support for front-facing meridians.
    const frontFace = MathUtils.smoothstep(cosA, 0.25, 0.85);
    const backSide = MathUtils.smoothstep(-cosA, 0.1, 0.85);
    const crownBlend = 1 - MathUtils.smoothstep(t, 0.04, 0.26);

    // For front/side rays, march directly inside the front hair mask (or silhouette above ears); for back rays, revolve lateral profile smoothly.
    let directReach = 0;
    const directLimit = head.halfWidth * MathUtils.lerp(1.55, 0.38, frontFace * MathUtils.smoothstep(t, 0.12, 0.3));
    for (let step = 1; step <= 36; step++) {
      const d = (directLimit * step) / 36;
      const xyz = transform(tmp.copy(p).addScaledVector(n, d));
      const pig = field(front.pigment, xyz);
      const shp = field(front.shape, xyz);
      // Above ear level outside bare skull, foreground silhouette is hair even in deep shadow.
      const inside = pig >= -0.8 || (t < 0.48 && frontFace < 0.5 && shp >= -0.5);
      if (!inside) break;
      directReach = d;
    }
    const probeDirect = transform(tmp.copy(p).addScaledVector(n, Math.max(0.002, Math.min(directReach, 0.015))));
    const directSupport = Math.max(
      MathUtils.smoothstep(field(front.pigment, probeDirect), -2.5, 1.5),
      t < 0.42 && frontFace < 0.45 ? MathUtils.smoothstep(field(front.shape, probeDirect), -1.0, 1.5) * 0.85 : 0,
    );

    // Combine direct lateral/front reach with revolved occipital fullness on the unviewed back.
    const revolvedReach = MathUtils.lerp(avgLat * 0.96, crownTop * 0.92, crownBlend);
    const reach =
      backSide > 0.01
        ? MathUtils.lerp(Math.max(directReach, lat.reach * Math.abs(sinA)), revolvedReach, backSide)
        : Math.max(0.002, MathUtils.lerp(directReach, Math.min(directReach, 0.022), frontFace * 0.5));

    // Back of head stays covered at least as far down as the lateral hair drop.
    const support =
      backSide > 0.05
        ? MathUtils.lerp(Math.max(directSupport, lat.support), Math.max(avgSup, t < 0.72 ? 0.65 : avgSup), backSide)
        : directSupport;

    return { p, n, reach: Math.max(0.002, reach), support };
  };

  return buildWigMeshFromSampler(head, sample);
}

/** Automatically selects multi-view visual-hull carving when `>= 3` views span the orbit, or single-view portrait carving otherwise. */
export function carveBestWig(h: HumanModel, f: Framing, views: WigObservation[]): WigSurface | undefined {
  const multi = carveWig(h, f, views);
  if (multi) return multi;
  const front = views.reduce<WigObservation | undefined>(
    (best, v) => (!best || Math.cos((v.yaw * Math.PI) / 180) > Math.cos((best.yaw * Math.PI) / 180) ? v : best),
    undefined,
  );
  return front ? carveFrontWig(h, f, front) : undefined;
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
