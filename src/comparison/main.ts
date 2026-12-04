import './style.css';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import referenceUrl from '../../authoring/references/hm08.obj?url';
import { readReferenceObj } from '../../authoring/reference-mesh';
import type { compareFit } from '../../authoring/compare-fit';
import { createHuman } from '../core/human';
import { hm08 } from '../core/recipes/hm08';
import { detailTransform, frameGenerated, referenceParts, type Frame } from './framing';

const plates = document.querySelector<HTMLElement>('#plates')!;
const status = document.querySelector<HTMLElement>('#status')!;
const query = new URLSearchParams(location.search);
const angles = { front: [0, 0, 1], quarter: [0.57, 0.035, 1], side: [1, 0, 0], back: [0, 0, -1] } as const;
const footAngles = { front: [0, 1, 0.45], quarter: [0.71, 0.66, 1], side: [1, 0.1, 0], back: [0, 0.24, -1] } as const;
type Angle = keyof typeof angles;

async function openComparison() {
  const response = await fetch(referenceUrl);
  if (!response.ok) throw new Error('Reference OBJ could not be loaded (' + response.status + ')');
  const sourceText = await response.text();
  const source = readReferenceObj(sourceText, hm08.heightMm);
  const options = { surfaceMode: 'blockout' as const, params: { 'frame.height': hm08.heightMm / 1000 } };
  const original = createHuman(options), regenerated = createHuman({ ...options, recipe: hm08 });
  const clay = new THREE.MeshStandardMaterial({ color: '#bdafa2', roughness: 0.88 });
  const reference = referenceParts(source, regenerated, clay);
  const actors = [original.root, reference.model, regenerated.root].map(model => {
    const group = new THREE.Group(); group.matrixAutoUpdate = false; group.add(model); return group;
  });
  const scenes = actors.map(actor => {
    const scene = new THREE.Scene();
    scene.overrideMaterial = clay;
    scene.add(actor, new THREE.HemisphereLight(0xf4f2eb, 0x929084, 1.1));
    const key = new THREE.DirectionalLight(0xffead5, 2.5); key.position.set(-3, 4, 4);
    const fill = new THREE.DirectionalLight(0xc4d9eb, 0.9); fill.position.set(3, 1, 2);
    const back = new THREE.DirectionalLight(0xffeddd, 1.4); back.position.set(1, 2, -3);
    scene.add(key, fill, back);
    return scene;
  });
  const renderer = new THREE.WebGLRenderer({ canvas: plates.querySelector('canvas')!, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0, 0);
  renderer.setScissorTest(true);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 20);
  const controls = new OrbitControls(camera, plates);
  controls.enablePan = false; controls.enableZoom = false;
  const requestedFrame = query.get('frame'), requestedAngle = query.get('view');
  let frame: Frame = requestedFrame === 'hand' || requestedFrame === 'foot' || requestedFrame === 'head' ? requestedFrame : 'body';
  let angle: Angle = requestedAngle === 'side' || requestedAngle === 'quarter' || requestedAngle === 'back' ? requestedAngle : 'front';
  const areas = [...plates.querySelectorAll<HTMLElement>('.view')];
  function draw() {
    const box = plates.getBoundingClientRect();
    const w = plates.clientWidth, h = plates.clientHeight;
    renderer.setSize(w, h, false);
    areas.forEach((area, index) => {
      const r = area.getBoundingClientRect();
      const x = r.left - box.left - plates.clientLeft, y = h - (r.bottom - box.top - plates.clientTop);
      const aspect = r.width / r.height;
      const spans = { body: [1.91, 1.14], head: [0.38, 0.32], hand: [0.24, 0.17], foot: [0.31, 0.29] };
      const [vertical, horizontal] = spans[frame], span = Math.max(vertical, horizontal / aspect);
      camera.left = -span * aspect / 2; camera.right = -camera.left;
      camera.top = span / 2; camera.bottom = -camera.top;
      camera.updateProjectionMatrix();
      renderer.setViewport(x, y, r.width, r.height);
      renderer.setScissor(x, y, r.width, r.height);
      renderer.render(scenes[index], camera);
    });
  }
  function setView() {
    const centers = { body: [0, 0.875, 0.025], head: [0, 1.625, 0.045], hand: [0, -0.086, 0], foot: [0, 0.052, 0.061] } as const;
    controls.target.fromArray(centers[frame]);
    actors.forEach((actor, i) => {
      actor.matrix.copy(detailTransform(i === 0 ? original : regenerated, frame)); actor.matrixWorldNeedsUpdate = true;
    });
    frameGenerated(original, frame); frameGenerated(regenerated, frame); reference.select(frame);
    camera.position.fromArray((frame === 'foot' ? footAngles : angles)[angle]).normalize().multiplyScalar(4).add(controls.target);
    controls.update();
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-frame]')) btn.setAttribute('aria-pressed', String(btn.dataset.frame === frame));
    for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-angle]')) {
      btn.setAttribute('aria-pressed', String(btn.dataset.angle === angle));
      const names = { front: frame === 'hand' ? 'Palm' : frame === 'foot' ? 'Top' : 'Front',
        back: frame === 'hand' ? 'Dorsal' : frame === 'foot' ? 'Heel' : 'Back', side: 'Profile', quarter: '3/4' };
      btn.textContent = names[btn.dataset.angle as Angle];
    }
    document.querySelector('#first-subject')!.textContent = frame === 'hand' || frame === 'foot' ? 'Procedural basis' : 'Original blockout';
    history.replaceState(null, '', '?frame=' + frame + '&view=' + angle);
    draw();
  }
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-frame]')) btn.onclick = () => { frame = btn.dataset.frame as Frame; setView(); };
  for (const btn of document.querySelectorAll<HTMLButtonElement>('[data-angle]')) btn.onclick = () => { angle = btn.dataset.angle as Angle; setView(); };
  controls.addEventListener('change', draw);
  const observer = new ResizeObserver(draw); observer.observe(plates);
  setView();
  status.textContent = 'Measuring the generated skin against the source…';
  const measurement = new Worker(new URL('./measure-worker.ts', import.meta.url), { type: 'module' });
  measurement.onmessage = ({data: report}: MessageEvent<ReturnType<typeof compareFit>>) => {
    const tbody = document.querySelector('#scores')!;
    for (const region of ['head', 'trunk', 'arm', 'leg', 'hand', 'foot'] as const) {
      const before = report.original[region], after = report.measured[region];
      const tr = document.createElement('tr');
      for (const value of [region[0].toUpperCase() + region.slice(1), before.meanMm + ' mm', after.meanMm + ' mm', before.misses + ' / ' + after.misses]) {
        const cell = document.createElement('td'); cell.textContent = value; tr.append(cell);
      }
      tbody.append(tr);
    }
    status.textContent = 'Drag to orbit all three figures.';
    measurement.terminate();
  };
  measurement.onerror = event => { status.textContent = 'Surface measurement failed. ' + event.message; measurement.terminate(); };
  measurement.postMessage(sourceText);
  window.addEventListener('pagehide', event => {
    if (event.persisted) return;
    measurement.terminate(); observer.disconnect(); controls.dispose(); renderer.dispose(); clay.dispose();
    reference.model.traverse(o => { if (o instanceof THREE.Mesh) o.geometry.dispose(); });
    original.dispose(); regenerated.dispose();
  }, { once: true });
}
openComparison().catch((e: Error) => { status.textContent = e.message; });
