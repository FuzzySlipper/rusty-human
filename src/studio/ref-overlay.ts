import * as THREE from 'three';

export type ReferenceLayer = 'over' | 'behind';

export interface ReferenceBounds {
  /** Normalized tight foreground bounds in [0, 1] image coordinates. */
  u0: number;
  u1: number;
  v0: number;
  v1: number;
  /** Centerline X (head/torso weighted) in [0, 1]. */
  uCenter: number;
  /** True when tight foreground bounds were detected from pixels; false for full-frame fallback. */
  detected: boolean;
}

export interface ReferenceGhostState {
  url: string | null;
  loaded: boolean;
  visible: boolean;
  opacity: number;
  layer: ReferenceLayer;
  scale: number;
  offsetX: number;
  offsetY: number;
  anchorHeightM: number;
  bounds: ReferenceBounds;
}

const DEFAULT_BOUNDS: ReferenceBounds = {
  u0: 0,
  u1: 1,
  v0: 0,
  v1: 1,
  uCenter: 0.5,
  detected: false,
};

function detectForegroundBounds(img: HTMLImageElement): ReferenceBounds {
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  if (!natW || !natH) return { ...DEFAULT_BOUNDS };

  try {
    const maxDim = 512;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const w = Math.max(8, Math.round(natW * scale));
    const h = Math.max(8, Math.round(natH * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return { ...DEFAULT_BOUNDS };
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    // Check if the image carries real alpha transparency.
    let transparentCount = 0;
    const total = w * h;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 240) transparentCount++;
    }
    const useAlpha = transparentCount > total * 0.02;

    // Sample the 4 corners (5x5 patches) as background color prototypes for opaque paintings.
    const corners: Array<[number, number, number]> = [];
    if (!useAlpha) {
      const patch = Math.max(2, Math.min(6, Math.floor(Math.min(w, h) * 0.03)));
      const origins: Array<[number, number]> = [
        [0, 0],
        [w - patch, 0],
        [0, h - patch],
        [w - patch, h - patch],
      ];
      for (const [ox, oy] of origins) {
        let r = 0, g = 0, b = 0, c = 0;
        for (let y = oy; y < oy + patch; y++) {
          for (let x = ox; x < ox + patch; x++) {
            const idx = (y * w + x) * 4;
            r += data[idx];
            g += data[idx + 1];
            b += data[idx + 2];
            c++;
          }
        }
        if (c > 0) corners.push([r / c, g / c, b / c]);
      }
    }

    const rowCounts = new Uint32Array(h);
    const colCounts = new Uint32Array(w);
    const fgMask = new Uint8Array(total);
    const distSqThresh = 28 * 28;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = (y * w + x) * 4;
        let isFg = false;
        if (useAlpha) {
          isFg = data[idx + 3] >= 24;
        } else {
          const r = data[idx], g = data[idx + 1], b = data[idx + 2];
          let minD2 = Infinity;
          for (const [cr, cg, cb] of corners) {
            const dr = r - cr, dg = g - cg, db = b - cb;
            const d2 = dr * dr + dg * dg + db * db;
            if (d2 < minD2) minD2 = d2;
          }
          isFg = minD2 > distSqThresh;
        }
        if (isFg) {
          fgMask[y * w + x] = 1;
          rowCounts[y]++;
          colCounts[x]++;
        }
      }
    }

    const minRowPx = Math.max(2, Math.round(w * 0.008));
    const minColPx = Math.max(2, Math.round(h * 0.008));
    let minY = 0, maxY = h - 1, minX = 0, maxX = w - 1;
    let foundY = false, foundX = false;
    for (let y = 0; y < h; y++) {
      if (rowCounts[y] >= minRowPx) { minY = y; foundY = true; break; }
    }
    for (let y = h - 1; y >= minY; y--) {
      if (rowCounts[y] >= minRowPx) { maxY = y; break; }
    }
    for (let x = 0; x < w; x++) {
      if (colCounts[x] >= minColPx) { minX = x; foundX = true; break; }
    }
    for (let x = w - 1; x >= minX; x--) {
      if (colCounts[x] >= minColPx) { maxX = x; break; }
    }

    if (!foundY || !foundX || maxY - minY < h * 0.12 || maxX - minX < w * 0.04) {
      return { ...DEFAULT_BOUNDS };
    }

    // Estimate torso/head horizontal centerline from the upper 60% of the figure so held weapons or wide capes
    // don't drag the body centerline off world X = 0.
    const bandY0 = minY + Math.floor((maxY - minY) * 0.04);
    const bandY1 = minY + Math.floor((maxY - minY) * 0.62);
    const xHist = new Uint32Array(w);
    let bandTotal = 0;
    for (let y = bandY0; y <= bandY1; y++) {
      const rowOff = y * w;
      for (let x = minX; x <= maxX; x++) {
        if (fgMask[rowOff + x]) {
          xHist[x]++;
          bandTotal++;
        }
      }
    }

    let uCenter = ((minX + maxX + 1) * 0.5) / w;
    if (bandTotal > 20) {
      const half = bandTotal * 0.5;
      let acc = 0;
      for (let x = minX; x <= maxX; x++) {
        acc += xHist[x];
        if (acc >= half) {
          uCenter = (x + 0.5) / w;
          break;
        }
      }
    }

    return {
      u0: minX / w,
      u1: (maxX + 1) / w,
      v0: minY / h,
      v1: (maxY + 1) / h,
      uCenter,
      detected: true,
    };
  } catch {
    // Tainted cross-origin canvas fallback — keep full image bounds cleanly.
    return { ...DEFAULT_BOUNDS };
  }
}

export interface ReferenceGhostCallbacks {
  onLoad?: (state: ReferenceGhostState) => void;
  onError?: (url: string) => void;
}

/**
 * World-anchored translucent reference painting overlay for tracing proportions
 * and garment silhouettes directly in the 3D viewport (best paired with Front Ortho 0° lock).
 */
export class ReferenceGhostOverlay {
  private readonly layerEl: HTMLDivElement;
  private readonly imgEl: HTMLImageElement;
  private readonly guidesEl: HTMLDivElement;
  private readonly floorGuideEl: HTMLDivElement;
  private readonly crownGuideEl: HTMLDivElement;
  private readonly centerGuideEl: HTMLDivElement;
  private readonly tmpFoot = new THREE.Vector3(0, 0, 0);
  private readonly tmpCrown = new THREE.Vector3(0, 1.78, 0);

  private url: string | null = null;
  private objectUrl: string | null = null;
  private loaded = false;
  private visible = false;
  private opacity = 0.45;
  private layer: ReferenceLayer = 'over';
  private scale = 1.0;
  private offsetX = 0;
  private offsetY = 0;
  private anchorHeightM = 1.78;
  private bounds: ReferenceBounds = { ...DEFAULT_BOUNDS };

  constructor(
    container: HTMLElement,
    private readonly callbacks: ReferenceGhostCallbacks = {},
  ) {
    this.layerEl = document.createElement('div');
    this.layerEl.className = 'ref-ghost-layer is-over is-hidden';

    this.imgEl = document.createElement('img');
    this.imgEl.className = 'ref-ghost-img';
    this.imgEl.alt = 'Reference character painting ghost overlay';
    this.imgEl.draggable = false;

    this.guidesEl = document.createElement('div');
    this.guidesEl.className = 'ref-ghost-guides';
    this.floorGuideEl = document.createElement('div');
    this.floorGuideEl.className = 'ref-guide-h ref-guide-floor';
    this.crownGuideEl = document.createElement('div');
    this.crownGuideEl.className = 'ref-guide-h ref-guide-crown';
    this.centerGuideEl = document.createElement('div');
    this.centerGuideEl.className = 'ref-guide-v ref-guide-center';
    this.guidesEl.append(this.floorGuideEl, this.crownGuideEl, this.centerGuideEl);

    this.layerEl.append(this.imgEl, this.guidesEl);
    container.appendChild(this.layerEl);

    this.imgEl.addEventListener('load', () => {
      this.loaded = true;
      this.bounds = detectForegroundBounds(this.imgEl);
      this.syncDom();
      this.callbacks.onLoad?.(this.getState());
    });
    this.imgEl.addEventListener('error', () => {
      this.loaded = false;
      this.syncDom();
      if (this.url) this.callbacks.onError?.(this.url);
    });
  }

  getState(): ReferenceGhostState {
    return {
      url: this.url,
      loaded: this.loaded,
      visible: this.visible,
      opacity: this.opacity,
      layer: this.layer,
      scale: this.scale,
      offsetX: this.offsetX,
      offsetY: this.offsetY,
      anchorHeightM: this.anchorHeightM,
      bounds: { ...this.bounds },
    };
  }

  get hasImage(): boolean {
    return Boolean(this.url && this.loaded);
  }

  get isVisible(): boolean {
    return this.visible && this.loaded;
  }

  setImageUrl(url: string | null, anchorHeightM?: number): void {
    if (this.objectUrl) {
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
    if (anchorHeightM !== undefined && Number.isFinite(anchorHeightM) && anchorHeightM > 0.3) {
      this.anchorHeightM = anchorHeightM;
    }
    if (!url || !url.trim()) {
      this.url = null;
      this.loaded = false;
      this.visible = false;
      this.imgEl.removeAttribute('src');
      this.syncDom();
      return;
    }
    this.url = url.trim();
    this.loaded = false;
    this.visible = true;
    this.scale = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
    this.bounds = { ...DEFAULT_BOUNDS };
    if (/^https?:\/\//i.test(this.url)) {
      this.imgEl.crossOrigin = 'anonymous';
    } else {
      this.imgEl.removeAttribute('crossorigin');
    }
    this.imgEl.src = this.url;
    this.syncDom();
  }

  setFile(file: File, anchorHeightM?: number): void {
    const objUrl = URL.createObjectURL(file);
    this.setImageUrl(objUrl, anchorHeightM);
    this.objectUrl = objUrl;
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.syncDom();
  }

  setOpacity(opacity: number): void {
    this.opacity = Math.max(0, Math.min(1, opacity));
    this.imgEl.style.opacity = this.opacity.toFixed(3);
  }

  setLayer(layer: ReferenceLayer): void {
    this.layer = layer;
    this.layerEl.classList.toggle('is-over', layer === 'over');
    this.layerEl.classList.toggle('is-behind', layer === 'behind');
  }

  setScale(scale: number): void {
    this.scale = Math.max(0.5, Math.min(1.6, scale));
  }

  setOffset(offsetX: number, offsetY: number): void {
    this.offsetX = Math.max(-0.5, Math.min(0.5, offsetX));
    this.offsetY = Math.max(-0.4, Math.min(0.4, offsetY));
  }

  /** Re-anchor the reference painting's detected sole-to-crown bounds to the current 3D figure height and X=0 centerline. */
  autoAlign(humanHeightM: number): void {
    if (Number.isFinite(humanHeightM) && humanHeightM > 0.3) {
      this.anchorHeightM = humanHeightM;
    }
    this.scale = 1.0;
    this.offsetX = 0;
    this.offsetY = 0;
    if (this.loaded) {
      this.bounds = detectForegroundBounds(this.imgEl);
    }
  }

  private syncDom(): void {
    const show = this.visible && this.loaded;
    this.layerEl.classList.toggle('is-hidden', !show);
    this.layerEl.classList.toggle('is-over', this.layer === 'over');
    this.layerEl.classList.toggle('is-behind', this.layer === 'behind');
    this.imgEl.style.opacity = this.opacity.toFixed(3);
  }

  update(projectWorld: (point: THREE.Vector3) => { x: number; y: number }): void {
    if (!this.visible || !this.loaded) return;
    const natW = this.imgEl.naturalWidth;
    const natH = this.imgEl.naturalHeight;
    if (!natW || !natH) return;

    this.tmpFoot.set(0, 0, 0);
    this.tmpCrown.set(0, this.anchorHeightM, 0);
    const pFoot = projectWorld(this.tmpFoot);
    const pCrown = projectWorld(this.tmpCrown);

    const worldPxH = pFoot.y - pCrown.y;
    if (worldPxH < 24) return;

    const targetPxH = worldPxH * this.scale;
    const fgFracV = Math.max(0.12, this.bounds.v1 - this.bounds.v0);
    const imgH = targetPxH / fgFracV;
    const imgW = imgH * (natW / natH);

    const cx = (pFoot.x + pCrown.x) * 0.5;
    const left = cx - this.bounds.uCenter * imgW + this.offsetX * worldPxH;
    const top = pFoot.y - this.bounds.v1 * imgH + this.offsetY * worldPxH;

    this.imgEl.style.width = `${imgW.toFixed(1)}px`;
    this.imgEl.style.height = `${imgH.toFixed(1)}px`;
    this.imgEl.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;

    this.floorGuideEl.style.top = `${pFoot.y.toFixed(1)}px`;
    this.crownGuideEl.style.top = `${pCrown.y.toFixed(1)}px`;
    this.centerGuideEl.style.left = `${cx.toFixed(1)}px`;
  }

  dispose(): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.layerEl.remove();
  }
}
