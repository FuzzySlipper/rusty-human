import { HeroicComparisonControl } from './heroic-comparison';
import {
  PARAMS,
  PARAM_GROUPS,
  POSE_PRESETS,
  boneLabel,
  inspectHuman,
  inspectBodyBuild,
  inspectHand,
  type BoneId,
  type EnumParam,
  type HumanModel,
  type ParamDef,
  type ParamGroupId,
  type ParamId,
  type ParamValue,
  type PoseName,
  type PortraitStance,
  type RangeParam,
  type Side,
} from '../core';

export type InspectorTab = 'body' | 'face' | 'style' | 'outfit' | 'pose';

export type PortraitAngleKey = 'arms' | 'armPitch' | 'elbowFlex' | 'forearms' | 'palmFacing' | 'toeOut' | 'legs';

export interface InspectorOptions {
  getHuman: () => HumanModel;
  onParam: (id: ParamId, value: ParamValue, commit: boolean) => void;
  onPosePreset: (name: PoseName) => void;
  onPortraitAngle: (key: PortraitAngleKey, degrees: number) => void;
  onPortraitPatch?: (patch: Partial<PortraitStance>) => void;
  onHandCurl: (side: Side, value: number) => void;
  onFrameHand: (side: Side) => void;
  onExportHand: (side: Side) => Promise<void>;
  onBoneRotation: (bone: BoneId, euler: [number, number, number]) => void;
  onResetPose: () => void;
  onResetJoint: (bone: BoneId) => void;
  onHoverParam: (id: ParamId | null) => void;
  onTab: (tab: InspectorTab) => void;
}

const TAB_GROUPS: Record<Exclude<InspectorTab, 'pose'>, ParamGroupId[]> = {
  body: ['frame', 'body'],
  face: ['head'],
  style: ['style'],
  outfit: ['outfit'],
};

const TABS: Array<{ id: InspectorTab; label: string }> = [
  { id: 'body', label: 'Body' },
  { id: 'face', label: 'Face' },
  { id: 'style', label: 'Style' },
  { id: 'outfit', label: 'Outfit' },
  { id: 'pose', label: 'Pose' },
];

const GROUP_LABEL = new Map(PARAM_GROUPS.map((group) => [group.id, group]));
const GROUP_COLOR = new Map(PARAM_GROUPS.map((group) => [group.id, group.color]));

interface RowBinding {
  def: ParamDef;
  valueEl: HTMLElement;
  range?: HTMLInputElement;
  swatches?: HTMLButtonElement[];
  enumButtons?: Array<{ value: string; el: HTMLButtonElement }>;
  nativeColor?: HTMLInputElement;
}

function formatValue(def: ParamDef, value: ParamValue): string {
  if (typeof value !== 'number') {
    if (def.kind === 'enum') return def.options.find((option) => option.value === value)?.label ?? String(value);
    return String(value);
  }
  if (def.kind !== 'range') return String(value);
  if (def.display === 'percent') return `${Math.round(value * 100)}%`;
  if (def.display === 'meters') return `${value.toFixed(2)} m`;
  if (def.display === 'degrees') return `${value.toFixed(1)}°`;
  const decimals = Math.min(3, Math.max(0, String(def.step).split('.')[1]?.length ?? 0));
  return value.toFixed(decimals);
}

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export class Inspector {
  private readonly root: HTMLElement;
  private readonly searchEl: HTMLInputElement;
  private readonly bodyEl: HTMLDivElement;
  private readonly footerEl: HTMLDivElement;
  private readonly footerDefault = 'Drag a handle or slider. Shape and pose update live.';
  private activeTab: InspectorTab = 'body';
  private activePose: PoseName | null = 'a-pose';
  private selectedBone: BoneId = 'upperarm.L';
  private search = '';
  private readonly rows = new Map<ParamId, RowBinding>();
  private readonly tabButtons = new Map<InspectorTab, HTMLButtonElement>();
  private poseSliders: Array<{ axis: 0 | 1 | 2; input: HTMLInputElement; valueEl: HTMLElement }> = [];
  private boneSelect: HTMLSelectElement | null = null;
  private reference?: HeroicComparisonControl;
  private hoveredRow: ParamId | null = null;

  constructor(
    container: HTMLElement,
    private readonly options: InspectorOptions,
  ) {
    this.root = container;
    this.root.innerHTML = '';

    const header = element('div', 'inspector-header');
    const eyebrow = element('div', 'eyebrow', 'HANDLE INSPECTOR');
    const tabs = element('div', 'inspector-tabs');
    for (const tab of TABS) {
      const button = element('button', 'inspector-tab', tab.label);
      button.dataset.tab = tab.id;
      button.type = 'button';
      button.addEventListener('click', () => this.setTab(tab.id));
      tabs.appendChild(button);
      this.tabButtons.set(tab.id, button);
    }
    header.append(eyebrow, tabs);

    const searchWrap = element('div', 'inspector-search');
    const searchIcon = element('span', 'search-icon');
    searchIcon.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="m10.4 10.4 3.2 3.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
    this.searchEl = element('input', 'search-input');
    this.searchEl.type = 'search';
    this.searchEl.placeholder = 'Find a handle…';
    this.searchEl.setAttribute('aria-label', 'Search handles');
    this.searchEl.addEventListener('input', () => {
      this.search = this.searchEl.value.trim().toLowerCase();
      this.render();
    });
    searchWrap.append(searchIcon, this.searchEl);

    const body = element('div', 'inspector-body');
    this.bodyEl = body;

    const footer = element('div', 'inspector-footer');
    this.footerEl = footer;
    this.footerEl.textContent = this.footerDefault;

    this.root.append(header, searchWrap, body, footer);
    this.render();
  }

  get activeTabId(): InspectorTab {
    return this.activeTab;
  }

  setTab(tab: InspectorTab): void {
    if (this.activeTab === tab) return;
    this.activeTab = tab;
    this.options.onTab(tab);
    this.render();
    if (tab !== 'pose') {
      this.footerEl.textContent = GROUP_LABEL.get(TAB_GROUPS[tab][0])?.hint ?? this.footerDefault;
      setTimeout(() => { if (this.footerEl.textContent !== this.footerDefault) this.footerEl.textContent = this.footerDefault; }, 2800);
    }
  }

  focusParam(id: ParamId): void {
    const def = PARAMS.find((param) => param.id === id);
    if (!def) return;
    const tab = this.tabForGroup(def.group);
    if (this.activeTab !== tab) {
      this.activeTab = tab;
      this.options.onTab(tab);
      this.render();
    }
    this.setHovered(id, true);
    const row = this.bodyEl.querySelector<HTMLElement>(`[data-param-id="${id}"]`);
    if (row) {
      row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      row.classList.remove('is-flash');
      requestAnimationFrame(() => row.classList.add('is-flash'));
    }
  }

  setParamValue(id: ParamId, value: ParamValue): void {
    const binding = this.rows.get(id);
    if (!binding) return;
    binding.valueEl.textContent = formatValue(binding.def, value);
    if (binding.range && typeof value === 'number') {
      if (document.activeElement !== binding.range) binding.range.value = String(value);
    }
    if (binding.swatches) {
      binding.swatches.forEach((swatch) => {
        swatch.classList.toggle('is-active', (swatch.dataset.value ?? '').toLowerCase() === String(value).toLowerCase());
      });
    }
    if (binding.enumButtons) {
      binding.enumButtons.forEach((entry) => entry.el.classList.toggle('is-active', entry.value === String(value)));
    }
    if (binding.nativeColor) binding.nativeColor.value = String(value);
  }

  setHovered(id: ParamId | null, fromOutside = false): void {
    if (this.hoveredRow === id) {
      if (!fromOutside) return;
    }
    this.hoveredRow = id;
    for (const [rowId, binding] of this.rows) {
      const row = binding.valueEl.closest('.param-row');
      row?.classList.toggle('is-linked', rowId === id);
    }
    const def = id ? PARAMS.find((param) => param.id === id) : null;
    if (def) {
      this.footerEl.innerHTML = '';
      const title = element('strong', 'footer-title', def.label);
      const desc = element('span', 'footer-desc', def.description);
      const affects = element('span', 'footer-affects', `Drives: ${def.affects}`);
      this.footerEl.append(title, desc, affects);
      this.options.onHoverParam(id);
    } else {
      this.footerEl.textContent = this.footerDefault;
      this.options.onHoverParam(null);
    }
  }

  setSelectedBone(bone: BoneId): void {
    this.selectedBone = bone;
    this.activePose = null;
    if (this.boneSelect) this.boneSelect.value = bone;
    this.refreshPose();
    if (this.activeTab !== 'pose') this.setTab('pose');
  }

  setActivePose(name: PoseName | null): void {
    this.activePose = name;
    this.refreshPose();
  }

  refreshPose(): void {
    if (this.activeTab !== 'pose') return;
    const measurement = this.bodyEl.querySelector<HTMLOutputElement>('.pose-measurement');
    if (measurement) measurement.value = '';
    const human = this.options.getHuman();
    const panel = this.bodyEl.querySelector<HTMLElement>('[data-portrait-controls]');
    const stance = human.portraitStance;
    if (panel) {
      panel.hidden = !stance;
      if (stance)
        for (const key of ['arms', 'armPitch', 'elbowFlex', 'forearms', 'palmFacing', 'toeOut', 'legs'] as const) {
          const slider = panel.querySelector<HTMLInputElement>(`[data-portrait-angle="${key}"]`);
          const output = panel.querySelector<HTMLOutputElement>(`[data-angle-value="${key}"]`);
          if (slider && output) {
            slider.value = String(stance[key]);
            output.value = `${stance[key]}°`;
          }
        }
    }
    const rotation = human.getBoneRotation(this.selectedBone);
    for (const side of ['L', 'R'] as const) {
      const input = this.bodyEl.querySelector<HTMLInputElement>(`[data-hand-curl="${side}"]`);
      const output = this.bodyEl.querySelector<HTMLOutputElement>(`[data-curl-value="${side}"]`);
      const value = human.getHandCurl(side);
      if (input && output) {
        if (value !== null) input.value = String(Math.round(value * 100));
        output.value = value === null ? 'Custom joints' : Math.round(value * 100) + '%';
        input.setAttribute('aria-valuetext', output.value);
      }
    }
    for (const slider of this.poseSliders) {
      slider.input.value = String(Math.round(rotation[slider.axis]));
      slider.valueEl.textContent = `${Math.round(rotation[slider.axis])}°`;
    }
    const presetButtons = this.bodyEl.querySelectorAll<HTMLButtonElement>('[data-pose]');
    presetButtons.forEach((button) => button.classList.toggle('is-active', button.dataset.pose === this.activePose));
  }

  clearBuildComparison(): void { this.reference?.clear(); }

  refreshAll(): void {
    this.render();
  }

  private tabForGroup(group: ParamGroupId): InspectorTab {
    for (const [tab, groups] of Object.entries(TAB_GROUPS) as Array<[Exclude<InspectorTab, 'pose'>, ParamGroupId[]]>) {
      if (groups.includes(group)) return tab;
    }
    return 'body';
  }

  private render(): void {
    this.reference?.clear();
    this.reference = undefined;
    this.bodyEl.innerHTML = '';
    this.rows.clear();
    for (const [id, button] of this.tabButtons) button.classList.toggle('is-active', id === this.activeTab);

    if (this.search) {
      this.renderSearchResults();
      return;
    }
    if (this.activeTab === 'pose') {
      this.renderPose();
      this.refreshPose();
      return;
    }
    this.renderGroups(TAB_GROUPS[this.activeTab]);
  }

  private renderGroups(groupIds: readonly ParamGroupId[]): void {
    const human = this.options.getHuman();
    if ((groupIds.includes('frame') || groupIds.includes('outfit')) && human.editLine) {
      this.renderEditLine(human);
    }
    for (const groupId of groupIds) {
      const group = GROUP_LABEL.get(groupId);
      if (!group) continue;
      const params = PARAMS.filter((param) => param.group === groupId);
      if (!params.length) continue;
      const groupEl = element('section', 'param-group');
      const head = element('button', 'group-head');
      head.type = 'button';
      const dot = element('span', 'group-dot');
      dot.style.background = group.color;
      const label = element('span', 'group-label', group.label);
      const count = element('span', 'group-count', String(params.length));
      head.append(dot, label, count);
      const content = element('div', 'group-content');
      head.addEventListener('click', () => groupEl.classList.toggle('is-collapsed'));
      groupEl.append(head, content);

      let currentSection = '';
      for (const def of params) {
        if (def.section !== currentSection) {
          currentSection = def.section;
          content.appendChild(element('div', 'section-label', currentSection));
        }
        content.appendChild(this.createParamRow(def));
        if (def.id === 'body.chestShape') {
          this.reference = new HeroicComparisonControl(this.options.getHuman);
          content.appendChild(this.reference.element);
        }
      }
      this.bodyEl.appendChild(groupEl);
    }
  }

  private renderEditLine(human: HumanModel): void {
    const line = human.editLine;
    if (!line) return;
    const panel = element('section', 'param-group');
    const head = element('div', 'group-head');
    const dot = element('span', 'group-dot');
    dot.style.background = '#79c8b4';
    head.append(
      dot,
      element('span', 'group-title', 'Edit Line (MPFB)'),
      element('span', 'group-count', `${line.evaluatedSteps}/${line.totalSteps}`),
    );
    const body = element('div', 'group-body');
    const strip = element('div', 'enum-group');
    const top = human.params['outfit.top'];
    const bot = human.params['outfit.bottom'];
    const hasGarments = line.steps.some((s) => s.stage === 'garment')
      || top === 'tunic' || top === 'robe' || top === 'shirt' || top === 'jerkin'
      || bot === 'trousers' || bot === 'breeches' || bot === 'skirt'
      || human.params['outfit.cloak'] !== 'none'
      || human.params['outfit.armor'] !== 'none'
      || human.params['outfit.shoes'] === 'riding-boots';
    const labels: Array<[number | null, string]> = hasGarments
      ? [
          [0, '0 Base'],
          [1, '1 Arch'],
          [2, '2 Macro'],
          [3, '3 Bust'],
          [4, '4 Detail'],
          [6, '6 Body'],
          [null, 'Full'],
        ]
      : [
          [0, '0 Base'],
          [1, '1 Arch'],
          [2, '2 Macro'],
          [3, '3 Bust'],
          [4, '4 Detail'],
          [null, '5 Full'],
        ];
    for (const [stepIdx, label] of labels) {
      const btn = element('button', 'enum-button', label);
      btn.type = 'button';
      btn.classList.toggle('is-active', human.editLineStep === stepIdx);
      btn.addEventListener('click', () => {
        human.setEditLineStep(stepIdx);
        this.render();
      });
      strip.appendChild(btn);
    }
    const summary = element('div', 'param-hint');
    summary.style.fontSize = '11px';
    summary.style.opacity = '0.8';
    summary.style.marginTop = '6px';
    summary.textContent = line.steps
      .map((s) => `${s.index}:${s.stage}${s.maxDisplacementMm > 0 ? ` (${s.maxDisplacementMm}mm)` : ''}`)
      .join(' → ');
    body.append(strip, summary);
    panel.append(head, body);
    this.bodyEl.appendChild(panel);
  }

  private renderSearchResults(): void {
    const matches = PARAMS.filter((def) => {
      const haystack = `${def.label} ${def.id} ${def.description} ${def.affects} ${def.section}`.toLowerCase();
      return haystack.includes(this.search);
    });
    if (!matches.length) {
      const empty = element('div', 'empty-state');
      empty.innerHTML = '<strong>No handles found</strong><span>Try “waist”, “hair”, “chest” or “mouth”.</span>';
      this.bodyEl.appendChild(empty);
      return;
    }
    const header = element('div', 'search-results-label', `${matches.length} handles`);
    this.bodyEl.appendChild(header);
    for (const def of matches) {
      const group = GROUP_LABEL.get(def.group);
      const row = this.createParamRow(def);
      const badge = element('span', 'search-group-badge');
      badge.textContent = group?.label ?? '';
      badge.style.color = GROUP_COLOR.get(def.group) ?? '';
      row.querySelector('.param-head')?.prepend(badge);
      this.bodyEl.appendChild(row);
    }
  }

  private createParamRow(def: ParamDef): HTMLElement {
    const row = element('div', 'param-row');
    row.dataset.paramId = def.id;
    row.title = `${def.description}\n\nDrives: ${def.affects}`;
    const head = element('div', 'param-head');
    const name = element('span', 'param-name', def.label);
    if (def.handle) {
      const handleBadge = element('span', 'handle-badge', '3D');
      handleBadge.title = 'This parameter also has a draggable handle in the viewport.';
      name.appendChild(handleBadge);
    }
    const valueEl = element('span', 'param-value', formatValue(def, this.options.getHuman().params[def.id]));
    head.append(name, valueEl);
    row.appendChild(head);

    const binding: RowBinding = { def, valueEl };

    if (def.kind === 'range') {
      const track = element('div', 'range-wrap');
      const input = element('input', 'param-range');
      input.type = 'range';
      input.min = String(def.min);
      input.max = String(def.max);
      input.step = String(def.step);
      input.value = String(this.options.getHuman().params[def.id]);
      input.setAttribute('aria-label', def.label);
      const update = (commit: boolean): void => {
        const value = Number(input.value);
        valueEl.textContent = formatValue(def, value);
        this.options.onParam(def.id, value, commit);
      };
      input.addEventListener('input', () => update(false));
      input.addEventListener('change', () => update(true));
      const bounds = element('div', 'range-bounds');
      bounds.append(
        element('span', '', this.boundLabel(def, def.min)),
        element('span', '', this.boundLabel(def, def.max)),
      );
      track.append(input, bounds);
      row.appendChild(track);
      binding.range = input;
    } else if (def.kind === 'color') {
      const colors = element('div', 'color-row');
      const swatches = element('div', 'swatches');
      binding.swatches = [];
      for (const hex of def.swatches) {
        const swatch = element('button', 'swatch');
        swatch.type = 'button';
        swatch.style.background = hex;
        swatch.dataset.value = hex;
        swatch.title = hex;
        swatch.classList.toggle('is-active', hex.toLowerCase() === String(this.options.getHuman().params[def.id]).toLowerCase());
        swatch.addEventListener('click', () => {
          valueEl.textContent = hex;
          this.options.onParam(def.id, hex, true);
          binding.swatches?.forEach((item) => item.classList.toggle('is-active', item === swatch));
        });
        swatches.appendChild(swatch);
        binding.swatches.push(swatch);
      }
      const nativeWrap = element('label', 'native-color');
      nativeWrap.title = 'Choose a custom color';
      const native = element('input');
      native.type = 'color';
      native.value = String(this.options.getHuman().params[def.id]);
      native.addEventListener('input', () => {
        const value = native.value;
        valueEl.textContent = value;
        this.options.onParam(def.id, value, false);
      });
      native.addEventListener('change', () => this.options.onParam(def.id, native.value, true));
      const nativeSwatch = element('span', 'native-color-swatch');
      nativeWrap.append(native, nativeSwatch);
      colors.append(swatches, nativeWrap);
      row.appendChild(colors);
      binding.nativeColor = native;
    } else if (def.kind === 'enum') {
      const segment = element('div', 'enum-row');
      binding.enumButtons = [];
      const enumDef = def as EnumParam;
      for (const option of enumDef.options) {
        const button = element('button', 'enum-button', option.label);
        button.type = 'button';
        button.classList.toggle('is-active', option.value === this.options.getHuman().params[def.id]);
        button.addEventListener('click', () => {
          valueEl.textContent = option.label;
          this.options.onParam(def.id, option.value, true);
          binding.enumButtons?.forEach((entry) => entry.el.classList.toggle('is-active', entry.value === option.value));
        });
        segment.appendChild(button);
        binding.enumButtons.push({ value: option.value, el: button });
      }
      row.appendChild(segment);
    }

    row.addEventListener('pointerenter', () => this.setHovered(def.id));
    row.addEventListener('pointerleave', () => this.setHovered(null));
    this.rows.set(def.id, binding);
    return row;
  }

  private boundLabel(def: RangeParam, value: number): string {
    if (def.display === 'percent') return `${Math.round(value * 100)}%`;
    if (def.display === 'meters') return `${value.toFixed(2)}`;
    if (def.display === 'degrees') return `${Math.round(value)}°`;
    return String(value);
  }

  private renderPose(): void {
    const human = this.options.getHuman();
    const intro = element('div', 'pose-intro');
    intro.innerHTML = '<strong>POSE THE RIG</strong><span>Click a joint dot in the viewport, or pick a bone below.</span>';
    this.bodyEl.appendChild(intro);

    const check = element('button', 'ghost-button', 'Check current pose');
    const measurement = element('output', 'pose-measurement');
    measurement.setAttribute('aria-live', 'polite');
    check.addEventListener('click', () => {
      const human = this.options.getHuman(), report = inspectHuman(human);
      if (human.skeleton.mpfbRig) {
        const line = human.editLine;
        const stepInfo = line
          ? line.steps.map(s => `${s.index}:${s.stage}(${s.maxDisplacementMm}mm)`).join(' → ')
          : '';
        measurement.value = report.issues.length
          ? report.issues.map(issue => issue.part + ' · ' + issue.message).join('\n')
          : `${report.totals.skinnedVertices.toLocaleString()} UV-split verts · ${report.totals.triangles.toLocaleString()} tris · ${report.totals.bones} bones (watertight) · Edit Line: ${stepInfo}`;
        return;
      }
      const gaps = report.seams.flatMap(seam => seam.maxGapMetres === null ? [] : [seam.maxGapMetres]);
      measurement.value = report.issues.length
        ? report.issues.map(issue => issue.part + ' · ' + issue.message).join('\n')
        : `${report.totals.skinnedVertices.toLocaleString()} skinned vertices · ${gaps.length} joint rims · maximum gap ${(Math.max(...gaps) * 1000).toFixed(3)} mm`;
      const build = inspectBodyBuild(human);
      measurement.value += ` · Rest chest / waist / hips ${[build.rest.chest, build.rest.waist, build.rest.hips].map(s => s.widthMm.toFixed(0)).join(' / ')} mm wide`
        + ` · Upper arm ${build.rest.bicepsGirthMm.toFixed(0)} mm around · Folded edges in neck / left shoulder / right shoulder ${[build.neck, ...build.shoulders].map(s => s.foldedEdges).join(' / ')}`;
      measurement.value += ` · Jaw-to-neck rim p95 ${build.jawJoin.p95TurnDeg.toFixed(1)}°`;
      const bust = build.rest.bust.sides.map(s => s.peak?.projectionMm.toFixed(0) ?? '—');
      measurement.value += ` · Rest bust projection, left / right ${bust.join(' / ')} mm`;
      if (build.ears.length) measurement.value += ` · Left / right ear rim to bowl ${build.ears.map(ear => ear.rimToBowlMm.toFixed(1)).join(' / ')} mm`;
      for (const side of ['L', 'R'] as const) {
        if (human.getHandCurl(side) !== 1) continue;
        const hand = inspectHand(human, side);
        const clearances = hand.fingers.map(f => Math.min(f.tipToPalmMm, f.padToPalmMm));
        measurement.value += ` · ${side === 'L' ? 'Left' : 'Right'} fist, finger–palm ${Math.min(...clearances).toFixed(1)}–${Math.max(...clearances).toFixed(1)} mm`;
      }
    });
    this.bodyEl.append(check, measurement);

    const portraitPanel = element('section', 'hand-curls');
    portraitPanel.dataset.portraitControls = '';
    const pHead = element('div', 'curl-heading');
    pHead.append(element('h3', 'section-label', 'Portrait stance'));
    const straightBtn = element('button', 'ghost-button', 'Straight arms');
    straightBtn.type = 'button';
    straightBtn.title = 'Hang arms straight down along the sides (unbends MPFB rest elbows)';
    straightBtn.addEventListener('click', () => {
      const isMpfb = Boolean(this.options.getHuman().skeleton.mpfbRig);
      const patch: Partial<PortraitStance> = isMpfb
        ? { arms: -18, armPitch: 2, elbowFlex: -50, forearms: 0 }
        : { arms: -10, armPitch: 0, elbowFlex: 0, forearms: 0 };
      if (this.options.onPortraitPatch) {
        this.options.onPortraitPatch(patch);
      } else {
        for (const [k, v] of Object.entries(patch)) {
          this.options.onPortraitAngle(k as PortraitAngleKey, v as number);
        }
      }
      this.refreshPose();
    });
    const resetPortraitBtn = element('button', 'ghost-button', 'Reset');
    resetPortraitBtn.type = 'button';
    resetPortraitBtn.addEventListener('click', () => {
      this.options.onPosePreset('portrait');
      this.refreshPose();
    });
    pHead.append(straightBtn, resetPortraitBtn);
    portraitPanel.append(pHead);
    for (const [key, label, min, max] of [
      ['arms', 'Arm spread', -35, 45],
      ['armPitch', 'Arm forward / back', -35, 35],
      ['elbowFlex', 'Elbow flex / straighten', -60, 60],
      ['forearms', 'Forearm spread', -25, 25],
      ['palmFacing', 'Palm angle from thigh', -25, 90],
      ['legs', 'Leg spread', -10, 15],
      ['toeOut', 'Toe turnout', -5, 35],
    ] as const) {
      const line = element('div', 'curl-heading'),
        name = element('label', '', label);
      const input = element('input', 'param-range'),
        value = element('output', 'param-value');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = '0.5';
      input.id = 'portrait-' + key;
      name.htmlFor = input.id;
      input.dataset.portraitAngle = key;
      value.dataset.angleValue = key;
      input.addEventListener('input', () => {
        this.options.onPortraitAngle(key, Number(input.value));
        this.refreshPose();
      });
      line.append(name, value);
      portraitPanel.append(line, input);
    }
    this.bodyEl.append(portraitPanel);
    const hands = element('section', 'hand-curls');
    hands.append(element('h3', 'section-label', 'Hand closure'));
    for (const side of ['L', 'R'] as const) {
      const name = side === 'L' ? 'Left hand' : 'Right hand';
      const line = element('div', 'curl-heading');
      const label = element('label', '', name);
      const input = element('input', 'param-range');
      input.type = 'range'; input.min = '0'; input.max = '100'; input.step = '1';
      input.id = 'hand-curl-' + side; input.dataset.handCurl = side;
      input.setAttribute('aria-label', name + ' open to fist');
      label.htmlFor = input.id;
      const output = element('output', 'param-value');
      output.dataset.curlValue = side; output.htmlFor.add(input.id);
      const value = human.getHandCurl(side);
      input.value = String(Math.round((value ?? 0) * 100));
      output.value = value === null ? 'Custom joints' : input.value + '%';
      const frame = element('button', 'ghost-button', 'Frame');
      frame.setAttribute('aria-label', 'Frame ' + name.toLowerCase());
      frame.addEventListener('click', () => this.options.onFrameHand(side));
      const save = element('button', 'ghost-button', 'GLB');
      save.setAttribute('aria-label', 'Export ' + name.toLowerCase() + ' GLB');
      save.title = 'Download this hand with a wrist pivot and its curl clip';
      save.addEventListener('click', async () => {
        save.disabled = true;
        try { await this.options.onExportHand(side); } finally { save.disabled = false; }
      });
      line.append(label, output, frame, save);
      input.addEventListener('input', () => {
        this.options.onHandCurl(side, Number(input.value) / 100);
        this.setActivePose(null);
      });
      const scale = element('div', 'curl-scale');
      scale.append(element('span', '', 'Open'), element('span', '', 'Fist'));
      hands.append(line, input, scale);
    }
    this.bodyEl.append(hands);

    const presetGrid = element('div', 'pose-presets');
    for (const preset of POSE_PRESETS) {
      const button = element('button', 'pose-preset');
      button.type = 'button';
      button.dataset.pose = preset.id;
      button.classList.toggle('is-active', preset.id === this.activePose);
      const title = element('strong', '', preset.label);
      const desc = element('span', '', preset.description);
      button.append(title, desc);
      button.title = preset.description;
      button.addEventListener('click', () => {
        this.activePose = preset.id;
        this.options.onPosePreset(preset.id);
        this.refreshPose();
      });
      presetGrid.appendChild(button);
    }
    this.bodyEl.appendChild(presetGrid);

    const boneSection = element('section', 'pose-bone-section');
    const boneHead = element('div', 'section-label', 'JOINT ROTATION');
    const select = element('select', 'bone-select');
    this.boneSelect = select;
    const groups: Array<{ label: string; bones: BoneId[] }> = [
      { label: 'Spine', bones: ['hips', 'spine', 'chest', 'neck', 'head'] },
      { label: 'Arms', bones: ['clavicle.L', 'upperarm.L', 'forearm.L', 'hand.L', 'clavicle.R', 'upperarm.R', 'forearm.R', 'hand.R'] },
      { label: 'Legs', bones: ['thigh.L', 'shin.L', 'foot.L', 'toe.L', 'thigh.R', 'shin.R', 'foot.R', 'toe.R'] },
      { label: 'Fingers L', bones: [...human.skeleton.bones.keys()].filter((id) => id.endsWith('.L') && !id.startsWith('clavicle') && !id.startsWith('upperarm') && !id.startsWith('forearm') && !id.startsWith('hand') && !id.startsWith('thigh') && !id.startsWith('shin') && !id.startsWith('foot') && !id.startsWith('toe')) as BoneId[] },
      { label: 'Fingers R', bones: [...human.skeleton.bones.keys()].filter((id) => id.endsWith('.R') && !id.startsWith('clavicle') && !id.startsWith('upperarm') && !id.startsWith('forearm') && !id.startsWith('hand') && !id.startsWith('thigh') && !id.startsWith('shin') && !id.startsWith('foot') && !id.startsWith('toe')) as BoneId[] },
    ];
    for (const group of groups) {
      if (!group.bones.length) continue;
      const optgroup = document.createElement('optgroup');
      optgroup.label = group.label;
      for (const bone of group.bones) {
        const option = document.createElement('option');
        option.value = bone;
        option.textContent = boneLabel(bone).label;
        optgroup.appendChild(option);
      }
      select.appendChild(optgroup);
    }
    select.value = this.selectedBone;
    select.addEventListener('change', () => {
      this.selectedBone = select.value as BoneId;
      this.activePose = null;
      this.refreshPose();
    });
    boneHead.append(select);
    boneSection.appendChild(boneHead);

    const rotation = human.getBoneRotation(this.selectedBone);
    this.poseSliders = [];
    const axes = ['X', 'Y', 'Z'] as const;
    for (const axis of [0, 1, 2] as const) {
      const row = element('div', 'param-row pose-slider-row');
      const head = element('div', 'param-head');
      const name = element('span', 'param-name', `${axes[axis]} rotation`);
      const valueEl = element('span', 'param-value', `${Math.round(rotation[axis])}°`);
      head.append(name, valueEl);
      const input = element('input', 'param-range');
      input.type = 'range';
      input.min = '-180';
      input.max = '180';
      input.step = '1';
      input.value = String(Math.round(rotation[axis]));
      input.addEventListener('input', () => {
        const next = [0, 0, 0];
        for (const slider of this.poseSliders) next[slider.axis] = Number(slider.input.value);
        valueEl.textContent = `${input.value}°`;
        this.activePose = null;
        this.options.onBoneRotation(this.selectedBone, next as [number, number, number]);
        this.refreshPose();
      });
      row.append(head, input);
      boneSection.appendChild(row);
      this.poseSliders.push({ axis, input, valueEl });
    }

    const actions = element('div', 'pose-actions');
    const resetJoint = element('button', 'ghost-button', 'Reset joint');
    resetJoint.addEventListener('click', () => {
      this.options.onResetJoint(this.selectedBone);
      this.refreshPose();
    });
    const resetPose = element('button', 'ghost-button', 'Reset whole pose');
    resetPose.addEventListener('click', () => {
      this.activePose = 'a-pose';
      this.options.onResetPose();
      this.refreshPose();
    });
    actions.append(resetJoint, resetPose);
    boneSection.appendChild(actions);
    const note = element('div', 'pose-note', 'Bone-local Euler angles. Positive X bends a limb backward, positive Z rotates it sideways.');
    boneSection.appendChild(note);
    this.bodyEl.appendChild(boneSection);
  }
}
