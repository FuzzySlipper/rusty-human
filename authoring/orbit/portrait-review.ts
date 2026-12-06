import { Quaternion, SkinnedMesh, Vector3 } from 'three';
import { PNG } from 'pngjs';
import { getSkinnedVertex8, type BoneId, type HumanModel } from '../../src/core';
import { image, isSubject, overlap, sampleMask, type Pixels } from './images';
import { portraitWindows, readRegions, type Window } from './regions';
import { camera, raster, snapshot, type Framing } from './surface';

type Dot = [number, number];
function paintedCanvas(im: Pixels, size: number) {
  return image(size, size, (i) => {
    const x = Math.floor((((i % size) + 0.5) * im.width) / size),
      y = Math.floor(((Math.floor(i / size) + 0.5) * im.height) / size),
      j = y * im.width + x;
    if (!isSubject(im, j)) return [29, 36, 41];
    return [im.data[j * 4] * 0.8, im.data[j * 4 + 1] * 0.8, im.data[j * 4 + 2] * 0.8];
  });
}
const cyan = [58, 218, 239],
  amber = [255, 175, 60],
  white = [245, 241, 209],
  pink = [255, 116, 164];
function mark(out: PNG, x: number, y: number, r: number, c: number[]) {
  x = Math.round(x);
  y = Math.round(y);
  for (let j = Math.max(0, y - r); j <= Math.min(out.height - 1, y + r); j++)
    for (let i = Math.max(0, x - r); i <= Math.min(out.width - 1, x + r); i++) {
      if ((i - x) ** 2 + (j - y) ** 2 > r * r) continue;
      const k = (j * out.width + i) * 4;
      for (let channel = 0; channel < 3; channel++) out.data[k + channel] = c[channel];
    }
}
function line(out: PNG, a: Dot, b: Dot, color: number[]) {
  const n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]));
  for (let i = 0; i <= n; i++) {
    const u = i / Math.max(1, n);
    mark(out, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, 1, color);
  }
}
function arrow(out: PNG, a: Dot, b: Dot, color: number[]) {
  line(out, a, b, color);
  mark(out, a[0], a[1], 2, color);
  const angle = Math.atan2(b[1] - a[1], b[0] - a[0]),
    len = Math.min(7, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2);
  for (const s of [-1, 1])
    line(out, b, [b[0] - len * Math.cos(angle + s * 0.56), b[1] - len * Math.sin(angle + s * 0.56)], color);
}
const rad = (n: number) => (Math.acos(Math.max(-1, Math.min(1, n))) * 180) / Math.PI;
export function portraitAxes(h: HumanModel) {
  h.root.updateMatrixWorld(true);
  const posed = (p: Vector3, bone: BoneId) =>
    h.skeleton.bones.get(bone)!.localToWorld(p.clone().sub(h.anatomy.joints.get(bone)!));
  const sides = (['L', 'R'] as const).map((side) => {
    const s = side === 'L' ? 1 : -1,
      hand = h.anatomy.hands[side],
      foot = h.anatomy.feet[side];
    const q = h.skeleton.bones.get(`hand.${side}`)!.getWorldQuaternion(new Quaternion());
    const normal = hand.palmNormal.clone().applyQuaternion(q),
      radial = hand.widthAxis.clone().applyQuaternion(q);
    const wrist = posed(hand.wrist, `hand.${side}`),
      palm = posed(hand.wrist.clone().lerp(hand.knuckleCenter, 0.62), `hand.${side}`);
    const heel = posed(foot.heel, `foot.${side}`),
      toe = posed(foot.toeTip, `toe.${side}`),
      axis = toe.clone().sub(heel);
    const sole = h.meshes[`outfit.sole.${side}`] ?? h.meshes[`body.foot.${side}`] ?? h.meshes['garment.boots'] ?? h.meshes['body.skin'],
      p = new Vector3();
    let floor = Infinity;
    if (sole) {
      const useSkin8 = sole instanceof SkinnedMesh && Boolean(sole.geometry.getAttribute('JOINTS_1') && sole.geometry.getAttribute('WEIGHTS_1'));
      if (sole instanceof SkinnedMesh && !useSkin8) sole.skeleton.update();
      const count = sole.geometry.getAttribute('position').count;
      for (let i = 0; i < count; i++) {
        if (useSkin8) getSkinnedVertex8(sole, i, p);
        else sole.getVertexPosition(i, p);
        p.applyMatrix4(sole.matrixWorld);
        if (sole.name === 'body.skin' || sole.name === 'garment.boots') {
          if (s * p.x < -0.02) continue;
        }
        floor = Math.min(floor, p.y);
      }
    }
    return {
      side,
      palm,
      wrist,
      normal,
      heel,
      toe,
      thumb: radial,
      palmInwardAngleDeg: rad(-s * normal.x),
      thumbForward: radial.z,
      toeOutDeg: (Math.atan2(s * axis.x, axis.z) * 180) / Math.PI,
      soleFloorMm: floor * 1000,
    };
  });
  return { sides, heelSpanMm: 1000 * sides[0].heel.distanceTo(sides[1].heel) };
}
const edge = (a: Uint8Array, i: number, n: number) => a[i] && (!a[i - 1] || !a[i + 1] || !a[i - n] || !a[i + n]);
/** The photograph stays visible underneath two registered contours. Semantic
 * hand edges use the same mask/ID pair as the score. Axes describe the rig. */
export function portraitOverlay(h: HumanModel, f: Framing, im: Pixels, yaw: number, size = 768) {
  const s = snapshot(h, false),
    r = raster(s, f, yaw, size, false, undefined, true),
    truth = sampleMask(im, size);
  const windows = portraitWindows(truth, size, yaw, h.params['outfit.shoes'] === 'boots', im);
  const reference = truth.slice(),
    model = r.mask.slice();
  for (const w of windows)
    if (w.paintMask) {
      for (let y = w.y0; y <= w.y1; y++)
        for (let x = w.x0; x <= w.x1; x++) {
          const i = y * size + x;
          reference[i] = w.paintMask[i];
          model[i] = +(r.ids![i] === w.meshId);
        }
    }
  const outline = paintedCanvas(im, size),
    axesLayer = new PNG({ width: size, height: size }),
    nudges = new PNG({ width: size, height: size });
  for (let i = size + 1; i < (size - 1) * size - 1; i++) {
    const a = edge(reference, i, size),
      b = edge(model, i, size);
    if (a || b) mark(outline, i % size, Math.floor(i / size), 1, a && b ? white : b ? cyan : amber);
  }
  const axes = portraitAxes(h),
    cam = camera(f, yaw);
  const project = (p: Vector3): Dot => {
    const { right, up } = cam,
      v = p.clone().sub(new Vector3(...f.target)),
      k = size / f.orthoScale;
    return [size / 2 + k * (v.x * right[0] + v.z * right[2]), size / 2 - k * (v.x * up[0] + v.y * up[1] + v.z * up[2])];
  };
  // Start the axes pass with the registered photograph for inspection.
  outline.data.copy(axesLayer.data);
  outline.data.copy(nudges.data);
  for (const region of readRegions(r.mask, truth, size, windows, r.ids))
    if (region.meshCenter) {
      const a = region.meshCenter,
        b = region.referenceCenter;
      arrow(nudges, a, b, white);
      mark(nudges, a[0], a[1], 3, cyan);
      line(nudges, [b[0] - 4, b[1]], [b[0] + 4, b[1]], amber);
      line(nudges, [b[0], b[1] - 4], [b[0], b[1] + 4], amber);
    }
  for (const side of axes.sides) {
    arrow(axesLayer, project(side.palm), project(side.palm.clone().addScaledVector(side.normal, 0.055)), pink);
    arrow(axesLayer, project(side.heel), project(side.toe), pink);
  }
  const n = 256,
    small = sampleMask(im, n),
    rr = raster(s, f, yaw, n, false, undefined, true);
  const regions = portraitWindows(small, n, yaw, h.params['outfit.shoes'] === 'boots', im);
  const publicWindow = ({ id, x0, x1, y0, y1 }: Window) => ({ id, x0, x1, y0, y1 });
  return {
    outline,
    axesLayer,
    nudges,
    report: {
      yaw,
      evaluationSize: n,
      iou: overlap(rr.mask, small),
      regions: readRegions(rr.mask, small, n, regions, rr.ids),
      windows: regions.map(publicWindow),
      heelSpanMm: axes.heelSpanMm,
      rig: axes.sides.map(({ side, palmInwardAngleDeg, thumbForward, toeOutDeg, soleFloorMm }) => ({
        side,
        palmInwardAngleDeg,
        thumbForward,
        toeOutDeg,
        soleFloorMm,
      })),
    },
  };
}
