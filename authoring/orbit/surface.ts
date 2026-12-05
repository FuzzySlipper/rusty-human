import { Mesh, Vector3 } from 'three';
import { studyParameters } from '../../src/core/rig/portrait';
import { createHuman, PORTRAIT_STANCE, type CapturedOutfit, type HumanModel, type HumanParams, type HumanQuality, type PoseSpec, type PortraitStance, type SurfaceMode, type WigSurface } from '../../src/core';

export interface BodyRecipe {
  params: Partial<HumanParams>;
  hairCapture?: 'orbit';
  wig?: WigSurface;
  /** Symmetric pose offsets in degrees, positive away from the body. */
  stance: { arms: number; legs: number; profile?: 'portrait' } & Partial<PortraitStance>;
}

export interface Framing {
  target: [number, number, number];
  orthoScale: number;
  pitch: number;
  size: number;
  frames: number;
}

export function stancePose(stance: BodyRecipe['stance']): PoseSpec {
  const { arms, legs, profile, ...detail } = stance;
  if (profile === 'portrait') return { name: 'Portrait', portrait: { ...PORTRAIT_STANCE, arms, legs, ...detail } };
  return { rotations: {
    'upperarm.L': [0, 0, arms], 'upperarm.R': [0, 0, -arms],
    'thigh.L': [0, 0, legs], 'thigh.R': [0, 0, -legs],
    'foot.L': [0, 0, -legs], 'foot.R': [0, 0, legs],
  } };
}

export function buildSubject(recipe: BodyRecipe, quality: HumanQuality = 'low', surfaceMode: SurfaceMode = 'styled',
  outfit?: CapturedOutfit) {
  const params = studyParameters(recipe.params,recipe.stance);
  const h = createHuman({ params, quality, surfaceMode, wig: recipe.wig, textures: false, seed: 1, outfit });
  h.setPose(stancePose(recipe.stance));
  return h;
}

export interface Surface {
  points: Float32Array;
  faces: Uint32Array;
  normals: Float32Array;
  parts: { mesh: Mesh; start: number; count: number }[];
}

/** Snapshot the visible authored pose, including hair nodes and both hands.
 * Keep original mesh/vertex correspondence for projection back to the rig. */
export function snapshot(h: Pick<HumanModel, 'root'>, withNormals = true): Surface {
  h.root.updateMatrixWorld(true);
  const parts: Surface['parts'] = [];
  let vertices = 0, indices = 0;
  h.root.traverseVisible(object => {
    if (!(object instanceof Mesh)) return;
    const g = object.geometry, count = g.getAttribute('position').count;
    parts.push({ mesh: object, start: vertices, count });
    vertices += count; indices += g.index?.count ?? count;
  });
  const points = new Float32Array(vertices * 3), faces = new Uint32Array(indices);
  const normals = new Float32Array(withNormals ? points.length : 0);
  const p = new Vector3();
  let corner = 0;
  for (const { mesh, start, count } of parts) {
    for (let i = 0; i < count; i++) mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).toArray(points, (start + i) * 3);
    const index = mesh.geometry.index, length = index?.count ?? count;
    for (let i = 0; i < length; i++) faces[corner++] = start + (index ? index.getX(i) : i);
  }
  if (withNormals) {
    const a = new Vector3(), b = new Vector3(), c = new Vector3();
    for (let i = 0; i < faces.length; i += 3) {
      a.fromArray(points, faces[i] * 3);
      b.fromArray(points, faces[i + 1] * 3).sub(a);
      c.fromArray(points, faces[i + 2] * 3).sub(a);
      b.cross(c);
      for (let k = 0; k < 3; k++) {
        const j = faces[i + k] * 3;
        normals[j] += b.x; normals[j + 1] += b.y; normals[j + 2] += b.z;
      }
    }
    for (let j = 0; j < normals.length; j += 3) p.fromArray(normals, j).normalize().toArray(normals, j);
  }
  return { points, faces, normals, parts };
}

export function camera(f: Framing, yaw: number) {
  const a = yaw * Math.PI / 180, e = f.pitch * Math.PI / 180;
  const right = [Math.cos(a), 0, -Math.sin(a)];
  const up = [-Math.sin(a) * Math.sin(e), Math.cos(e), -Math.cos(a) * Math.sin(e)];
  const forward = [Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)];
  return { azimuth_deg: yaw, elevation_deg: f.pitch, right, up, v_to_cam: forward, target: f.target,
    location: f.target.map((v, i) => v + 5 * forward[i]), ortho_scale: f.orthoScale };
}

export function project(surface: Surface, f: Framing, yaw: number, size: number) {
  const { right, up, v_to_cam: dir } = camera(f, yaw);
  const out = new Float32Array(surface.points.length), scale = size / f.orthoScale;
  for (let i = 0; i < out.length; i += 3) {
    const x = surface.points[i] - f.target[0], y = surface.points[i + 1] - f.target[1], z = surface.points[i + 2] - f.target[2];
    out[i] = size / 2 + scale * (x * right[0] + z * right[2]);
    out[i + 1] = size / 2 - scale * (x * up[0] + y * up[1] + z * up[2]);
    out[i + 2] = x * dir[0] + y * dir[1] + z * dir[2];
  }
  return out;
}

export interface Raster { mask: Uint8Array; depth: Float32Array; shade: Uint8Array; rgb?: Uint8ClampedArray; ids?: Uint8Array }
/** IDs used only for registered feature passes. Zero includes body and background. */
function featureId(mesh: Mesh) {
  if (mesh.name === 'body.hand.L') return 1;
  if (mesh.name === 'body.hand.R') return 2;
  if (/^outfit\.(shoe|sole)\.L$/.test(mesh.name)) return 3;
  if (/^outfit\.(shoe|sole)\.R$/.test(mesh.name)) return 4;
  if (mesh.name === 'wig' || /^(hair|bang|ponytail)/.test(mesh.name)) return 5;
  return 0;
}

/** Orthographic, outward-facing triangle rasterizer shared by fitting, guide
 * movies and texture visibility. Pixel centres and depth match Puppet Studio. */
export function raster(surface: Surface, f: Framing, yaw: number, size: number, shaded = false, vertexRgb?: Float32Array, featurePass = false): Raster {
  const screen = project(surface, f, yaw, size), ix = surface.faces;
  const mask = new Uint8Array(size * size), depth = new Float32Array(shaded || featurePass ? mask.length : 0).fill(-Infinity);
  const ids = featurePass ? new Uint8Array(mask.length) : undefined;
  const tags = featurePass ? new Uint8Array(screen.length/3) : undefined;
  if (tags) for (const part of surface.parts) tags.fill(featureId(part.mesh),part.start,part.start+part.count);
  const shade = new Uint8Array(shaded ? mask.length : 0);
  const rgb = vertexRgb ? new Uint8ClampedArray(size * size * 3) : undefined;
  const light = new Float32Array(shaded ? screen.length / 3 : 0);
  if (shaded) {
    const { right, up, v_to_cam: view } = camera(f, yaw);
    const dir = view.map((v, k) => 0.76 * v + 0.48 * up[k] - 0.43 * right[k]);
    for (let v = 0; v < light.length; v++) {
      const k = v * 3, n = surface.normals;
      light[v] = 97 + 124 * Math.max(0, n[k] * dir[0] + n[k + 1] * dir[1] + n[k + 2] * dir[2]);
    }
  }
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3;
    const ax = screen[a], ay = screen[a + 1], bx = screen[b], by = screen[b + 1], cx = screen[c], cy = screen[c + 1];
    const abx = bx - ax, aby = by - ay, acx = cx - ax, acy = cy - ay;
    const area = abx * acy - aby * acx;
    if (area >= -1e-6) continue;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(size - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(size - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x + 0.5 - ax, dy = y + 0.5 - ay;
      const u = (dx * acy - dy * acx) / area, v = (abx * dy - aby * dx) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      const i = y * size + x;
      mask[i] = 1;
      if (!shaded && !featurePass) continue;
      const w = 1 - u - v, z = w * screen[a + 2] + u * screen[b + 2] + v * screen[c + 2];
      if (z <= depth[i]) continue;
      depth[i] = z;
      if (ids && tags) ids[i] = tags[ix[t]];
      if (shaded) shade[i] = Math.round(w * light[ix[t]] + u * light[ix[t + 1]] + v * light[ix[t + 2]]);
      if (rgb && vertexRgb) for (let k = 0; k < 3; k++) rgb[i * 3 + k] = w * vertexRgb[a + k] + u * vertexRgb[b + k] + v * vertexRgb[c + k];
    }
  }
  return { mask, depth, shade, rgb, ids };
}
