import { Vector3, type PerspectiveCamera } from 'three';
import {
  PARAM_GROUPS,
  PARAMS,
  type HandleSpec,
  type HumanModel,
  type ParamId,
  type RangeParam,
} from '../core';

export interface HandleOverlayOptions {
  getHuman: () => HumanModel;
  getCamera: () => PerspectiveCamera;
  getSize: () => { width: number; height: number };
  onDragStart: () => void;
  onDrag: (id: ParamId, value: number) => void;
  onDragEnd: () => void;
  onSelect: (id: ParamId) => void;
  onHover: (id: ParamId | null) => void;
}

interface HandleItem {
  def: RangeParam;
  spec: HandleSpec;
  el: HTMLButtonElement;
  label: HTMLSpanElement;
  value: HTMLSpanElement;
}

const GROUP_COLOR = new Map(PARAM_GROUPS.map((group) => [group.id, group.color]));

/**
 * DOM-space 3D handles. A handle is anchored to a live bone landmark, so it
 * follows the pose and the current body shape. Dragging projects the pointer
 * delta onto the handle's world axis, which keeps the feel consistent at any
 * camera angle.
 */
export class HandleOverlay {
  private readonly root: HTMLDivElement;
  private readonly items: HandleItem[] = [];
  private enabled = true;
  private context: ReadonlySet<string> | null = null;
  private drag: {
    item: HandleItem;
    startValue: number;
    startX: number;
    startY: number;
    axisX: number;
    axisY: number;
    pixelsPerUnit: number;
    moved: number;
    pointerId: number;
  } | null = null;
  private pendingValue: { id: ParamId; value: number } | null = null;
  private raf = 0;

  constructor(
    container: HTMLElement,
    private readonly options: HandleOverlayOptions,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'handles-layer';
    container.appendChild(this.root);

    for (const def of PARAMS) {
      if (def.kind !== 'range' || !def.handle) continue;
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'handle';
      el.dataset.param = def.id;
      el.style.setProperty('--handle-color', GROUP_COLOR.get(def.group) ?? '#e6b078');
      el.title = `${def.label}\n${def.description}\n\n${def.affects}`;
      el.setAttribute('aria-label', `${def.label} handle. Drag to adjust.`);
      const dot = document.createElement('span');
      dot.className = 'handle-dot';
      const label = document.createElement('span');
      label.className = 'handle-label';
      const text = document.createElement('span');
      text.className = 'handle-text';
      text.textContent = def.label;
      const value = document.createElement('span');
      value.className = 'handle-value';
      label.append(text, value);
      el.append(dot, label);
      const spec = def.handle;
      if (!spec) continue;
      el.addEventListener('pointerdown', (event) => this.onPointerDown(event, { def, spec, el, label, value }));
      el.addEventListener('pointerenter', () => {
        this.options.onHover(def.id);
        el.classList.add('is-hovered');
      });
      el.addEventListener('pointerleave', () => {
        if (!this.drag) this.options.onHover(null);
        el.classList.remove('is-hovered');
      });
      el.addEventListener('click', (event) => event.stopPropagation());
      this.root.appendChild(el);
      this.items.push({ def, spec, el, label, value });
    }
  }

  private onPointerDown(event: PointerEvent, item: HandleItem): void {
    if (!this.enabled || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const human = this.options.getHuman();
    const camera = this.options.getCamera();
    const anchor = human.getLandmarkWorld(item.spec.landmark);
    const axis = new Vector3(
      item.spec.axis === 'x' ? 1 : 0,
      item.spec.axis === 'y' ? 1 : 0,
      item.spec.axis === 'z' ? 1 : 0,
    );
    const { width, height } = this.options.getSize();
    const p0 = anchor.clone().project(camera);
    const p1 = anchor.clone().addScaledVector(axis, 0.35).project(camera);
    const dx = (p1.x - p0.x) * 0.5 * width;
    const dy = -(p1.y - p0.y) * 0.5 * height;
    const length = Math.hypot(dx, dy);
    const startValue = human.params[item.def.id] as number;
    this.drag = {
      item,
      startValue,
      startX: event.clientX,
      startY: event.clientY,
      axisX: length > 3 ? dx / length : 0,
      axisY: length > 3 ? dy / length : -1,
      pixelsPerUnit: Math.max(12, length / 0.35),
      moved: 0,
      pointerId: event.pointerId,
    };
    item.el.setPointerCapture(event.pointerId);
    item.el.classList.add('is-dragging');
    item.value.textContent = this.format(item.def, startValue);
    this.options.onDragStart();
    const move = (e: PointerEvent): void => this.onPointerMove(e);
    const up = (e: PointerEvent): void => {
      this.onPointerUp(e);
      item.el.removeEventListener('pointermove', move);
      item.el.removeEventListener('pointerup', up);
      item.el.removeEventListener('pointercancel', up);
    };
    item.el.addEventListener('pointermove', move);
    item.el.addEventListener('pointerup', up);
    item.el.addEventListener('pointercancel', up);
  }

  private onPointerMove(event: PointerEvent): void {
    if (!this.drag) return;
    event.preventDefault();
    const dx = event.clientX - this.drag.startX;
    const dy = event.clientY - this.drag.startY;
    this.drag.moved = Math.max(this.drag.moved, Math.hypot(dx, dy));
    const projected = dx * this.drag.axisX + dy * this.drag.axisY;
    const def = this.drag.item.def;
    const raw = this.drag.startValue + (projected / this.drag.pixelsPerUnit) * this.drag.item.spec.gain;
    const stepped = Math.round(raw / def.step) * def.step;
    const value = Math.min(def.max, Math.max(def.min, Number(stepped.toFixed(4))));
    this.drag.item.value.textContent = this.format(def, value);
    this.pendingValue = { id: def.id, value };
    if (!this.raf) {
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        if (this.pendingValue) {
          this.options.onDrag(this.pendingValue.id, this.pendingValue.value);
          this.pendingValue = null;
        }
      });
    }
  }

  private onPointerUp(event: PointerEvent): void {
    if (!this.drag) return;
    const item = this.drag.item;
    const wasClick = this.drag.moved < 4;
    this.drag = null;
    item.el.classList.remove('is-dragging');
    item.value.textContent = '';
    this.options.onDragEnd();
    if (wasClick) this.options.onSelect(item.def.id);
    void event;
  }

  private format(def: RangeParam, value: number): string {
    if (def.display === 'percent') return `${Math.round(value * 100)}%`;
    if (def.display === 'meters') return `${value.toFixed(2)} m`;
    if (def.display === 'degrees') return `${value.toFixed(1)}°`;
    return value.toFixed(Math.max(0, Math.min(3, String(def.step).split('.')[1]?.length ?? 2)));
  }

  setContext(groups: readonly string[] | null): void {
    this.context = groups ? new Set(groups) : null;
    this.update();
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    this.root.classList.toggle('is-hidden', !enabled);
    if (!enabled) this.options.onHover(null);
  }

  get isEnabled(): boolean {
    return this.enabled;
  }

  update(): void {
    if (!this.enabled) return;
    const human = this.options.getHuman();
    const camera = this.options.getCamera();
    const { width, height } = this.options.getSize();
    for (const item of this.items) {
      const anchor = human.getLandmarkWorld(item.spec.landmark);
      const projected = anchor.clone().project(camera);
      const x = (projected.x * 0.5 + 0.5) * width;
      const y = (-projected.y * 0.5 + 0.5) * height;
      const inContext = !this.context || this.context.has(item.def.group);
      const visible = inContext && projected.z < 1 && x > -80 && x < width + 80 && y > 40 && y < height + 40;
      item.el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      item.el.classList.toggle('is-hidden', !visible);
      item.el.classList.toggle('flip', x < width * 0.5 - 30);
    }
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.root.remove();
    this.items.length = 0;
  }
}
