import { Color, Float32BufferAttribute, MeshStandardMaterial, Vector3 } from 'three';
import { type InputView } from './fit';
import { image, isSubject, type Pixels } from './images';
import { camera, raster, type Framing, type Surface } from './surface';

interface PaintView {
  yaw: number;
  picture: Pixels;
  size: number;
  depth: Float32Array;
  right: number[];
  up: number[];
  towards: number[];
}

/** At the keyed edge a source pixel can mix paint with the green screen.
 * Borrow a foreground colour up to three pixels inward. Leave the mask alone. */
function edgeColors(im: Pixels): Pixels {
  const { width, height } = im;
  const fg = Uint8Array.from({ length: width * height }, (_, i) => +isSubject(im, i));
  const core = new Uint8Array(fg.length);
  for (let y = 2; y < height - 2; y++) for (let x = 2; x < width - 2; x++) {
    const i = y * width + x;
    core[i] = fg[i] & fg[i - 1] & fg[i + 1] & fg[i - 2] & fg[i + 2]
      & fg[i - width] & fg[i + width] & fg[i - 2 * width] & fg[i + 2 * width];
  }
  const data = Buffer.from(im.data);
  for (let i = 0; i < fg.length; i++) {
    if (!fg[i] || core[i]) continue;
    const px = i % width, py = Math.floor(i / width);
    let nearest = i, distance = 10;
    for (let y = Math.max(0, py - 3); y <= Math.min(height - 1, py + 3); y++) {
      for (let x = Math.max(0, px - 3); x <= Math.min(width - 1, px + 3); x++) {
        const j = y * width + x, squared = (x - px) ** 2 + (y - py) ** 2;
        if (core[j] && squared < distance) { distance = squared; nearest = j; }
      }
    }
    im.data.copy(data, i * 4, nearest * 4, nearest * 4 + 3);
  }
  return { width, height, data };
}

export function preparePaint(surface: Surface, framing: Framing, views: InputView[]) {
  return views.map(v => {
    const size = Math.min(512, v.image.width, v.image.height);
    const { right, up, v_to_cam } = camera(framing, v.yaw);
    return { yaw: v.yaw, picture: edgeColors(v.image), size, right, up, towards: v_to_cam,
      depth: raster(surface, framing, v.yaw, size, true).depth };
  });
}

/** Sample a calibrated painting only where its foreground and the mesh's
 * visibility agree. The caller supplies the angular weights for the output. */
function paintAt(x: number, y: number, z: number, framing: Framing, views: PaintView[], weights: ArrayLike<number>, rgb: number[]) {
  x -= framing.target[0]; y -= framing.target[1]; z -= framing.target[2];
  let total = 0;
  rgb.fill(0);
  for (let j = 0; j < views.length; j++) {
    const weight = weights[j]; if (weight < 0.0001) continue;
    const { size, depth, picture: im, right, up, towards } = views[j];
    const u = 0.5 + (x * right[0] + z * right[2]) / framing.orthoScale;
    const v = 0.5 - (x * up[0] + y * up[1] + z * up[2]) / framing.orthoScale;
    if (u < 0 || u >= 1 || v < 0 || v >= 1) continue;
    const front = depth[Math.floor(v * size) * size + Math.floor(u * size)];
    const projectedDepth = x * towards[0] + y * towards[1] + z * towards[2];
    if (!Number.isFinite(front) || projectedDepth < front - (0.006 + 2 * framing.orthoScale / size)) continue;
    const i = Math.floor(v * im.height) * im.width + Math.floor(u * im.width);
    if (!isSubject(im, i)) continue;
    for (let k = 0; k < 3; k++) rgb[k] += weight * im.data[i * 4 + k];
    total += weight;
  }
  if (total) for (let k = 0; k < 3; k++) rgb[k] /= total;
  return total > 0;
}

/** View-dependent texture proof. The diagonal comparison can use only the
 * four cardinal paintings, so its target was never available to the sampler. */
export function paintedView(surface: Surface, framing: Framing, views: PaintView[], yaw: number, size: number) {
  const frame = raster(surface, framing, yaw, size, true), cam = camera(framing, yaw);
  const sigma = Math.max(6, 0.46 * 360 / Math.max(1, views.length));
  const weights = views.map(v => {
    const angle = Math.abs(((v.yaw - yaw + 540) % 360) - 180);
    return angle < 90 ? Math.exp(-0.5 * (angle / sigma) ** 2) : 0;
  });
  const otherDirections = views.map(() => 1);
  const rgb = [0, 0, 0], backdrop = [30, 37, 42];
  let covered = 0, foreground = 0;
  const pixels = image(size, size, i => {
    if (!frame.mask[i]) return backdrop;
    foreground++;
    const u = ((i % size + 0.5) / size - 0.5) * framing.orthoScale;
    const v = (0.5 - (Math.floor(i / size) + 0.5) / size) * framing.orthoScale;
    const z = frame.depth[i], world = (k: number) => framing.target[k] + u * cam.right[k] + v * cam.up[k] + z * cam.v_to_cam[k];
    const x = world(0), y = world(1), depth = world(2);
    // A grazing camera can miss a cuff that a more distant angle sees.
    if (paintAt(x, y, depth, framing, views, weights, rgb)
      || paintAt(x, y, depth, framing, views, otherDirections, rgb)) { covered++; return rgb; }
    return [frame.shade[i], frame.shade[i], frame.shade[i]];
  });
  return { pixels, coveredFraction: foreground ? covered / foreground : 0 };
}

/** Portable static-colour fallback for ordinary GLB viewers. Skin weights,
 * attached hands, morphs and animation clips remain on their original nodes. */
export function colorRig(surface: Surface, framing: Framing, views: PaintView[]) {
  const rgb = [0, 0, 0], color = new Color(), n = new Vector3(), weights = new Float64Array(views.length);
  let colored = 0;
  const originals = new Map<MeshStandardMaterial, Color>();
  const uses = new Map<Surface['parts'][number]['mesh']['geometry'], number>();
  for (const { mesh } of surface.parts) uses.set(mesh.geometry, (uses.get(mesh.geometry) ?? 0) + 1);
  for (const { mesh, start, count } of surface.parts) {
    const materials = (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) as MeshStandardMaterial[];
    for (const m of materials) if (!originals.has(m)) originals.set(m, m.color.clone());
    const g = mesh.geometry, oldColor = g.getAttribute('color'), colors = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const j = (start + i) * 3, p = surface.points;
      n.fromArray(surface.normals, j);
      for (let k = 0; k < views.length; k++) {
        const dir = views[k].towards;
        weights[k] = Math.max(0, n.x * dir[0] + n.y * dir[1] + n.z * dir[2]) ** 4;
      }
      if (paintAt(p[j], p[j + 1], p[j + 2], framing, views, weights, rgb)) {
        color.setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255).convertSRGBToLinear(); colored++;
      } else {
        color.copy(originals.get(materials[0])!);
        if (oldColor) color.multiply(new Color(oldColor.getX(i), oldColor.getY(i), oldColor.getZ(i)));
      }
      color.toArray(colors, i * 3);
    }
    // Hair and facial details can share a source geometry between scene nodes.
    if (uses.get(g)! > 1) { mesh.geometry = g.clone(); uses.set(g, uses.get(g)! - 1); }
    mesh.geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  }
  for (const m of originals.keys()) { m.color.set(0xffffff); m.vertexColors = true; m.needsUpdate = true; }
  return { colored, total: surface.points.length / 3 };
}
