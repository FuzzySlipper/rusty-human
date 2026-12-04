import './styles.css';
import * as THREE from 'three';
import {
  createHuman,
  seatedSupport,
  PRESETS,
  presetParams,
  randomParams,
  type BoneId,
  type HumanModel,
  type HumanParams,
} from '../core';
import { StudioScene, type CameraView } from './scene';
import { HandleOverlay } from './handles';
import { Inspector, type InspectorTab } from './inspector';
import { RigOverlay } from './rig-overlay';
import { studioRecipe } from './recipe';

type PresetSelection = string | 'custom' | 'random';

const query = new URLSearchParams(location.search);
const app = document.querySelector<HTMLDivElement>('#app')!;
app.innerHTML = '';

const portraitSvg = (preset: (typeof PRESETS)[number]): string => {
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
topbar.innerHTML = `
  <div class="brand">
    <span class="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 34 34"><circle cx="17" cy="10" r="4.2" fill="currentColor"/><path d="M9.5 28c0-6 3.2-9.2 7.5-9.2s7.5 3.2 7.5 9.2" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"/></svg>
    </span>
    <span class="brand-name">Parahuman</span>
    <span class="brand-sub">parametric human studio</span>
  </div>
  <div class="top-actions">
    <a class="action-button" href="/examples/characters/iven-rook/review.html">Iven Rook study</a>
    <a class="action-button" href="/examples/characters/mara-fen/review.html">Mara Fen study</a>
    <a class="action-button" href="/comparison.html">Compare recipe</a>
    <button class="action-button" data-action="copy" title="Copy params and pose as JSON">Copy config</button>
    <button class="action-button action-accent" data-action="export" title="Export the current rig as a binary GLB">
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
    <span class="count-pill">${PRESETS.length}</span>
  </div>
  <div class="preset-list"></div>
  <div class="preset-caption" id="preset-caption">Everyday · the neutral baseline</div>
  <button class="random-card" data-action="randomize">
    <span class="dice" aria-hidden="true">✦</span>
    <span><strong>Randomize</strong><em>seeded human variation</em></span>
    <span class="random-key">R</span>
  </button>
  <div class="rail-divider"></div>
  <div class="eyebrow">VIEW</div>
  <div class="quality-row">
    <label for="surface">Surface</label>
    <select id="surface" data-control="surface"><option value="blockout">Clay blockout</option><option value="styled">Styled</option></select>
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
    <label class="toggle-row"><span>3D handles</span><input type="checkbox" data-toggle="handles"><i></i><kbd>H</kbd></label>
    <label class="toggle-row"><span>Rig dots</span><input type="checkbox" data-toggle="rig"><i></i><kbd>G</kbd></label>
    <label class="toggle-row"><span>Wireframe</span><input type="checkbox" data-toggle="wireframe"><i></i></label>
    <label class="toggle-row"><span>Turntable</span><input type="checkbox" data-toggle="turntable"><i></i></label>
    <label class="toggle-row"><span>Floor</span><input type="checkbox" data-toggle="floor" checked><i></i></label>
  </div>
  <div class="quality-row">
    <label for="quality">Mesh density</label>
    <select id="quality" data-control="quality">
      <option value="low">Low · fast</option>
      <option value="medium">Medium</option>
      <option value="high" selected>High</option>
    </select>
  </div>
  <div class="rail-divider"></div>
  <div class="stats-card">
    <div class="stats-line"><span id="stat-preset">Everyday</span><span id="stat-height">1.78 m</span></div>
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
const saved = await studioRecipe(query.get('config')).catch((error: Error) => { startupWarning = error.message; return undefined; });
const quality = (query.get('quality') as 'low' | 'medium' | 'high' | null) ?? saved?.options.quality ?? 'high';
let human: HumanModel = createHuman({
  ...saved?.options,
  params: saved?.options.params ?? presetParams(query.get('preset') ?? 'everyday'),
  quality,
  surfaceMode: query.has('surface') ? (query.get('surface') === 'styled' ? 'styled' : 'blockout') : saved?.options.surfaceMode ?? 'blockout',
  textures: !query.has('plain'),
});
scene.scene.add(human.root);
try { human.setPose(saved?.pose ?? 'portrait'); }
catch (error) { startupWarning = (error as Error).message; human.setPose('portrait'); }
scene.setFrameHeight(human.params['frame.height']);
scene.setQualityShadows(human.quality);
scene.setView('threeQuarter', true);

let currentPreset: PresetSelection = saved ? 'custom' : query.get('preset') ?? 'everyday';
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
  if (force || head || torso || Math.abs(height - framedHeight) > 0.001) scene.setView(scene.activeCameraView, true);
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
      : PRESETS.find((preset) => preset.id === currentPreset)?.name ?? 'Everyday';
  const el = (id: string): HTMLElement | null => document.getElementById(id);
  if (el('stat-preset')) el('stat-preset')!.textContent = presetLabel;
  if (el('stat-height')) el('stat-height')!.textContent = `${human.params['frame.height'].toFixed(2)} m`;
  if (el('stat-verts')) el('stat-verts')!.textContent = verts.toLocaleString();
  if (el('stat-tris')) el('stat-tris')!.textContent = Math.round(tris).toLocaleString();
  if (el('stat-bones')) el('stat-bones')!.textContent = String(human.skeleton.bones.size);
  if (el('stat-seed')) el('stat-seed')!.textContent = currentSeed ? `seed ${currentSeed}` : 'baseline';
  if (el('stat-quality')) el('stat-quality')!.textContent = `${human.quality} quality`;
  const caption = el('preset-caption');
  if (caption) {
    if (currentPreset === 'custom') caption.textContent = 'Custom body · handles adjusted';
    else if (currentPreset === 'random') caption.textContent = `Seeded variation · #${currentSeed}`;
    else {
      const active = PRESETS.find((preset) => preset.id === currentPreset);
      caption.textContent = active ? `${active.name} · ${active.notes}` : 'Everyday · the neutral baseline';
    }
  }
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
  replaceHuman(presetParams(id), id, 0);
  showToast(`${PRESETS.find((preset) => preset.id === id)?.name ?? 'Preset'} loaded`);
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
  outfit: [],
  pose: [],
};

function updateHandleVisibility(): void {
  const tab = inspector.activeTabId;
  handles.setContext(HANDLE_GROUPS[tab]);
  handles.setEnabled(handlesOn && tab !== 'pose' && HANDLE_GROUPS[tab] !== null && HANDLE_GROUPS[tab]!.length > 0);
  hint.textContent = 'Drag to orbit · scroll to zoom';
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
    showToast(`${name.replace('-', ' ')} pose`);
  },
  onPortraitAngle: (key, degrees) => {
    const stance = human.portraitStance;
    if (!stance) return;
    human.setPose({portrait:{...stance,[key]:degrees},
      handCurl:{L:human.getHandCurl('L') ?? stance.handCurl,R:human.getHandCurl('R') ?? stance.handCurl}});
    rig.update(); handles.update();
  },
  onHandCurl: (side, value) => { human.setHandCurl(side, value); rig.update(); },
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
  },
  onResetPose: () => {
    human.resetPose();
    seatedPose = false;
    scene.setSeatGuide();
    frameSubject();
    inspector.setActivePose('a-pose');
    rig.update();
    showToast('Pose reset');
  },
  onResetJoint: (bone) => {
    human.setBoneRotation(bone, [0, 0, 0]);
    seatedPose = false;
    scene.setSeatGuide();
    inspector.setActivePose(null);
    rig.update();
  },
  onHoverParam: () => { /* handle highlighting is handled by Inspector rows */ },
  onTab: (tab: InspectorTab) => {
    updateHandleVisibility();
    if (tab !== 'pose' && handlesOn) updateHandleVisibility();
  },
});

const handles = new HandleOverlay(handleHost, {
  getHuman: () => human,
  getCamera: () => scene.camera,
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
  raycaster.layers.mask = scene.camera.layers.mask;
  const rect = scene.renderer.domElement.getBoundingClientRect();
  pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, scene.camera);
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

document.querySelectorAll<HTMLElement>('[data-action]').forEach((element) => {
  element.addEventListener('click', () => {
    const action = element.dataset.action;
    if (action === 'randomize') randomize();
    if (action === 'export') void exportCurrent();
    if (action === 'copy') copyConfig();
  });
});

const presetList = leftRail.querySelector<HTMLElement>('.preset-list')!;
for (const preset of PRESETS) {
  const card = document.createElement('button');
  card.type = 'button';
  card.className = 'preset-card';
  card.dataset.preset = preset.id;
  card.innerHTML = `<span class="preset-avatar">${portraitSvg(preset)}</span>
    <span class="preset-copy"><strong>${preset.name}</strong><em>${preset.notes}</em></span>
    <span class="preset-arrow">↗</span>`;
  card.title = `${preset.name} — ${preset.tagline}\n${preset.notes}`;
  card.addEventListener('click', () => loadPreset(preset.id));
  presetList.appendChild(card);
}

document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    document.querySelectorAll('[data-view]').forEach((item) => item.classList.remove('is-active'));
    button.classList.add('is-active');
    scene.setView(button.dataset.view as CameraView);
  });
});

document.querySelectorAll<HTMLInputElement>('[data-toggle]').forEach((input) => {
  input.addEventListener('change', () => {
    const name = input.dataset.toggle;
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
    if (name === 'turntable') scene.setTurntable(input.checked);
    if (name === 'floor') scene.setFloorVisible(input.checked);
    if (name === 'figure-light') scene.setFigureLighting(input.checked);
  });
});

const surfaceControl = leftRail.querySelector<HTMLSelectElement>('#surface')!;
surfaceControl.value = human.surfaceMode;
surfaceControl.addEventListener('change', () => {
  human.setSurfaceMode(surfaceControl.value === 'styled' ? 'styled' : 'blockout');
  onHumanChanged();
});
syncToggle('handles', handlesOn);
syncToggle('figure-light', query.get('lighting') === 'figure');

leftRail.querySelector<HTMLSelectElement>('[data-control="quality"]')?.addEventListener('change', (event) => {
  const value = (event.target as HTMLSelectElement).value as 'low' | 'medium' | 'high';
  setQuality(value);
});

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
  const views: Record<string, CameraView> = { '1': 'front', '2': 'threeQuarter', '3': 'side', '4': 'back' };
  if (views[event.key]) {
    document.querySelectorAll('[data-view]').forEach((item) => item.classList.remove('is-active'));
    document.querySelector(`[data-view="${views[event.key]}"]`)?.classList.add('is-active');
    scene.setView(views[event.key]);
  }
});

window.addEventListener('resize', () => scene.resize());

/* ── boot ───────────────────────────────────────────────────────────────── */
rig.setHuman(human);
rig.setVisible(false);
updateHandleVisibility();
updateStats();
inspector.refreshAll();
inspector.setActivePose(saved?.pose ? null : 'portrait');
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
window.setTimeout(() => boot.classList.add('is-done'), 260);

(window as unknown as Record<string, unknown>).__parahuman = {
  scene,
  camera: scene.camera,
  renderer: scene.renderer,
  controls: scene.controls,
  THREE,
  Raycaster: THREE.Raycaster,
  get human() { return human; },
  get inspector() { return inspector; },
  get handles() { return handles; },
  get rig() { return rig; },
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
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

if (query.has('ui') && query.get('ui') === '0') {
  document.body.classList.add('hide-ui');
}
