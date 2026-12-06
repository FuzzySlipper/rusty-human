import './styles.css';
import * as THREE from 'three';
import {
  createHuman,
  mergeParams,
  parameterIssues,
  readCapturedOutfit,
  readWigSurface,
  seatedSupport,
  presetParams,
  randomParams,
  type BoneId,
  type HumanModel,
  type HumanParams,
  type HumanPreset,
  type PoseName,
  type PoseSpec,
  type PresetCategory,
  type SurfaceMode,
} from '../core';
import { StudioScene, type CameraView } from './scene';
import { HandleOverlay } from './handles';
import { Inspector, type InspectorTab } from './inspector';
import { RigOverlay } from './rig-overlay';
import { ReferenceGhostOverlay, type ReferenceLayer } from './ref-overlay';
import { studioRecipe } from './recipe';
import { PresetEditorModal, PresetStoreClient } from './preset-manager';

type PresetSelection = string | 'custom' | 'random';

const query = new URLSearchParams(location.search);
const puppetEmbed = query.get('embed') === 'puppet-studio';
const puppetChar = query.get('char') ?? '';
const puppetRole: 'mannequin' | 'proxy' = query.get('role') === 'proxy' ? 'proxy' : 'mannequin';
const initialRefUrl = query.get('ref');
const initialWigUrl = query.get('wig');
const initialOutfitUrl = query.get('outfit');
const puppetApiUrl =
  query.get('api') ??
  (puppetChar ? `../api/pipeline/${encodeURIComponent(puppetChar)}/rusty-human` : '');
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = '';

const presetStore = new PresetStoreClient();

const portraitSvg = (preset: HumanPreset): string => {
  const skin = preset.params['style.skinTone'] ?? '#c58e67';
  const hair = preset.params['style.hairColor'] ?? '#3a2a22';
  const top = preset.params['outfit.topColor'] ?? '#46566a';
  const accent = preset.params['outfit.accentColor'] ?? '#c08a4a';
  return `<svg viewBox="0 0 32 32" aria-hidden="true">
    <rect width="32" height="32" rx="9" fill="#20262d"/>
    <path d="M6 32c0-7 4.5-10.5 10-10.5S26 25 26 32z" fill="${top}"/>
    <ellipse cx="16" cy="14" rx="7.2" ry="8.2" fill="${skin}"/>
    <path d="M8.6 13.5c-.3-5 2.6-8.2 7.4-8.2s7.7 3.2 7.4 8.2c-1-3-3-4.5-7.4-4.5s-6.4 1.5-7.4 4.5z" fill="${hair}"/>
    <circle cx="13.1" cy="14.5" r=".7" fill="#1a1512"/>
    <circle cx="18.9" cy="14.5" r=".7" fill="#1a1512"/>
    <path d="M14.7 18c.9.6 1.7.6 2.6 0" fill="none" stroke="${accent}" stroke-width=".7" stroke-linecap="round"/>
  </svg>`;
};

/* ── shell ──────────────────────────────────────────────────────────────── */
const viewport = document.createElement('div');
viewport.className = 'viewport';
app.appendChild(viewport);
const handleHost = document.createElement('div');
handleHost.className = 'handles-host';
viewport.appendChild(handleHost);

const topbar = document.createElement('header');
topbar.className = 'topbar';
const brandSub = puppetEmbed && puppetChar
  ? `${puppetChar} · ${puppetRole === 'mannequin' ? 'mannequin pose guide' : 'proxy mesh'}`
  : 'parametric human studio';
topbar.innerHTML = `
  <div class="brand">
    <span class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 34 34"><circle cx="17" cy="10" r="4.2" fill="currentColor"/><path d="M9.5 28c0-6 3.2-9.2 7.5-9.2s7.5 3.2 7.5 9.2" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>
    </span>
    <span class="brand-name">Parahuman</span>
    <span class="brand-sub">${brandSub}</span>
  </div>
  <div class="top-actions">
    ${puppetEmbed ? '' : `
      <a class="action-button" href="./examples/characters/iven-rook/review.html">Iven Rook study</a>
      <a class="action-button" href="./examples/characters/mara-fen/review.html">Mara Fen study</a>
      <a class="action-button" href="./comparison.html">Compare recipe</a>
    `}
    ${puppetEmbed && puppetApiUrl ? `
      <button class="action-button action-accent" data-action="save-puppet" title="Save params, pose, and surface preferences to ${puppetChar} (Ctrl+S)">
        <span class="save-puppet-label">Save to ${puppetChar}</span>
      </button>
    ` : ''}
    <button class="action-button" data-action="copy" title="Copy params and pose as JSON">Copy config</button>
    <button class="action-button ${puppetEmbed ? '' : 'action-accent'}" data-action="export" title="Export the current rig as a binary GLB">
      <span class="export-label">Export GLB</span>
      <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8m0 0 3.2-3.2M8 10 4.8 6.8M3 12.8h10" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>
    </button>
  </div>
`;
app.appendChild(topbar);

const leftRail = document.createElement('aside');
leftRail.className = 'left-rail panel';
leftRail.innerHTML = `
  <div class="rail-head">
    <div>
      <div class="eyebrow">CAST</div>
      <div class="rail-title">Start from a body</div>
    </div>
    <span class="count-pill" id="preset-count">${presetStore.all.length}</span>
  </div>
  <div class="preset-toolbar">
    <div class="preset-filter-pills" role="tablist" aria-label="Body category">
      <button type="button" class="ref-mini-btn is-active" data-preset-cat="all">All</button>
      <button type="button" class="ref-mini-btn" data-preset-cat="bare">Bare</button>
      <button type="button" class="ref-mini-btn" data-preset-cat="clothed">Clothed</button>
      <button type="button" class="ref-mini-btn" data-preset-cat="armored">Armored</button>
    </div>
    <input type="search" class="preset-search" id="preset-search" placeholder="Filter bodies or tags…" aria-label="Filter default bodies">
  </div>
  <div class="preset-list"></div>
  <div class="preset-caption" id="preset-caption">Neutral · 1.76 m · bare · neutral</div>
  <div class="preset-manage-row">
    <button type="button" class="preset-manage-btn is-primary" data-action="save-body" title="Save the current body as a new default body or update an existing one">+ Save body</button>
    <button type="button" class="preset-manage-btn" data-action="edit-body" id="edit-body-btn" title="Edit or delete the currently selected default body">Edit</button>
    <label class="preset-manage-btn" title="Import a body or character JSON config">
      Import<input type="file" id="preset-import-input" accept="application/json,.json" hidden>
    </label>
  </div>
  <button class="random-card" data-action="randomize">
    <span class="dice" aria-hidden="true">✦</span>
    <span><strong>Randomize</strong><em>seeded human variation</em></span>
    <span class="random-key">R</span>
  </button>
  <div class="rail-divider"></div>
  <div class="eyebrow">VIEW</div>
  <div class="quality-row">
    <label for="surface">Surface</label>
    <select id="surface" data-control="surface"><option value="blockout">Clay blockout</option><option value="styled">Styled</option><option value="mannequin">Pose mannequin</option><option value="stick">Stick figure</option></select>
  </div>
  <div class="quality-row">
    <label for="framing">Frame</label>
    <select id="framing"><option value="figure">Full figure</option><option value="head">Head</option><option value="torso">Upper body</option><option value="hand.L">Left hand</option><option value="hand.R">Right hand</option><option value="foot.L">Left foot</option><option value="foot.R">Right foot</option></select>
  </div>
  <div class="view-grid">
    <button class="view-button is-active" data-view="threeQuarter"><span>◩</span>3/4</button>
    <button class="view-button" data-view="front"><span>▣</span>Front</button>
    <button class="view-button" data-view="side"><span>◧</span>Side</button>
    <button class="view-button" data-view="back"><span>◨</span>Back</button>
    <button class="view-button" data-view="end" hidden><span>◉</span>Knuckle end</button>
  </div>
  <div class="rail-divider"></div>
  <div class="toggle-list">
    <label class="toggle-row" id="detail-lighting" hidden><span>Figure lighting</span><input type="checkbox" data-toggle="figure-light"><i></i></label>
    <label class="toggle-row"><span>Front Ortho (0°)</span><input type="checkbox" data-toggle="front-ortho"><i></i><kbd>O</kbd></label>
    <label class="toggle-row"><span>3D handles</span><input type="checkbox" data-toggle="handles"><i></i><kbd>H</kbd></label>
    <label class="toggle-row"><span>Rig dots</span><input type="checkbox" data-toggle="rig"><i></i><kbd>G</kbd></label>
    <label class="toggle-row"><span>Wireframe</span><input type="checkbox" data-toggle="wireframe"><i></i></label>
    <label class="toggle-row"><span>Turntable</span><input type="checkbox" data-toggle="turntable"><i></i></label>
    <label class="toggle-row"><span>Floor</span><input type="checkbox" data-toggle="floor" checked><i></i></label>
  </div>
  <div class="rail-divider"></div>
  <div class="ref-section">
    <div class="ref-head">
      <div class="eyebrow">REFERENCE GHOST</div>
      <div class="ref-head-actions">
        <label class="ref-mini-btn" title="Load a local reference painting (PNG/JPG/WebP)">
          Load<input type="file" id="ref-file-input" accept="image/*" hidden>
        </label>
        <button type="button" class="ref-mini-btn" id="ref-auto-align" title="Auto-align sole-to-crown height and centerline to the 3D human" disabled>Auto-align</button>
      </div>
    </div>
    <div class="ref-status" id="ref-status">No reference loaded (?ref=…)</div>
    <div class="ref-controls" id="ref-controls" hidden>
      <label class="toggle-row"><span>Show ghost</span><input type="checkbox" data-toggle="ref-visible" checked><i></i></label>
      <div class="ref-slider-row">
        <span>Opacity</span>
        <input type="range" id="ref-opacity" min="0" max="1" step="0.01" value="0.45">
        <output id="ref-opacity-val">45%</output>
      </div>
      <div class="ref-layer-row">
        <span>Layer</span>
        <div class="ref-layer-pills">
          <button type="button" class="ref-mini-btn is-active" data-ref-layer="over">Over 3D</button>
          <button type="button" class="ref-mini-btn" data-ref-layer="behind">Behind</button>
          <button type="button" class="ref-mini-btn" id="ref-clear" title="Remove reference ghost">Clear</button>
        </div>
      </div>
      <details class="ref-fine-details">
        <summary>Fine align (scale / offset)</summary>
        <div class="ref-fine-body">
          <div class="ref-slider-row">
            <span>Scale</span>
            <input type="range" id="ref-scale" min="0.6" max="1.4" step="0.005" value="1">
            <output id="ref-scale-val">100%</output>
          </div>
          <div class="ref-slider-row">
            <span>Offset X</span>
            <input type="range" id="ref-offset-x" min="-0.35" max="0.35" step="0.005" value="0">
            <output id="ref-offset-x-val">0%</output>
          </div>
          <div class="ref-slider-row">
            <span>Offset Y</span>
            <input type="range" id="ref-offset-y" min="-0.25" max="0.25" step="0.005" value="0">
            <output id="ref-offset-y-val">0%</output>
          </div>
        </div>
      </details>
    </div>
  </div>
  <div class="rail-divider"></div>
  <div class="quality-row">
    <label for="quality">Mesh density</label>
    <select id="quality" data-control="quality">
      <option value="low">Low · fast</option>
      <option value="medium" selected>Medium</option>
      <option value="high">High · detail</option>
    </select>
  </div>
  <div class="rail-divider"></div>
  <div class="stats-card">
    <div class="stats-line"><span id="stat-preset">Neutral</span><span id="stat-height">1.76 m</span></div>
    <div class="stats-grid">
      <div><b id="stat-verts">—</b><span>verts</span></div>
      <div><b id="stat-tris">—</b><span>tris</span></div>
      <div><b id="stat-bones">—</b><span>bones</span></div>
    </div>
    <div class="stats-seed"><span id="stat-seed">baseline</span><span id="stat-quality">high quality</span></div>
  </div>
`;
app.appendChild(leftRail);

const inspectorPanel = document.createElement('aside');
inspectorPanel.className = 'inspector-panel panel';
app.appendChild(inspectorPanel);

const hint = document.createElement('div');
hint.className = 'viewport-hint';
hint.innerHTML = '<span class="hint-dot"></span>Drag orbit · scroll zoom · click a body part or joint';
app.appendChild(hint);

const refHud = document.createElement('div');
refHud.className = 'ref-hud';
refHud.hidden = true;
refHud.innerHTML = `
  <button type="button" class="ref-mini-btn" id="hud-ortho-btn" title="Lock/unlock Front Ortho 0° camera (O)">Front Ortho 0°</button>
  <span class="ref-hud-sep" data-hud-ref-only></span>
  <button type="button" class="ref-mini-btn is-active" id="hud-ghost-toggle" data-hud-ref-only title="Toggle reference painting visibility">Ghost</button>
  <label class="ref-hud-slider" data-hud-ref-only>
    <span>Opacity</span>
    <input type="range" id="hud-ref-opacity" min="0" max="1" step="0.01" value="0.45">
    <output id="hud-ref-opacity-val">45%</output>
  </label>
  <button type="button" class="ref-mini-btn" id="hud-layer-toggle" data-hud-ref-only title="Toggle reference Over / Behind 3D">Over 3D</button>
  <button type="button" class="ref-mini-btn" id="hud-auto-align" data-hud-ref-only title="Auto-align sole-to-crown height and centerline">Auto-align</button>
`;
app.appendChild(refHud);

const partTooltip = document.createElement('div');
partTooltip.className = 'part-tooltip';
app.appendChild(partTooltip);

const toast = document.createElement('div');
toast.className = 'toast';
app.appendChild(toast);

const boot = document.createElement('div');
boot.className = 'boot';
boot.innerHTML = '<div class="boot-mark">◩</div><div>Building the rig</div>';
app.appendChild(boot);

/* ── scene & human ──────────────────────────────────────────────────────── */
const scene = new StudioScene(viewport, query.get('lighting') === 'figure');
let startupWarning: string | undefined;

interface PuppetRustyHumanConfig {
  enabled?: boolean;
  preset?: string;
  quality?: 'low' | 'medium' | 'high';
  mannequin_surface?: SurfaceMode;
  proxy_surface?: SurfaceMode;
  params?: Partial<HumanParams>;
  pose?: PoseSpec | PoseName;
}

let puppetConfig: PuppetRustyHumanConfig | undefined;
if (puppetEmbed && puppetApiUrl) {
  try {
    const res = await fetch(puppetApiUrl, { cache: 'no-store' });
    if (res.ok) {
      const data = (await res.json()) as { config?: PuppetRustyHumanConfig };
      if (data?.config && typeof data.config === 'object') puppetConfig = data.config;
    }
  } catch (error) {
    startupWarning = 'Could not load Puppet Studio character config: ' + (error as Error).message;
  }
}

const saved = await studioRecipe(query.get('config')).catch((error: Error) => { startupWarning = error.message; return undefined; });
const quality =
  (query.get('quality') as 'low' | 'medium' | 'high' | null) ??
  puppetConfig?.quality ??
  saved?.options.quality;
const initialStep = query.get('step');
const parseSurfaceMode = (v: string | null | undefined): SurfaceMode =>
  v === 'styled' || v === 'mannequin' || v === 'stick' ? v : 'blockout';

const defaultPuppetSurface: SurfaceMode =
  puppetRole === 'mannequin'
    ? parseSurfaceMode(puppetConfig?.mannequin_surface ?? 'mannequin')
    : parseSurfaceMode(puppetConfig?.proxy_surface ?? 'styled');

const initialSurface: SurfaceMode = query.has('surface')
  ? parseSurfaceMode(query.get('surface'))
  : puppetEmbed
    ? defaultPuppetSurface
    : saved?.options.surfaceMode ?? 'blockout';

const initialPresetId =
  query.get('preset') ??
  (puppetConfig?.preset && presetStore.getById(puppetConfig.preset) ? puppetConfig.preset : undefined) ??
  (puppetEmbed ? 'mpfb-paladin' : 'mpfb-neutral');

const initialParams: Partial<HumanParams> = puppetConfig?.params
  ? mergeParams(presetParams(initialPresetId, presetStore.all), puppetConfig.params)
  : saved?.options.params ?? presetParams(initialPresetId, presetStore.all);

let human: HumanModel = createHuman({
  ...saved?.options,
  params: initialParams,
  ...(quality ? { quality } : {}),
  surfaceMode: initialSurface,
  textures: !query.has('plain'),
  editLineStep: initialStep !== null && Number.isFinite(Number(initialStep)) ? Number(initialStep) : undefined,
});
scene.scene.add(human.root);
const requestedPose = (query.get('pose') as PoseName | null) ?? undefined;
const initialPose: PoseSpec | PoseName = requestedPose ?? puppetConfig?.pose ?? saved?.pose ?? 'portrait';
try { human.setPose(initialPose); }
catch (error) { startupWarning = (error as Error).message; human.setPose('portrait'); }
scene.setFrameHeight(human.params['frame.height']);
scene.setQualityShadows(human.quality);
scene.setView('threeQuarter', true);

let currentPreset: PresetSelection =
  puppetConfig?.preset ?? (saved ? 'custom' : initialPresetId);
let puppetDirty = false;
let puppetMannequinSurface: SurfaceMode = parseSurfaceMode(puppetConfig?.mannequin_surface ?? 'mannequin');
let puppetProxySurface: SurfaceMode = parseSurfaceMode(puppetConfig?.proxy_surface ?? 'styled');

function setPuppetDirty(dirty: boolean): void {
  if (!puppetEmbed || !puppetApiUrl) return;
  puppetDirty = dirty;
  const label = document.querySelector<HTMLElement>('.save-puppet-label');
  if (label) label.textContent = dirty ? `Save to ${puppetChar} •` : `Save to ${puppetChar}`;
}
let currentSeed = 0;
let pendingPatch: Partial<HumanParams> = {};
let patchRaf = 0;
let handlesOn = human.surfaceMode === 'styled';
let rigOn = false;
let wireframeOn = false;
let seatedPose = false;
let toastTimer = 0;

const rig = new RigOverlay(scene.scene);
const framing = leftRail.querySelector<HTMLSelectElement>('#framing')!;
let framedHeight = human.anatomy.height;
function frameSubject(force = false): void {
  const side = framing.value.endsWith('.R') ? 'R' : 'L';
  const isHand = framing.value.startsWith('hand.'), isFoot = framing.value.startsWith('foot.');
  leftRail.querySelector<HTMLElement>('#detail-lighting')!.hidden = !isHand && !isFoot;
  rig.setDetail(isHand ? `hand.${side}` : isFoot ? `foot.${side}` : null);
  const names = { front: isHand ? 'Palm' : isFoot ? 'Top' : 'Front', side: isHand ? 'Thumb' : isFoot ? 'Outer' : 'Side',
    back: isHand ? 'Dorsal' : isFoot ? 'Heel' : 'Back', threeQuarter: '3/4', end: isFoot ? 'Inner' : 'Knuckle end' };
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach(button => {
    if (button.lastChild) button.lastChild.textContent = names[button.dataset.view as CameraView];
    button.hidden = button.dataset.view === 'end' && !isHand && !isFoot;
    const active = scene.activeCameraView === 'end' && !isHand && !isFoot ? 'threeQuarter' : scene.activeCameraView;
    button.classList.toggle('is-active', button.dataset.view === active);
  });
  if (isHand || isFoot) {
    const hand = human.anatomy.hands[side], foot = human.anatomy.feet[side];
    const bone = human.skeleton.bones.get(isHand ? `hand.${side}` : `foot.${side}`)!;
    const rotation = bone.getWorldQuaternion(new THREE.Quaternion());
    const offset = isHand ? hand.direction.clone().multiplyScalar(hand.palmLength * 0.86).addScaledVector(hand.palmNormal, hand.palmLength * 0.14)
      : new THREE.Vector3(0, -foot.ankle.y * 0.53, (foot.toeTip.z + foot.heel.z) / 2 - foot.ankle.z);
    const center = bone.localToWorld(offset);
    const front = (isHand ? hand.palmNormal.clone() : new THREE.Vector3(0, 1, 0.52)).applyQuaternion(rotation);
    const radial = (isHand ? hand.widthAxis.clone() : new THREE.Vector3(side === 'L' ? 1 : -1, 0.14, 0)).applyQuaternion(rotation);
    const along = (isHand ? hand.direction.clone() : new THREE.Vector3(0, 0, 1)).applyQuaternion(rotation);
    const back = isHand ? front.clone().negate() : along.clone().negate().addScaledVector(front, 0.2);
    const height = isHand ? hand.palmLength * 2.1 : (foot.toeTip.z - foot.heel.z) * 1.12;
    const visible = isHand ? [`body.hand.${side}`, `body.arm.${side}`, `outfit.sleeve.${side}`]
      : [`body.foot.${side}`, `body.leg.${side}`, `outfit.pant.${side}`, `outfit.shoe.${side}`, `outfit.sole.${side}`, `outfit.laces.${side}`];
    scene.setFrameHeight(height, center, { front, side: radial, back, end: isHand ? along : radial.clone().negate().addScaledVector(front, 0.24),
      threeQuarter: front.clone().multiplyScalar(0.82).addScaledVector(radial, 0.53).addScaledVector(along, isHand ? 0.46 : 0.85) },
      visible.map(name => human.meshes[name]).filter(Boolean), isHand ? { side: along, end: back } : undefined);
    scene.setView(scene.activeCameraView, true);
    framedHeight = height;
    return;
  }
  const head = framing.value === 'head', torso = framing.value === 'torso';
  const { neckBaseY, hipY } = human.anatomy;
  const height = head ? human.anatomy.head.height * 1.28 : torso ? (neckBaseY - hipY) * 1.35 : Math.max(human.anatomy.height,
    human.getLandmarkWorld('hand.R').y + human.anatomy.height * 0.035,
    human.getLandmarkWorld('hand.L').y + human.anatomy.height * 0.035);
  const center = torso ? new THREE.Vector3().lerpVectors(human.getLandmarkWorld('waist.L'), human.getLandmarkWorld('waist.R'), 0.5) : undefined;
  if (center) center.y += (neckBaseY + hipY) / 2 - human.anatomy.waistY;
  scene.setFrameHeight(height, head ? human.getLandmarkWorld('head.center') : center);
  if (!scene.isFrontOrthoLocked && (force || head || torso || Math.abs(height - framedHeight) > 0.001)) {
    scene.setView(scene.activeCameraView, true);
  }
  framedHeight = height;
}
framing.addEventListener('change', () => frameSubject(true));

function showToast(message: string): void {
  toast.textContent = message;
  toast.classList.add('is-visible');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('is-visible'), 2300);
}

function updateStats(): void {
  let verts = 0;
  let tris = 0;
  human.root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !object.geometry) return;
    const position = object.geometry.getAttribute('position');
    const index = object.geometry.getIndex();
    verts += position?.count ?? 0;
    tris += index ? index.count / 3 : (position?.count ?? 0) / 3;
  });
  const presetLabel = currentPreset === 'random'
    ? `Random · #${currentSeed}`
    : currentPreset === 'custom'
      ? 'Custom body'
      : presetStore.getById(currentPreset)?.name ?? 'Neutral';
  const el = (id: string): HTMLElement | null => document.getElementById(id);
  if (el('stat-preset')) el('stat-preset')!.textContent = presetLabel;
  if (el('stat-height')) el('stat-height')!.textContent = `${human.params['frame.height'].toFixed(2)} m`;
  if (el('stat-verts')) el('stat-verts')!.textContent = verts.toLocaleString();
  if (el('stat-tris')) el('stat-tris')!.textContent = Math.round(tris).toLocaleString();
  if (el('stat-bones')) el('stat-bones')!.textContent = String(human.skeleton.skeleton.bones.length);
  if (el('stat-seed')) el('stat-seed')!.textContent = currentSeed ? `seed ${currentSeed}` : 'baseline';
  if (el('stat-quality')) el('stat-quality')!.textContent = `${human.quality} quality`;
  const caption = el('preset-caption');
  const activePreset = currentPreset !== 'custom' && currentPreset !== 'random' ? presetStore.getById(currentPreset) : undefined;
  if (caption) {
    if (currentPreset === 'custom') caption.textContent = 'Custom body · handles adjusted';
    else if (currentPreset === 'random') caption.textContent = `Seeded variation · #${currentSeed}`;
    else caption.textContent = activePreset ? `${activePreset.name} · ${activePreset.notes}` : 'Neutral · 1.76 m';
  }
  const editBtn = el('edit-body-btn') as HTMLButtonElement | null;
  if (editBtn) editBtn.disabled = !activePreset;
  document.querySelectorAll<HTMLButtonElement>('.preset-card').forEach((card) => {
    card.classList.toggle('is-active', card.dataset.preset === currentPreset);
  });
}

function applyWireframe(): void {
  if (!wireframeOn) return;
  for (const value of Object.values(human.materials)) {
    if (value instanceof THREE.MeshStandardMaterial) value.wireframe = true;
  }
}

function onHumanChanged(): void {
  inspector.clearBuildComparison();
  frameSubject();
  if (seatedPose) scene.setSeatGuide(seatedSupport(human));
  scene.setQualityShadows(human.quality);
  rig.setHuman(human);
  if (rigOn) rig.setVisible(true);
  applyWireframe();
  inspector.refreshPose();
  updateStats();
  if (puppetEmbed) {
    if (puppetRole === 'mannequin' && (human.surfaceMode === 'mannequin' || human.surfaceMode === 'stick')) {
      puppetMannequinSurface = human.surfaceMode;
    } else if (puppetRole === 'proxy' && (human.surfaceMode === 'styled' || human.surfaceMode === 'blockout')) {
      puppetProxySurface = human.surfaceMode;
    }
    setPuppetDirty(true);
  }
}

function schedulePatch(patch: Partial<HumanParams>): void {
  pendingPatch = { ...pendingPatch, ...patch };
  currentPreset = 'custom';
  updateStats();
  if (patchRaf) return;
  patchRaf = requestAnimationFrame(() => {
    patchRaf = 0;
    if (!Object.keys(pendingPatch).length) return;
    const patchToApply = pendingPatch;
    pendingPatch = {};
    human.update(patchToApply);
    onHumanChanged();
  });
}

function replaceHuman(params: HumanParams, nextPreset: PresetSelection, seed = 0): void {
  if (patchRaf) cancelAnimationFrame(patchRaf);
  patchRaf = 0;
  pendingPatch = {};
  const previous = human;
  human = createHuman({ params, seed, quality: previous.quality, surfaceMode: previous.surfaceMode, textures: !query.has('plain') });
  previous.dispose();
  seatedPose = false;
  scene.setSeatGuide();
  human.setPose('portrait');
  currentPreset = nextPreset;
  currentSeed = seed;
  scene.scene.add(human.root);
  frameSubject(true);
  scene.setQualityShadows(human.quality);
  rig.setHuman(human);
  rig.setVisible(rigOn);
  applyWireframe();
  inspector.refreshAll();
  inspector.setActivePose('portrait');
  updateStats();
  handles.update();
}

function loadPreset(id: string): void {
  replaceHuman(presetParams(id, presetStore.all), id, 0);
  showToast(`${presetStore.getById(id)?.name ?? 'Preset'} loaded`);
}

function randomize(): void {
  const seed = Math.floor(Math.random() * 999999);
  const result = randomParams(seed);
  replaceHuman(result.params, 'random', seed);
  showToast(`Randomized human · seed ${seed}`);
}

function setQuality(next: 'low' | 'medium' | 'high'): void {
  if (next === human.quality) return;
  human.setQuality(next);
  onHumanChanged();
}

function setRigVisible(visible: boolean): void {
  rigOn = visible;
  rig.setVisible(visible);
  if (visible) {
    rig.setHuman(human);
    rig.setSelected(lastSelectedBone);
  }
  syncToggle('rig', visible);
}

let lastSelectedBone: BoneId = 'upperarm.L';

function syncToggle(name: string, value: boolean): void {
  const input = document.querySelector<HTMLInputElement>(`[data-toggle="${name}"]`);
  if (input) input.checked = value;
}

const HANDLE_GROUPS: Record<InspectorTab, readonly string[] | null> = {
  body: ['frame', 'body'],
  face: ['head'],
  style: [],
  outfit: ['outfit'],
  pose: [],
};

function updateHandleVisibility(): void {
  const tab = inspector.activeTabId;
  handles.setContext(HANDLE_GROUPS[tab]);
  handles.setEnabled(handlesOn && tab !== 'pose' && HANDLE_GROUPS[tab] !== null && HANDLE_GROUPS[tab]!.length > 0);
  hint.textContent = scene.isFrontOrthoLocked
    ? 'Front Ortho (0°) locked · drag 3D handles or right-drag to pan · scroll to zoom'
    : 'Drag to orbit · scroll to zoom';
}

/* ── inspector & handles ────────────────────────────────────────────────── */
const inspector = new Inspector(inspectorPanel, {
  getHuman: () => human,
  onParam: (id, value, commit) => {
    schedulePatch({ [id]: value } as Partial<HumanParams>);
    if (commit) updateStats();
  },
  onPosePreset: (name) => {
    human.setPose(name);
    seatedPose = name === 'sit';
    scene.setSeatGuide(seatedPose ? seatedSupport(human) : undefined);
    frameSubject();
    inspector.setActivePose(name);
    rig.setSelected(lastSelectedBone);
    setPuppetDirty(true);
    showToast(`${name.replace('-', ' ')} pose`);
  },
  onPortraitAngle: (key, degrees) => {
    const stance = human.portraitStance;
    if (!stance) return;
    human.setPose({portrait:{...stance,[key]:degrees},
      handCurl:{L:human.getHandCurl('L') ?? stance.handCurl,R:human.getHandCurl('R') ?? stance.handCurl}});
    rig.update(); handles.update();
    setPuppetDirty(true);
  },
  onPortraitPatch: (patch) => {
    const stance = human.portraitStance;
    if (!stance) return;
    human.setPose({
      portrait: { ...stance, ...patch },
      handCurl: { L: human.getHandCurl('L') ?? stance.handCurl, R: human.getHandCurl('R') ?? stance.handCurl },
    });
    rig.update(); handles.update();
    setPuppetDirty(true);
  },
  onHandCurl: (side, value) => { human.setHandCurl(side, value); rig.update(); setPuppetDirty(true); },
  onFrameHand: side => {
    framing.value = 'hand.' + side;
    frameSubject(true);
  },
  onExportHand: async side => {
    try {
      const buffer = await human.exportHandGLB(side);
      downloadBlob(buffer, `parahuman-${currentPreset}-hand-${side}.glb`, 'model/gltf-binary');
      showToast((side === 'L' ? 'Left' : 'Right') + ' hand GLB exported');
    } catch (error) {
      console.error(error); showToast('Hand export failed — see console');
    }
  },
  onBoneRotation: (bone, euler) => {
    human.setBoneRotation(bone, euler);
    seatedPose = false;
    scene.setSeatGuide();
    rig.update();
    inspector.setActivePose(null);
    setPuppetDirty(true);
  },
  onResetPose: () => {
    human.resetPose();
    seatedPose = false;
    scene.setSeatGuide();
    frameSubject();
    inspector.setActivePose('a-pose');
    rig.update();
    setPuppetDirty(true);
    showToast('Pose reset');
  },
  onResetJoint: (bone) => {
    human.setBoneRotation(bone, [0, 0, 0]);
    seatedPose = false;
    scene.setSeatGuide();
    inspector.setActivePose(null);
    rig.update();
    setPuppetDirty(true);
  },
  onHoverParam: () => { /* handle highlighting is handled by Inspector rows */ },
  onTab: (tab: InspectorTab) => {
    updateHandleVisibility();
    if (tab !== 'pose' && handlesOn) updateHandleVisibility();
  },
});

const handles = new HandleOverlay(handleHost, {
  getHuman: () => human,
  getCamera: () => scene.activeCamera,
  getSize: () => ({ width: viewport.clientWidth, height: viewport.clientHeight }),
  onDragStart: () => {
    scene.controls.enabled = false;
    document.body.classList.add('is-dragging-handle');
  },
  onDrag: (id, value) => {
    const def = document.querySelector<HTMLElement>(`[data-param-id="${id}"]`);
    def?.classList.add('is-linked');
    inspector.setParamValue(id, value);
    const current = human.params[id] as number;
    if (current !== value) schedulePatch({ [id]: value } as Partial<HumanParams>);
  },
  onDragEnd: () => {
    scene.controls.enabled = true;
    document.body.classList.remove('is-dragging-handle');
    inspector.setHovered(null, true);
    updateStats();
  },
  onSelect: (id) => {
    inspector.focusParam(id);
  },
  onHover: (id) => {
    inspector.setHovered(id, true);
  },
});

/* ── viewport picking ───────────────────────────────────────────────────── */
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let pointerDown = { x: 0, y: 0, time: 0, active: false };

function canvasPoint(event: PointerEvent): void {
  const cam = scene.activeCamera;
  raycaster.layers.mask = cam.layers.mask;
  const rect = scene.renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, cam);
}

function ancestorPart(object: THREE.Object3D): string | null {
  let current: THREE.Object3D | null = object;
  while (current) {
    const part = current.userData?.part;
    if (typeof part === 'string') return part;
    current = current.parent;
  }
  return null;
}

function partTab(part: string): { tab: InspectorTab; label: string } | null {
  if (part === 'head' || part.startsWith('face') || part.startsWith('hair')) return { tab: 'face', label: 'Head' };
  if (part.startsWith('arm') || part.startsWith('leg') || part.startsWith('hand') || part.startsWith('foot') || part === 'torso' || part === 'neck') {
    return { tab: 'body', label: part.replace('.', ' ').toUpperCase() };
  }
  if (part.startsWith('top') || part.startsWith('sleeve') || part.startsWith('bottom') || part.startsWith('pant') || part.startsWith('shoe') || part.startsWith('sole') || part.startsWith('laces')) {
    return { tab: 'outfit', label: part.replace('.', ' ').toUpperCase() };
  }
  return null;
}

const canvas = scene.renderer.domElement;
canvas.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  pointerDown = { x: event.clientX, y: event.clientY, time: performance.now(), active: true };
});
canvas.addEventListener('pointerup', (event) => {
  if (!pointerDown.active || event.button !== 0) return;
  pointerDown.active = false;
  const distance = Math.hypot(event.clientX - pointerDown.x, event.clientY - pointerDown.y);
  if (distance > 5) return;
  canvasPoint(event);

  if (rigOn) {
    const joint = rig.pick(raycaster);
    if (joint) {
      lastSelectedBone = joint;
      rig.setSelected(joint);
      inspector.setSelectedBone(joint);
      setRigVisible(true);
      inspector.setHovered(null, true);
      const label = joint.replace(/\./g, ' ');
      partTooltip.textContent = `Joint · ${label}`;
      partTooltip.classList.add('is-visible');
      window.setTimeout(() => partTooltip.classList.remove('is-visible'), 1200);
      return;
    }
  }

  const hits = raycaster.intersectObject(human.root, true);
  for (const hit of hits) {
    const part = ancestorPart(hit.object);
    if (!part) continue;
    const target = partTab(part);
    if (!target) continue;
    inspector.setTab(target.tab);
    partTooltip.textContent = `Selected · ${target.label}`;
    partTooltip.classList.add('is-visible');
    window.setTimeout(() => partTooltip.classList.remove('is-visible'), 1400);
    return;
  }
});

/* ── topbar actions & toggles ───────────────────────────────────────────── */
function downloadBlob(data: BlobPart, filename: string, type: string): void {
  const blob = new Blob([data], { type });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function exportCurrent(): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>('[data-action="export"]');
  const label = button?.querySelector<HTMLElement>('.export-label');
  if (!button || !label) return;
  button.disabled = true;
  label.textContent = 'Exporting…';
  try {
    const buffer = await human.exportGLB();
    const name = `parahuman-${currentPreset === 'custom' ? 'body' : currentPreset}-${Date.now()}.glb`;
    downloadBlob(buffer, name, 'model/gltf-binary');
    showToast('GLB exported');
  } catch (error) {
    console.error(error);
    showToast('Export failed — see console');
  } finally {
    button.disabled = false;
    label.textContent = 'Export GLB';
  }
}

function copyConfig(): void {
  const payload = {
    schema: 'parahuman/1',
    preset: currentPreset,
    seed: currentSeed,
    quality: human.quality,
    surfaceMode: human.surfaceMode,
    rigProfile: human.rigProfile,
    params: human.serialize(),
    ...(human.wig ? { wig: human.wig } : {}),
    pose: human.getPose(),
  };
  const text = JSON.stringify(payload, null, 2);
  navigator.clipboard?.writeText(text).then(
    () => showToast('Config copied as JSON'),
    () => {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
      showToast('Config copied as JSON');
    },
  );
}

async function saveToPuppetStudio(): Promise<void> {
  if (!puppetEmbed || !puppetApiUrl) return;
  const button = document.querySelector<HTMLButtonElement>('[data-action="save-puppet"]');
  const label = button?.querySelector<HTMLElement>('.save-puppet-label');
  if (button) button.disabled = true;
  if (label) label.textContent = 'Saving…';
  try {
    if (puppetRole === 'mannequin' && (human.surfaceMode === 'mannequin' || human.surfaceMode === 'stick')) {
      puppetMannequinSurface = human.surfaceMode;
    } else if (puppetRole === 'proxy' && (human.surfaceMode === 'styled' || human.surfaceMode === 'blockout')) {
      puppetProxySurface = human.surfaceMode;
    }
    const payload = {
      enabled: true,
      preset: currentPreset,
      quality: human.quality,
      mannequin_surface: puppetMannequinSurface,
      proxy_surface: puppetProxySurface,
      surface_mode: human.surfaceMode,
      params: human.serialize(),
      pose: human.getPose(),
    };
    const res = await fetch(puppetApiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.error) throw new Error(data.error || `HTTP ${res.status}`);
    setPuppetDirty(false);
    showToast(`Saved ${puppetChar} Rusty Human config`);
    window.parent?.postMessage({
      type: 'rusty-human-saved',
      charId: puppetChar,
      role: puppetRole,
      config: data.config ?? payload,
    }, '*');
  } catch (error) {
    console.error(error);
    showToast('Save failed: ' + (error as Error).message);
    setPuppetDirty(puppetDirty);
  } finally {
    if (button) button.disabled = false;
  }
}

const presetModal = new PresetEditorModal({
  store: presetStore,
  getCurrentParams: () => human.serialize(),
  getActivePresetId: () => (currentPreset !== 'custom' && currentPreset !== 'random' ? currentPreset : null),
  onSaved: (result) => {
    currentPreset = result.preset.id;
    renderPresetList();
    updateStats();
    const where = result.persistedToRepo ? 'to default-bodies.json' : 'locally (download JSON to commit)';
    showToast(`${result.created ? 'Saved' : 'Updated'} "${result.preset.name}" ${where}`);
  },
  onDeleted: (result) => {
    if (currentPreset === result.id) {
      const fallback = presetStore.all[0];
      if (fallback) replaceHuman(presetParams(fallback.id, presetStore.all), fallback.id, 0);
      else currentPreset = 'custom';
    }
    renderPresetList();
    updateStats();
    showToast(`Deleted "${result.id}"${result.persistedToRepo ? ' from default-bodies.json' : ' locally'}`);
  },
  onDownloadJson: (preset) => {
    downloadBlob(JSON.stringify(preset, null, 2) + '\n', `${preset.id}.json`, 'application/json');
    showToast(`Downloaded ${preset.id}.json`);
  },
});

const presetImportInput = leftRail.querySelector<HTMLInputElement>('#preset-import-input')!;
presetImportInput.addEventListener('change', async () => {
  const file = presetImportInput.files?.[0];
  presetImportInput.value = '';
  if (!file) return;
  try {
    const raw = JSON.parse(await file.text()) as Record<string, unknown>;
    const patch = raw && typeof raw === 'object' && 'params' in raw ? raw.params : raw;
    const issues = parameterIssues(patch);
    if (issues.length) throw new Error(issues.join(' · '));
    const nextParams = mergeParams(presetParams('mpfb-neutral', presetStore.all), {
      ...(patch as Partial<HumanParams>),
      'frame.basis': 'mpfb',
    });
    const matchedId = typeof raw.id === 'string' && presetStore.getById(raw.id) ? raw.id : 'custom';
    replaceHuman(nextParams, matchedId, 0);
    showToast(`Imported ${file.name} — click "+ Save body" to keep it`);
  } catch (error) {
    showToast('Import failed: ' + (error as Error).message);
  }
});

document.querySelectorAll<HTMLElement>('[data-action]').forEach((element) => {
  element.addEventListener('click', () => {
    const action = element.dataset.action;
    if (action === 'randomize') randomize();
    if (action === 'export') void exportCurrent();
    if (action === 'copy') copyConfig();
    if (action === 'save-puppet') void saveToPuppetStudio();
    if (action === 'save-body') presetModal.open('save');
    if (action === 'edit-body') presetModal.open('edit');
  });
});

if (puppetEmbed && puppetApiUrl) {
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void saveToPuppetStudio();
    }
  });
}

const presetList = leftRail.querySelector<HTMLElement>('.preset-list')!;
const presetCountEl = leftRail.querySelector<HTMLElement>('#preset-count')!;
const presetSearchInput = leftRail.querySelector<HTMLInputElement>('#preset-search')!;
let activePresetCategory: 'all' | PresetCategory = 'all';
let presetFilterQuery = '';

function renderPresetList(): void {
  const q = presetFilterQuery.trim().toLowerCase();
  const filtered = presetStore.all.filter((preset) => {
    if (activePresetCategory !== 'all' && preset.category !== activePresetCategory) return false;
    if (!q) return true;
    const hay = `${preset.id} ${preset.name} ${preset.category} ${preset.tagline} ${preset.notes} ${preset.tags.join(' ')}`.toLowerCase();
    return hay.includes(q);
  });
  presetCountEl.textContent =
    filtered.length === presetStore.all.length
      ? String(presetStore.all.length)
      : `${filtered.length}/${presetStore.all.length}`;
  presetList.innerHTML = '';
  if (!filtered.length) {
    const empty = document.createElement('div');
    empty.className = 'preset-empty';
    empty.textContent = 'No matching bodies';
    presetList.appendChild(empty);
    return;
  }
  for (const preset of filtered) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'preset-card';
    card.dataset.preset = preset.id;
    card.dataset.category = preset.category;
    card.classList.toggle('is-active', preset.id === currentPreset);
    card.innerHTML = `<span class="preset-avatar">${portraitSvg(preset)}</span>
      <span class="preset-copy"><strong>${preset.name}</strong><em>${preset.notes}</em></span>
      <span class="preset-arrow">↗</span>`;
    card.title = `${preset.name} [${preset.category}] — ${preset.tagline}\n${preset.notes}`;
    card.addEventListener('click', () => loadPreset(preset.id));
    presetList.appendChild(card);
  }
}

leftRail.querySelectorAll<HTMLButtonElement>('[data-preset-cat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activePresetCategory = (btn.dataset.presetCat as 'all' | PresetCategory) ?? 'all';
    leftRail.querySelectorAll<HTMLButtonElement>('[data-preset-cat]').forEach((item) => {
      item.classList.toggle('is-active', item === btn);
    });
    renderPresetList();
  });
});

presetSearchInput.addEventListener('input', () => {
  presetFilterQuery = presetSearchInput.value;
  renderPresetList();
});

presetStore.onChange(() => {
  renderPresetList();
  updateStats();
});
renderPresetList();
void presetStore.syncFromDevServer();

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('[data-view]').forEach((item) => item.classList.remove('is-active'));
    button.classList.add('is-active');
    scene.setView(button.dataset.view as CameraView);
    syncToggle('front-ortho', scene.isFrontOrthoLocked);
    syncRefUi();
    updateHandleVisibility();
  });
});

/* ── reference photo ghost overlay & Front Ortho (0°) lock ──────────────── */
const refStatusEl = leftRail.querySelector<HTMLElement>('#ref-status')!;
const refControlsEl = leftRail.querySelector<HTMLElement>('#ref-controls')!;
const refAutoAlignBtn = leftRail.querySelector<HTMLButtonElement>('#ref-auto-align')!;
const refFileInput = leftRail.querySelector<HTMLInputElement>('#ref-file-input')!;
const refOpacityInput = leftRail.querySelector<HTMLInputElement>('#ref-opacity')!;
const refOpacityVal = leftRail.querySelector<HTMLOutputElement>('#ref-opacity-val')!;
const refScaleInput = leftRail.querySelector<HTMLInputElement>('#ref-scale')!;
const refScaleVal = leftRail.querySelector<HTMLOutputElement>('#ref-scale-val')!;
const refOffsetXInput = leftRail.querySelector<HTMLInputElement>('#ref-offset-x')!;
const refOffsetXVal = leftRail.querySelector<HTMLOutputElement>('#ref-offset-x-val')!;
const refOffsetYInput = leftRail.querySelector<HTMLInputElement>('#ref-offset-y')!;
const refOffsetYVal = leftRail.querySelector<HTMLOutputElement>('#ref-offset-y-val')!;
const refClearBtn = leftRail.querySelector<HTMLButtonElement>('#ref-clear')!;
const hudOrthoBtn = refHud.querySelector<HTMLButtonElement>('#hud-ortho-btn')!;
const hudGhostToggle = refHud.querySelector<HTMLButtonElement>('#hud-ghost-toggle')!;
const hudOpacityInput = refHud.querySelector<HTMLInputElement>('#hud-ref-opacity')!;
const hudOpacityVal = refHud.querySelector<HTMLOutputElement>('#hud-ref-opacity-val')!;
const hudLayerToggle = refHud.querySelector<HTMLButtonElement>('#hud-layer-toggle')!;
const hudAutoAlignBtn = refHud.querySelector<HTMLButtonElement>('#hud-auto-align')!;

function syncRefUi(): void {
  const s = refOverlay.getState();
  const hasRef = Boolean(s.url);
  refControlsEl.hidden = !hasRef;
  refAutoAlignBtn.disabled = !s.loaded;
  syncToggle('ref-visible', s.visible);
  refOpacityInput.value = String(s.opacity);
  refOpacityVal.textContent = `${Math.round(s.opacity * 100)}%`;
  refScaleInput.value = String(s.scale);
  refScaleVal.textContent = `${Math.round(s.scale * 100)}%`;
  refOffsetXInput.value = String(s.offsetX);
  refOffsetXVal.textContent = `${Math.round(s.offsetX * 100)}%`;
  refOffsetYInput.value = String(s.offsetY);
  refOffsetYVal.textContent = `${Math.round(s.offsetY * 100)}%`;
  leftRail.querySelectorAll<HTMLButtonElement>('[data-ref-layer]').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.refLayer === s.layer);
  });
  refHud.hidden = !hasRef && !scene.isFrontOrthoLocked;
  hudOrthoBtn.classList.toggle('is-active', scene.isFrontOrthoLocked);
  hudOrthoBtn.textContent = scene.isFrontOrthoLocked ? 'Front Ortho 0° ✓' : 'Front Ortho 0°';
  refHud.querySelectorAll<HTMLElement>('[data-hud-ref-only]').forEach((el) => {
    el.hidden = !hasRef;
  });
  hudGhostToggle.classList.toggle('is-active', s.visible);
  hudOpacityInput.value = String(s.opacity);
  hudOpacityVal.textContent = `${Math.round(s.opacity * 100)}%`;
  hudLayerToggle.textContent = s.layer === 'over' ? 'Over 3D' : 'Behind 3D';
  hudAutoAlignBtn.disabled = !s.loaded;
  if (!hasRef) {
    refStatusEl.textContent = 'No reference loaded (?ref=…)';
  } else if (!s.loaded) {
    refStatusEl.textContent = 'Loading reference…';
  } else {
    const fgH = Math.round((s.bounds.v1 - s.bounds.v0) * 100);
    const label = s.url!.startsWith('blob:') ? 'Local image' : s.url!.split('/').pop()?.split('?')[0] ?? 'Reference';
    refStatusEl.textContent = `${label} · ${s.bounds.detected ? `auto-fit ${fgH}%` : 'full frame'} (${s.anchorHeightM.toFixed(2)}m)`;
  }
}

const refOverlay = new ReferenceGhostOverlay(viewport, {
  onLoad: () => {
    refOverlay.autoAlign(human.params['frame.height']);
    syncRefUi();
    refOverlay.update((p) => scene.projectWorld(p));
    showToast(scene.isFrontOrthoLocked ? 'Reference ghost aligned (Front Ortho 0°)' : 'Reference ghost aligned');
  },
  onError: (url) => {
    syncRefUi();
    refStatusEl.textContent = 'Could not load reference image';
    showToast(`Reference image failed to load: ${url.split('/').pop() ?? url}`);
  },
});

function setFrontOrthoLock(enabled: boolean): void {
  scene.setFrontOrthoLock(enabled);
  syncToggle('front-ortho', scene.isFrontOrthoLocked);
  syncToggle('turntable', scene.turntableEnabled);
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((item) => {
    item.classList.toggle('is-active', item.dataset.view === scene.activeCameraView);
  });
  syncRefUi();
  updateHandleVisibility();
  handles.update();
  refOverlay.update((p) => scene.projectWorld(p));
}

hudOrthoBtn.addEventListener('click', () => setFrontOrthoLock(!scene.isFrontOrthoLocked));
hudGhostToggle.addEventListener('click', () => {
  refOverlay.setVisible(!refOverlay.getState().visible);
  syncRefUi();
});
hudOpacityInput.addEventListener('input', () => {
  const v = Number(hudOpacityInput.value);
  refOverlay.setOpacity(v);
  syncRefUi();
});
hudLayerToggle.addEventListener('click', () => {
  const next: ReferenceLayer = refOverlay.getState().layer === 'over' ? 'behind' : 'over';
  refOverlay.setLayer(next);
  syncRefUi();
});
hudAutoAlignBtn.addEventListener('click', () => refAutoAlignBtn.click());

refFileInput.addEventListener('change', () => {
  const file = refFileInput.files?.[0];
  if (!file) return;
  refOverlay.setFile(file, human.params['frame.height']);
  if (!scene.isFrontOrthoLocked) setFrontOrthoLock(true);
  if (!handlesOn) {
    handlesOn = true;
    syncToggle('handles', true);
    updateHandleVisibility();
  }
  syncRefUi();
  refFileInput.value = '';
});

refAutoAlignBtn.addEventListener('click', () => {
  refOverlay.autoAlign(human.params['frame.height']);
  if (scene.isFrontOrthoLocked) scene.resetFrontOrtho(human.params['frame.height']);
  syncRefUi();
  refOverlay.update((p) => scene.projectWorld(p));
  showToast('Auto-aligned height & center to 3D figure');
});

refOpacityInput.addEventListener('input', () => {
  const v = Number(refOpacityInput.value);
  refOverlay.setOpacity(v);
  syncRefUi();
});

refScaleInput.addEventListener('input', () => {
  const v = Number(refScaleInput.value);
  refOverlay.setScale(v);
  refScaleVal.textContent = `${Math.round(v * 100)}%`;
  refOverlay.update((p) => scene.projectWorld(p));
});

const updateRefOffsets = (): void => {
  const ox = Number(refOffsetXInput.value);
  const oy = Number(refOffsetYInput.value);
  refOverlay.setOffset(ox, oy);
  refOffsetXVal.textContent = `${Math.round(ox * 100)}%`;
  refOffsetYVal.textContent = `${Math.round(oy * 100)}%`;
  refOverlay.update((p) => scene.projectWorld(p));
};
refOffsetXInput.addEventListener('input', updateRefOffsets);
refOffsetYInput.addEventListener('input', updateRefOffsets);

leftRail.querySelectorAll<HTMLButtonElement>('[data-ref-layer]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const layer: ReferenceLayer = btn.dataset.refLayer === 'behind' ? 'behind' : 'over';
    refOverlay.setLayer(layer);
    syncRefUi();
  });
});

refClearBtn.addEventListener('click', () => {
  refOverlay.setImageUrl(null);
  syncRefUi();
  showToast('Reference ghost cleared');
});

document.querySelectorAll<HTMLInputElement>('[data-toggle]').forEach((input) => {
  input.addEventListener('change', () => {
    const name = input.dataset.toggle;
    if (name === 'front-ortho') setFrontOrthoLock(input.checked);
    if (name === 'ref-visible') {
      refOverlay.setVisible(input.checked);
      syncRefUi();
    }
    if (name === 'handles') {
      handlesOn = input.checked;
      updateHandleVisibility();
    }
    if (name === 'rig') setRigVisible(input.checked);
    if (name === 'wireframe') {
      wireframeOn = input.checked;
      for (const value of Object.values(human.materials)) {
        if (value instanceof THREE.MeshStandardMaterial) value.wireframe = wireframeOn;
      }
    }
    if (name === 'turntable') {
      scene.setTurntable(input.checked);
      syncToggle('front-ortho', scene.isFrontOrthoLocked);
      syncRefUi();
      updateHandleVisibility();
    }
    if (name === 'floor') scene.setFloorVisible(input.checked);
    if (name === 'figure-light') scene.setFigureLighting(input.checked);
  });
});

const surfaceControl = leftRail.querySelector<HTMLSelectElement>('#surface')!;
surfaceControl.value = human.surfaceMode;
surfaceControl.addEventListener('change', () => {
  human.setSurfaceMode(parseSurfaceMode(surfaceControl.value));
  onHumanChanged();
});
syncToggle('handles', handlesOn);
syncToggle('figure-light', query.get('lighting') === 'figure');

const qualityControl = leftRail.querySelector<HTMLSelectElement>('[data-control="quality"]');
if (qualityControl) {
  qualityControl.value = human.quality;
  qualityControl.addEventListener('change', (event) => {
    const value = (event.target as HTMLSelectElement).value as 'low' | 'medium' | 'high';
    setQuality(value);
  });
}

document.addEventListener('keydown', (event) => {
  const target = event.target as HTMLElement;
  if (target.matches('input, select, textarea')) return;
  if (event.metaKey || event.ctrlKey) return;
  if (event.key.toLowerCase() === 'r') { event.preventDefault(); randomize(); }
  if (event.key.toLowerCase() === 'h') {
    const input = document.querySelector<HTMLInputElement>('[data-toggle="handles"]')!;
    input.checked = !input.checked;
    input.dispatchEvent(new Event('change'));
  }
  if (event.key.toLowerCase() === 'g') {
    const input = document.querySelector<HTMLInputElement>('[data-toggle="rig"]')!;
    input.checked = !input.checked;
    input.dispatchEvent(new Event('change'));
  }
  if (event.key.toLowerCase() === 'o') {
    setFrontOrthoLock(!scene.isFrontOrthoLocked);
  }
  const views: Record<string, CameraView> = { '1': 'front', '2': 'threeQuarter', '3': 'side', '4': 'back' };
  if (views[event.key]) {
    document.querySelectorAll('[data-view]').forEach((item) => item.classList.remove('is-active'));
    document.querySelector(`[data-view="${views[event.key]}"]`)?.classList.add('is-active');
    scene.setView(views[event.key]);
    syncToggle('front-ortho', scene.isFrontOrthoLocked);
    updateHandleVisibility();
  }
});

window.addEventListener('resize', () => scene.resize());

/* ── boot ───────────────────────────────────────────────────────────────── */
rig.setHuman(human);
rig.setVisible(false);
updateHandleVisibility();
updateStats();
inspector.refreshAll();
inspector.setActivePose(requestedPose ?? (saved?.pose ? null : 'portrait'));
if (startupWarning || saved?.warning) showToast(startupWarning ?? saved!.warning!);
const initialFrame = query.get('frame');
if (initialFrame && [...framing.options].some(option => option.value === initialFrame)) {
  framing.value = initialFrame;
  frameSubject(true);
}
const requestedView = [...document.querySelectorAll<HTMLButtonElement>('[data-view]')]
  .find(button => !button.hidden && button.dataset.view === query.get('view'));
if (requestedView) requestedView.click();
const initialTab=query.get('tab') as InspectorTab | null;
if (initialTab && ['body','face','style','outfit','pose'].includes(initialTab)) inspector.setTab(initialTab);
const initialCurl = query.get('curl');
if (initialCurl && framing.value.startsWith('hand.') && Number.isFinite(Number(initialCurl))) {
  human.setHandCurl(framing.value.endsWith('.L') ? 'L' : 'R', Number(initialCurl));
  inspector.setActivePose(null);
}
const initialRefOpacity = query.get('refOpacity');
if (initialRefOpacity !== null && Number.isFinite(Number(initialRefOpacity))) {
  refOverlay.setOpacity(Number(initialRefOpacity));
}
if (query.get('refLayer') === 'behind') {
  refOverlay.setLayer('behind');
}
if (initialRefUrl) {
  refOverlay.setImageUrl(initialRefUrl, human.params['frame.height']);
  if (query.get('ortho') !== '0' && !requestedView) {
    setFrontOrthoLock(true);
  }
  if (!handlesOn) {
    handlesOn = true;
    syncToggle('handles', true);
    updateHandleVisibility();
  }
  syncRefUi();
} else if (query.get('ortho') === '1' || query.get('ortho') === 'true') {
  setFrontOrthoLock(true);
}
if (initialWigUrl) {
  fetch(initialWigUrl)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((data) => {
      human.setWig(readWigSurface(data));
      updateStats();
    })
    .catch((err) => showToast(`Could not load wig: ${(err as Error).message}`));
}
if (initialOutfitUrl) {
  fetch(initialOutfitUrl)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
    .then((data) => {
      human.setOutfit(readCapturedOutfit(data));
      updateStats();
    })
    .catch((err) => showToast(`Could not load captured outfit: ${(err as Error).message}`));
}
window.setTimeout(() => boot.classList.add('is-done'), 260);

(window as unknown as Record<string, unknown>).__parahuman = {
  scene,
  get camera() { return scene.activeCamera; },
  renderer: scene.renderer,
  controls: scene.controls,
  THREE,
  Raycaster: THREE.Raycaster,
  get human() { return human; },
  get inspector() { return inspector; },
  get handles() { return handles; },
  get rig() { return rig; },
  get refOverlay() { return refOverlay; },
  setFrontOrthoLock,
  loadPreset,
  randomize,
  exportCurrent,
  replaceHuman,
};

let last = performance.now();
function tick(now: number): void {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  scene.update(dt);
  handles.update();
  rig.update();
  refOverlay.update((p) => scene.projectWorld(p));
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

if (query.has('ui') && query.get('ui') === '0') {
  document.body.classList.add('hide-ui');
}
