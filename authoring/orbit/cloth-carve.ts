/**
 * Generalized visual-hull cloth residual carving.
 *
 * Extends the scalp ray-carver (`wig.ts`) to garments and body skin:
 * marches along every garment vertex's outward normal against multi-view
 * (or silhouette-weighted single-view) foreground distance fields, smooths
 * the resulting per-vertex cloth height residual over mesh adjacency, and
 * stores it inside a standard `CapturedOutfit` (`parahuman-outfit/1`).
 *
 * When worn back onto a `HumanModel` (`createHuman({ outfit })` or
 * `human.setOutfit(outfit)`), the carved folds, wide cape/robe flares, and
 * silhouette-hugging adjustments stay bound to the rig's 8-weight skinning
 * across poses and flow automatically into VDTM export.
 */

import { BufferAttribute, Matrix4, Mesh, SkinnedMesh, Vector3 } from 'three';
import {
  CAPTURE_PARTS,
  type CapturePart,
  type CapturedOutfit,
  type CapturedPart,
  type HumanModel,
} from '../../src/core';
import { getSkinnedVertex8 } from '../../src/core/kernel/builder';
import type { InputView } from './fit';
import { bounds, hasFigure, overlap, padToSquare, sampleMask } from './images';
import { camera, raster, snapshot, type BodyRecipe, type Framing } from './surface';
import { distanceField } from './wig';

const DEFAULT_N = 384;

export interface ClothCarveOptions {
  /** Raster resolution for silhouette distance fields (px). Default 384. */
  size?: number;
  /** Minimum clearance kept over skin (metres). Default 0.004. */
  ease?: number;
  /** Maximum outward reach for hanging garments (`cloak`, `robe`, `skirt`, `tabard`), metres. Default 0.22. */
  maxReachHanging?: number;
  /** Maximum outward reach for fitted garments (`tunic` upper, `shirt`, `breeches`, `trousers`), metres. Default 0.065. */
  maxReachFitted?: number;
  /** Allow slight inward trimming (up to -22 mm) where all silhouettes agree a garment protrudes outside. Default true. */
  allowInwardTrim?: boolean;
  /** Adjacency smoothing iterations applied to carved heights. Default 4. */
  smoothRounds?: number;
  /** Carve onto `body.skin` (MPFB) or `CAPTURE_PARTS` (legacy) when no draped garments exist (or `'always'`). Default `'auto'`. */
  skinFallback?: 'auto' | 'always' | 'never';
  /** Subset of mesh names to carve. When omitted, carves all draped garments (excluding belts). */
  targetMeshes?: readonly string[];
}

export interface GarmentCarveStats {
  name: string;
  vertices: number;
  activeVertices: number;
  expandedVertices: number;
  trimmedVertices: number;
  meanHeightMm: number;
  maxHeightMm: number;
  minHeightMm: number;
}

export interface HangingDetectionReport {
  /** Significant unmodeled silhouette volume behind torso/sides (suggests a cape/cloak). */
  cape: boolean;
  /** Significant unmodeled silhouette volume filling between legs below crotch (suggests a robe/skirt). */
  robeSkirt: boolean;
  /** Excess observed silhouette pixels outside the base model, as a fraction of observed figure area. */
  residualShare: number;
  capeExcess: number;
  robeSkirtExcess: number;
}

export interface ClothCarveReport {
  mode: 'multi-view' | 'sparse-view';
  fitViews: number;
  checkViews: number;
  beforeFitIou: number;
  afterFitIou: number;
  beforeCheckIou: number | null;
  afterCheckIou: number | null;
  hangingDetected: HangingDetectionReport;
  garments: GarmentCarveStats[];
}

export interface ClothCarveResult {
  outfit: CapturedOutfit;
  report: ClothCarveReport;
}

interface PreparedView {
  yaw: number;
  role: 'fit' | 'check';
  fg: Uint8Array;
  sdf: Float32Array;
  cam: ReturnType<typeof camera>;
  baseMask?: Uint8Array;
  baseDepth?: Float32Array;
}

const HANGING_GARMENTS = new Set(['garment.cloak', 'garment.robe', 'garment.skirt', 'garment.tabard']);
const HORIZONTAL_BIAS_MESHES = new Set([
  'garment.cloak',
  'garment.robe',
  'garment.skirt',
  'garment.tabard',
  'garment.tunic',
]);

function projectPixel(size: number, f: Framing, cam: ReturnType<typeof camera>, p: Vector3): [number, number, number] {
  const tx = p.x - f.target[0];
  const ty = p.y - f.target[1];
  const tz = p.z - f.target[2];
  const s = size / f.orthoScale;
  const x = (tx * cam.right[0] + tz * cam.right[2]) * s + size / 2 - 0.5;
  const y = size / 2 - (tx * cam.up[0] + ty * cam.up[1] + tz * cam.up[2]) * s - 0.5;
  const z = tx * cam.v_to_cam[0] + ty * cam.v_to_cam[1] + tz * cam.v_to_cam[2];
  return [x, y, z];
}

function bilinearSample(field: Float32Array, size: number, f: Framing, cam: ReturnType<typeof camera>, p: Vector3): number {
  const [x, y] = projectPixel(size, f, cam, p);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  if (x0 < 0 || y0 < 0 || x0 >= size - 1 || y0 >= size - 1) return -size;
  const i = y0 * size + x0;
  const u = x - x0;
  const w = y - y0;
  return (field[i] * (1 - u) + field[i + 1] * u) * (1 - w) + (field[i + size] * (1 - u) + field[i + size + 1] * u) * w;
}

/**
 * Computes exact posed world position and posed world direction of a mesh's rest-space vertex normal,
 * using 8-weight skinning when present so carved displacements match rest-space normal application 1:1.
 */
function buildPosedPosAndRestNormals(mesh: Mesh): { positions: Float32Array; normals: Float32Array } {
  const geom = mesh.geometry;
  const posAttr = geom.getAttribute('position') as BufferAttribute;
  const normAttr = geom.getAttribute('normal') as BufferAttribute | undefined;
  const count = posAttr.count;
  const positions = new Float32Array(count * 3);
  const normals = new Float32Array(count * 3);

  const isSkinned = mesh instanceof SkinnedMesh;
  const useSkin8 = isSkinned && Boolean(geom.getAttribute('JOINTS_1') && geom.getAttribute('WEIGHTS_1'));
  if (isSkinned) mesh.skeleton.update();

  const p = new Vector3();
  const n = new Vector3();
  const pPlus = new Vector3();

  if (!normAttr) geom.computeVertexNormals();
  const nAttr = geom.getAttribute('normal') as BufferAttribute;

  // For skinned meshes, transform the rest normal via the linear blend of bone matrices (identical to vertex skinning).
  const boneMats = isSkinned ? mesh.skeleton.boneMatrices : null;
  const sIdx0 = isSkinned ? (geom.getAttribute('skinIndex') as BufferAttribute) : null;
  const sW0 = isSkinned ? (geom.getAttribute('skinWeight') as BufferAttribute) : null;
  const sIdx1 = useSkin8 ? (geom.getAttribute('JOINTS_1') as BufferAttribute) : null;
  const sW1 = useSkin8 ? (geom.getAttribute('WEIGHTS_1') as BufferAttribute) : null;
  const bm = new Matrix4();
  const vTmp = new Vector3();

  const yDamp = HORIZONTAL_BIAS_MESHES.has(mesh.name) ? 0.15 : 1.0;

  for (let i = 0; i < count; i++) {
    if (useSkin8 && mesh instanceof SkinnedMesh) {
      getSkinnedVertex8(mesh, i, p);
    } else if (mesh instanceof SkinnedMesh) {
      mesh.getVertexPosition(i, p);
    } else {
      p.fromBufferAttribute(posAttr, i);
    }
    p.applyMatrix4(mesh.matrixWorld);
    positions[i * 3] = p.x;
    positions[i * 3 + 1] = p.y;
    positions[i * 3 + 2] = p.z;

    n.fromBufferAttribute(nAttr, i);
    n.y *= yDamp;
    if (n.lengthSq() > 1e-10) n.normalize();
    if (isSkinned && boneMats && sIdx0 && sW0) {
      pPlus.set(0, 0, 0);
      const applySet = (idxA: BufferAttribute, wA: BufferAttribute) => {
        for (let k = 0; k < 4; k++) {
          const w = wA.getComponent(i, k);
          if (w <= 1e-6) continue;
          const bi = idxA.getComponent(i, k);
          bm.fromArray(boneMats, bi * 16);
          vTmp.copy(n).transformDirection(bm);
          pPlus.addScaledVector(vTmp, w);
        }
      };
      applySet(sIdx0, sW0);
      if (sIdx1 && sW1) applySet(sIdx1, sW1);
      if (pPlus.lengthSq() > 1e-10) {
        pPlus.transformDirection(mesh.matrixWorld).normalize();
      } else {
        pPlus.copy(n).transformDirection(mesh.matrixWorld).normalize();
      }
    } else {
      pPlus.copy(n).transformDirection(mesh.matrixWorld).normalize();
    }
    normals[i * 3] = pPlus.x;
    normals[i * 3 + 1] = pPlus.y;
    normals[i * 3 + 2] = pPlus.z;
  }

  return { positions, normals };
}

function buildAdjacency(mesh: Mesh): number[][] {
  const count = (mesh.geometry.getAttribute('position') as BufferAttribute).count;
  const sets = Array.from({ length: count }, () => new Set<number>());
  const index = mesh.geometry.getIndex();
  if (index) {
    for (let t = 0; t < index.count; t += 3) {
      const a = index.getX(t);
      const b = index.getX(t + 1);
      const c = index.getX(t + 2);
      sets[a].add(b); sets[a].add(c);
      sets[b].add(a); sets[b].add(c);
      sets[c].add(a); sets[c].add(b);
    }
  }
  return sets.map((s) => [...s]);
}

function maxAzimuthGap(views: readonly PreparedView[]): number {
  if (views.length < 2) return 360;
  const az = views.map((v) => ((v.yaw % 360) + 360) % 360).sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 0; i < az.length; i++) {
    const next = i + 1 < az.length ? az[i + 1] : az[0] + 360;
    maxGap = Math.max(maxGap, next - az[i]);
  }
  return maxGap;
}

/** Detects unmodeled hanging cloth volume (capes behind torso, robes/skirts filling between legs). */
function detectHangingVolume(
  baseSurface: ReturnType<typeof snapshot>,
  framing: Framing,
  views: readonly PreparedView[],
  size: number,
): HangingDetectionReport {
  let totalExcess = 0;
  let totalFg = 0;
  let capeSum = 0;
  let capeViews = 0;
  let robeSum = 0;
  let robeViews = 0;

  for (const v of views) {
    const r = raster(baseSurface, framing, v.yaw, size, false);
    const b = bounds(v.fg, size);
    const h = Math.max(1, b.bottom - b.top + 1);
    const cx = 0.5 * (b.left + b.right);
    let fgCount = 0;
    let excessCount = 0;
    let capeExcessPx = 0;
    let robeExcessPx = 0;

    for (let y = b.top; y <= b.bottom; y++) {
      const fy = (y - b.top) / h;
      for (let x = b.left; x <= b.right; x++) {
        const i = y * size + x;
        if (!v.fg[i]) continue;
        fgCount++;
        if (r.mask[i]) continue;
        excessCount++;
        // Cape zone: shoulder-to-calf band outside core torso silhouette
        if (fy >= 0.22 && fy <= 0.85 && Math.abs(x - cx) >= 0.055 * h) {
          capeExcessPx++;
        }
        // Robe/skirt zone: hip-to-ankle central band between legs
        if (fy >= 0.48 && fy <= 0.88 && Math.abs(x - cx) <= 0.08 * h) {
          robeExcessPx++;
        }
      }
    }

    totalFg += fgCount;
    totalExcess += excessCount;
    if (fgCount > 0) {
      if (Math.abs(Math.sin((v.yaw * Math.PI) / 180)) >= 0.3 || views.length === 1) {
        capeSum += capeExcessPx / fgCount;
        capeViews++;
      }
      if (Math.abs(Math.cos((v.yaw * Math.PI) / 180)) >= 0.45) {
        robeSum += robeExcessPx / fgCount;
        robeViews++;
      }
    }
  }

  const residualShare = totalFg > 0 ? totalExcess / totalFg : 0;
  const capeExcess = capeViews > 0 ? capeSum / capeViews : 0;
  const robeSkirtExcess = robeViews > 0 ? robeSum / robeViews : 0;
  return {
    cape: capeExcess > 0.045,
    robeSkirt: robeSkirtExcess > 0.035,
    residualShare: Number(residualShare.toFixed(4)),
    capeExcess: Number(capeExcess.toFixed(4)),
    robeSkirtExcess: Number(robeSkirtExcess.toFixed(4)),
  };
}

/**
 * Optionally enables hanging garment templates (`outfit.cloak = 'long'` / `outfit.top = 'robe'`)
 * on a recipe when `detectHangingVolume` reports unmodeled cape or robe silhouette volume.
 */
export function suggestHangingRecipe(seed: BodyRecipe, hanging: HangingDetectionReport): BodyRecipe {
  const params = { ...seed.params };
  if (hanging.cape && (!params['outfit.cloak'] || params['outfit.cloak'] === 'none')) {
    params['outfit.cloak'] = 'long';
  }
  if (
    hanging.robeSkirt &&
    params['outfit.top'] !== 'robe' &&
    params['outfit.bottom'] !== 'skirt'
  ) {
    params['outfit.top'] = 'robe';
  }
  return { params, stance: { ...seed.stance } };
}

/**
 * Carves per-vertex cloth residual heights from one or more silhouette views and stores
 * them in a `CapturedOutfit` (`parahuman-outfit/1`) ready to wear on MPFB or legacy models.
 */
export function carveClothResidual(
  human: HumanModel,
  framing: Framing,
  inputs: InputView[],
  options: ClothCarveOptions = {},
): ClothCarveResult {
  const size = options.size ?? DEFAULT_N;
  const ease = options.ease ?? 0.004;
  const maxReachHanging = options.maxReachHanging ?? 0.22;
  const maxReachFitted = options.maxReachFitted ?? 0.065;
  const allowInwardTrim = options.allowInwardTrim ?? true;
  const smoothRounds = options.smoothRounds ?? 4;
  const skinFallback = options.skinFallback ?? 'auto';

  const prepared: PreparedView[] = inputs
    .map((v) => ({ ...v, image: padToSquare(v.image) }))
    .filter((v) => hasFigure(v.image))
    .map((v) => {
      const fg = sampleMask(v.image, size);
      return {
        yaw: v.yaw,
        role: v.role,
        fg,
        sdf: distanceField(fg, size),
        cam: camera(framing, v.yaw),
      };
    });

  const fitViews = prepared.filter((v) => v.role === 'fit');
  const activeViews = fitViews.length > 0 ? fitViews : prepared;
  const checkViews = prepared.filter((v) => v.role === 'check');
  const isMpfb = Boolean(human.skeleton.mpfbRig);
  const fullOrbit = activeViews.length >= 3 && maxAzimuthGap(activeViews) <= 180;

  human.root.updateMatrixWorld(true);
  const baseSurf = snapshot(human, true);

  // Precompute per-view base mask and z-buffer depth for exterior visibility & excess-silhouette gating.
  for (const v of activeViews) {
    const r = raster(baseSurf, framing, v.yaw, size, true);
    v.baseMask = r.mask;
    v.baseDepth = r.depth;
  }

  const measureIou = (surf: ReturnType<typeof snapshot>, views: readonly PreparedView[]): number => {
    if (!views.length) return 0;
    let s = 0;
    for (const v of views) {
      const r = raster(surf, framing, v.yaw, size, false);
      s += overlap(r.mask, v.fg);
    }
    return Number((s / views.length).toFixed(4));
  };

  const beforeFitIou = measureIou(baseSurf, activeViews);
  const beforeCheckIou = checkViews.length ? measureIou(baseSurf, checkViews) : null;
  const hangingDetected = detectHangingVolume(baseSurf, framing, activeViews, size);

  // Pick meshes to carve
  const drapedMeshes: Mesh[] = [];
  for (const [name, mesh] of Object.entries(human.meshes)) {
    if (options.targetMeshes) {
      if (options.targetMeshes.includes(name)) drapedMeshes.push(mesh);
      continue;
    }
    if (name.startsWith('garment.') && name !== 'garment.belt' && name !== 'garment.captured') {
      drapedMeshes.push(mesh);
    }
  }

  const shouldCarveSkin =
    skinFallback === 'always' || (skinFallback === 'auto' && drapedMeshes.length === 0);

  const targetMeshes: Mesh[] = [...drapedMeshes];
  if (shouldCarveSkin) {
    if (isMpfb && human.meshes['body.skin']) {
      targetMeshes.push(human.meshes['body.skin']);
    } else {
      for (const pName of CAPTURE_PARTS) {
        if (human.meshes[pName]) targetMeshes.push(human.meshes[pName]);
      }
    }
  }

  const garmentResiduals: Record<string, CapturedPart> = {};
  const legacyParts: Partial<Record<CapturePart | 'body.skin', CapturedPart>> = {};
  const garmentStats: GarmentCarveStats[] = [];

  // Waist height for distinguishing lower tunic skirt vs fitted upper torso
  const waistY = human.anatomy.waistY;
  const headBottomY = human.anatomy.head.center.y - human.anatomy.head.height * 0.52;
  const ankleY = human.anatomy.ankleY;

  const tol = Math.floor(activeViews.length * 0.1);
  const probe = new Vector3();

  // Keep a working copy of snapshot points to measure after-IoU immediately without full rebuild.
  const displacedPoints = Float32Array.from(baseSurf.points);
  const partStartByName = new Map<string, number>();
  for (const p of baseSurf.parts) partStartByName.set(p.mesh.name, p.start);

  const countOutside = (pt: Vector3): number => {
    let out = 0;
    for (const v of activeViews) {
      if (bilinearSample(v.sdf, size, framing, v.cam, pt) < -0.55) out++;
    }
    return out;
  };

  /** True if `pt` projects onto an observed foreground pixel that is NOT already covered by the base model. */
  const hitsExcessSilhouette = (pt: Vector3): boolean => {
    for (const v of activeViews) {
      if (!v.baseMask) continue;
      const [fx, fy] = projectPixel(size, framing, v.cam, pt);
      const x = Math.round(fx);
      const y = Math.round(fy);
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const idx = y * size + x;
      if (v.fg[idx] && !v.baseMask[idx]) return true;
    }
    return false;
  };

  /** True if vertex `(px,py,pz)` with outward normal `(nx,ny,nz)` is visible on the exterior in at least one active view. */
  const isExteriorVisible = (px: number, py: number, pz: number, nx: number, ny: number, nz: number): boolean => {
    probe.set(px, py, pz);
    for (const v of activeViews) {
      if (!v.baseDepth) continue;
      const dotCam = nx * v.cam.v_to_cam[0] + ny * v.cam.v_to_cam[1] + nz * v.cam.v_to_cam[2];
      if (dotCam < -0.15) continue;
      const [fx, fy, fz] = projectPixel(size, framing, v.cam, probe);
      const x = Math.round(fx);
      const y = Math.round(fy);
      if (x < 0 || y < 0 || x >= size || y >= size) continue;
      const zBuf = v.baseDepth[y * size + x];
      if (zBuf <= fz + 0.028) return true;
    }
    return false;
  };

  for (const mesh of targetMeshes) {
    const { positions, normals } = buildPosedPosAndRestNormals(mesh);
    const nv = positions.length / 3;
    const adjacency = buildAdjacency(mesh);
    const isSkin = mesh.name === 'body.skin' || (CAPTURE_PARTS as readonly string[]).includes(mesh.name);
    const isHanging = HANGING_GARMENTS.has(mesh.name);
    const isTunic = mesh.name === 'garment.tunic';
    const isBoot = mesh.name === 'garment.boots' || mesh.name === 'garment.sneakers';

    // Track boot sole floor height so carved footwear never pushes below y = 0 or shifts floor placement.
    let bootFloorY = 0;
    if (isBoot) {
      let minY = Infinity;
      for (let v = 0; v < nv; v++) {
        const y = positions[v * 3 + 1];
        if (y < minY) minY = y;
      }
      bootFloorY = Number.isFinite(minY) ? Math.max(0, minY) : 0;
    }

    const rawHeights = new Float32Array(nv);

    for (let v = 0; v < nv; v++) {
      const px = positions[v * 3];
      const py = positions[v * 3 + 1];
      const pz = positions[v * 3 + 2];
      const nx = normals[v * 3];
      const ny = normals[v * 3 + 1];
      const nz = normals[v * 3 + 2];

      // On bare skin fallback, never carve head/face or soles
      if (isSkin && (py > headBottomY || py < ankleY * 0.5)) {
        rawHeights[v] = 0;
        continue;
      }

      // Pin footwear soles cleanly at floor level so carved boots never dip below y = 0.
      let bootSoleBlend = 1;
      if (isBoot) {
        if (py <= bootFloorY + 0.022 || (ny < -0.35 && py <= bootFloorY + 0.055)) {
          rawHeights[v] = 0;
          continue;
        }
        if (py < bootFloorY + 0.048) {
          bootSoleBlend = (py - (bootFloorY + 0.022)) / 0.026;
        }
      }

      // Skip occluded interior/under-layer vertices (e.g. trousers hidden under a robe, or inward-facing back-wall vertices).
      if (!isExteriorVisible(px, py, pz, nx, ny, nz)) {
        rawHeights[v] = 0;
        continue;
      }

      // Never allow an inward-pointing normal to march across the body centerline and burst out the far side.
      const baseR = Math.hypot(px, pz);
      const radialDot = baseR > 0.03 ? (nx * px + nz * pz) / baseR : 1;
      if (radialDot < -0.15) {
        rawHeights[v] = 0;
        continue;
      }

      // Compute region-aware max outward reach
      let maxReach = maxReachFitted;
      if (isHanging) {
        maxReach = maxReachHanging;
      } else if (isTunic && py < waistY) {
        maxReach = maxReachHanging * 0.72;
      } else if (isBoot) {
        maxReach = Math.max(maxReachFitted, 0.075) * bootSoleBlend;
      } else if (isSkin) {
        maxReach = maxReachHanging * 0.8;
      }

      // For sparse/single views, weight reach by how grazing (silhouette-forming) the normal is
      // so vertices pointing straight into/away from the camera don't extrude unobservably in Z.
      let viewWeight = 1;
      if (!fullOrbit) {
        let bestSil = 0;
        for (const view of activeViews) {
          const dCam = Math.abs(nx * view.cam.v_to_cam[0] + ny * view.cam.v_to_cam[1] + nz * view.cam.v_to_cam[2]);
          const sil = Math.pow(Math.max(0, 1 - dCam), 1.35);
          if (sil > bestSil) bestSil = sil;
        }
        viewWeight = bestSil;
        maxReach *= viewWeight;
        if (maxReach < 0.002) {
          rawHeights[v] = 0;
          continue;
        }
      }

      probe.set(px, py, pz);
      const baseOutside = countOutside(probe);

      if (baseOutside <= tol) {
        // March outward along the posed rest-normal until hitting the visual hull boundary.
        // Require excess silhouette pixels to appear near the surface (<= 3.5 cm) so an inner/front
        // garment cannot bridge across already-covered pixels to steal a distant cape's silhouette.
        const steps = isHanging ? 44 : 28;
        let reach = 0;
        let lastExcessReach = 0;
        let sawNearExcess = false;
        const nearLimit = Math.min(maxReach, 0.038);
        for (let step = 1; step <= steps; step++) {
          const d = (maxReach * step) / steps;
          const qx = px + nx * d;
          const qy = py + ny * d;
          const qz = pz + nz * d;
          if (isBoot && qy < bootFloorY + 0.002) break;
          if (Math.hypot(qx, qz) < baseR - 0.008) break;
          probe.set(qx, qy, qz);
          if (countOutside(probe) > tol) break;
          reach = d;
          if (hitsExcessSilhouette(probe)) {
            if (d <= nearLimit) sawNearExcess = true;
            if (sawNearExcess) lastExcessReach = d;
          } else if (d > nearLimit && !sawNearExcess) {
            break;
          }
        }
        rawHeights[v] = sawNearExcess && lastExcessReach > 0 ? Math.min(reach, lastExcessReach) : 0;
      } else if (allowInwardTrim && !isSkin) {
        // Base mesh protrudes outside the visual hull: trim inward slightly (capped at -22 mm)
        const maxInward = 0.022 * viewWeight * bootSoleBlend;
        let trim = 0;
        const steps = 12;
        for (let step = 1; step <= steps; step++) {
          const d = (maxInward * step) / steps;
          const qy = py - ny * d;
          if (isBoot && qy < bootFloorY + 0.002) break;
          probe.set(px - nx * d, qy, pz - nz * d);
          trim = -d;
          if (countOutside(probe) <= tol) break;
        }
        rawHeights[v] = trim;
      }
    }

    // Spike suppression: clamp outliers against neighbor median
    const heights = Float32Array.from(rawHeights);
    const scratch = new Float32Array(nv);
    const medianCap = isHanging ? 0.035 : 0.02;
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < nv; i++) {
        const nbrs = adjacency[i];
        if (nbrs.length < 2) {
          scratch[i] = heights[i];
          continue;
        }
        const vals = nbrs.map((j) => heights[j]).sort((a, b) => a - b);
        const med = vals[vals.length >> 1];
        const clamped = Math.max(med - medianCap, Math.min(med + medianCap, heights[i]));
        const raw = rawHeights[i];
        scratch[i] = raw >= 0 ? Math.min(raw, Math.max(0, clamped)) : Math.max(raw, Math.min(0, clamped));
      }
      heights.set(scratch);
    }

    // Laplacian smoothing across mesh adjacency to remove raster stair-stepping,
    // clamped inside the per-vertex visual-hull ceiling so smoothing never bleeds outside any silhouette.
    for (let pass = 0; pass < smoothRounds; pass++) {
      for (let i = 0; i < nv; i++) {
        const nbrs = adjacency[i];
        if (!nbrs.length) {
          scratch[i] = heights[i];
          continue;
        }
        let sum = heights[i] * 2;
        for (const j of nbrs) sum += heights[j];
        const avg = sum / (nbrs.length + 2);
        const raw = rawHeights[i];
        scratch[i] = raw >= 0 ? Math.min(raw, Math.max(0, avg)) : Math.max(raw, Math.min(0, avg));
      }
      heights.set(scratch);
    }

    // Build smooth cover weights in [0, 1] (or [-1, 1] for bare-skin cut shells)
    const cover = new Float32Array(nv);
    if (isSkin) {
      const thresh = Math.max(ease, 0.008);
      for (let i = 0; i < nv; i++) {
        cover[i] = heights[i] > thresh ? Math.min(1, (heights[i] - thresh) / thresh) : -1;
      }
      for (let pass = 0; pass < 3; pass++) {
        for (let i = 0; i < nv; i++) {
          const nbrs = adjacency[i];
          if (!nbrs.length) { scratch[i] = cover[i]; continue; }
          let s = cover[i];
          for (const j of nbrs) s += cover[j];
          scratch[i] = s / (nbrs.length + 1);
        }
        cover.set(scratch);
      }
    } else {
      for (let i = 0; i < nv; i++) {
        const mag = Math.abs(heights[i]);
        if (mag < 0.0012) {
          heights[i] = 0;
          cover[i] = 0;
        } else {
          cover[i] = Math.min(1, mag / 0.004);
        }
      }
      for (let pass = 0; pass < 2; pass++) {
        for (let i = 0; i < nv; i++) {
          const nbrs = adjacency[i];
          if (!nbrs.length) { scratch[i] = cover[i]; continue; }
          let s = cover[i] * 2;
          for (const j of nbrs) s += cover[j];
          scratch[i] = Math.max(0, Math.min(1, s / (nbrs.length + 2)));
        }
        cover.set(scratch);
      }
    }

    // Collect stats and update working snapshot points for instant after-IoU verification
    let activeCount = 0;
    let expandedCount = 0;
    let trimmedCount = 0;
    let sumAbs = 0;
    let maxH = 0;
    let minH = 0;
    const snapStart = partStartByName.get(mesh.name);

    for (let i = 0; i < nv; i++) {
      const h = heights[i];
      const c = isSkin ? Math.max(0, cover[i]) : cover[i];
      const eff = h * c;
      if (Math.abs(eff) >= 0.001) {
        activeCount++;
        sumAbs += Math.abs(eff);
        if (eff > 0) expandedCount++;
        else trimmedCount++;
        if (eff > maxH) maxH = eff;
        if (eff < minH) minH = eff;
        if (snapStart !== undefined) {
          const o = (snapStart + i) * 3;
          displacedPoints[o] += normals[i * 3] * eff;
          displacedPoints[o + 1] += normals[i * 3 + 1] * eff;
          displacedPoints[o + 2] += normals[i * 3 + 2] * eff;
        }
      }
    }

    const partData: CapturedPart = {
      vertices: nv,
      heights: Array.from(heights, (h) => Math.round(h * 1e5) / 1e5),
      cover: Array.from(cover, (c) => Math.round(c * 1e3) / 1e3),
    };

    if (isSkin) {
      legacyParts[mesh.name as CapturePart | 'body.skin'] = partData;
      if (isMpfb) garmentResiduals[mesh.name] = partData;
    } else {
      garmentResiduals[mesh.name] = partData;
    }

    garmentStats.push({
      name: mesh.name,
      vertices: nv,
      activeVertices: activeCount,
      expandedVertices: expandedCount,
      trimmedVertices: trimmedCount,
      meanHeightMm: activeCount ? Number(((sumAbs / activeCount) * 1000).toFixed(2)) : 0,
      maxHeightMm: Number((maxH * 1000).toFixed(2)),
      minHeightMm: Number((minH * 1000).toFixed(2)),
    });
  }

  const afterSurf = { ...baseSurf, points: displacedPoints };
  const afterFitIou = measureIou(afterSurf, activeViews);
  const afterCheckIou = checkViews.length ? measureIou(afterSurf, checkViews) : null;

  const toes = human.meshes['body.foot.L']?.userData.toes !== false;
  const outfit: CapturedOutfit = {
    schema: 'parahuman-outfit/1',
    quality: human.quality,
    toes,
    ease,
    basis: isMpfb ? 'mpfb' : 'legacy',
    parts: legacyParts,
    ...(Object.keys(garmentResiduals).length > 0 ? { garmentResiduals } : {}),
    hangingDetected,
  };

  return {
    outfit,
    report: {
      mode: fullOrbit ? 'multi-view' : 'sparse-view',
      fitViews: activeViews.length,
      checkViews: checkViews.length,
      beforeFitIou,
      afterFitIou,
      beforeCheckIou,
      afterCheckIou,
      hangingDetected,
      garments: garmentStats,
    },
  };
}
