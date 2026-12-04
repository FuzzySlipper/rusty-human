import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { spawnSync } from 'node:child_process';
import { PNG } from 'pngjs';
import { fitBody, type InputView } from '../authoring/orbit/fit';
import { cutout, guideImages, hasFigure, isSubject, overlap, overlay, readPixels, registerFront, sampleMask, writePixels, type Pixels } from '../authoring/orbit/images';
import { buildSubject, camera, raster, snapshot, stancePose, type BodyRecipe, type Framing } from '../authoring/orbit/surface';
import { colorRig, paintedView, preparePaint } from '../authoring/orbit/projection';
import { orbitSamples } from '../authoring/orbit/sampling';
import { verifyExport } from '../authoring/orbit/verify-export';
import { exportGLB, inspectBodyBuild, PORTRAIT_STANCE, readWigSurface, type WigSurface } from '../src/core';
import { Group, Mesh } from 'three';
import { carveWig, hairMaskPreview, measureWig, wigObservations } from '../authoring/orbit/wig';
import { portraitOverlay } from '../authoring/orbit/portrait-review';
import { legacyStudyStance } from '../src/core/rig/portrait';

const { positionals, values } = parseArgs({ allowPositionals: true, options: { case: { type: 'string' }, out: { type: 'string' } } });
const dir = resolve(values.case ?? '.'), out = resolve(values.out ?? dir);
const json = <T>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const save = (name: string, value: unknown) => writeFileSync(join(out, name), JSON.stringify(value, null, 2) + '\n');
const stageFile = (name: string) => existsSync(join(out, name)) ? join(out, name) : join(dir, name);
function framing() {
  const f = json<Framing>(join(dir, 'camera.json'));
  if (!Array.isArray(f.target) || f.target.length !== 3 || !f.target.every(Number.isFinite)
    || !(f.orthoScale > 0 && Number.isFinite(f.orthoScale)) || !Number.isFinite(f.pitch)
    || !Number.isInteger(f.frames) || f.frames < 2 || !Number.isInteger(f.size) || f.size < 2) {
    throw new Error('Cannot project this camera: check target, orthoScale, pitch, frames and size in camera.json.');
  }
  return f;
}
function readRecipe(file: string): BodyRecipe {
  const input = json<Omit<BodyRecipe, 'wig'> & { wig?: string | WigSurface }>(file),
    params = input.params;
  const legacy = legacyStudyStance(input.stance);
  const stance: BodyRecipe['stance'] = !legacy
    ? { ...PORTRAIT_STANCE, profile: 'portrait', ...input.stance }
    : input.stance;
  if (!params || typeof params !== 'object' || Array.isArray(params))
    throw new Error(file + ' needs a body parameter object to reproduce the subject.');
  if (!Number.isFinite(stance?.arms) || !Number.isFinite(stance?.legs))
    throw new Error(file + ' needs finite arm and leg stance angles.');
  let wig: WigSurface | undefined;
  if (input.wig)
    try {
      wig = readWigSurface(typeof input.wig === 'string' ? json(resolve(dirname(file), input.wig)) : input.wig);
    } catch (err) {
      console.warn('Using the procedural hair for this recipe:', (err as Error).message);
    }
  return { params, stance, ...(input.hairCapture ? { hairCapture: input.hairCapture } : {}), ...(wig ? { wig } : {}) };
}
const document = (r: BodyRecipe) => ({ schema: 'parahuman/1', quality: 'low', surfaceMode: 'styled', ...r, pose: stancePose(r.stance) });
function still(recipe: BodyRecipe, f: Framing, prefix: string, bare = false) {
  const human = buildSubject(recipe, 'low', bare ? 'blockout' : 'styled');
  try {
    const { clay } = guideImages(raster(snapshot(human), f, 0, f.size, true), f.size);
    writePixels(join(out, prefix + '.png'), clay);
  } finally { human.dispose(); }
}
function front() {
  const f = framing(), seed = readRecipe(join(dir, 'seed.json'));
  const registered = registerFront(readPixels(join(dir, 'drawing.png')), readPixels(join(dir, 'pose-guide.png')));
  const report = fitBody(seed, f, [{ yaw: 0, role: 'fit', image: registered.pixels }], 'front');
  save('front-fit.json', { ...report, registration: registered.transform });
  save('front-body.json', document(report.recipe));
  writeFileSync(join(out, 'drawing-registered.png'), PNG.sync.write(registered.pixels as PNG));
  still(report.recipe, f, 'front-guide'); still(report.recipe, f, 'front-skin', true);
  const size = 384, target = sampleMask(registered.pixels, size);
  for (const [name, recipe] of [['before', seed], ['after', report.recipe]] as const) {
    const h = buildSubject(recipe);
    try {
      writePixels(join(out, 'front-' + name + '-overlay.png'), overlay(raster(snapshot(h, false), f, 0, size).mask, target, size));
    } finally { h.dispose(); }
  }
  console.log(JSON.stringify({ stage: 'front', status: report.status, before: report.before, after: report.after, candidates: report.candidates }));
}
function encode(folder: string, file: string) {
  const run = spawnSync('ffmpeg', ['-hide_banner','-loglevel','error','-y','-framerate','24','-i',join(folder,'%03d.png'),
    '-c:v','libx264','-preset','fast','-crf','0','-pix_fmt','yuv444p','-threads','2',file], { encoding: 'utf8' });
  if (run.status !== 0) throw new Error('Orbit guide video was not encoded: ' + (run.error?.message ?? run.stderr));
}
function guide() {
  const f = framing(), recipe = readRecipe(stageFile('front-body.json')), dest = join(out, 'orbit', 'guide');
  const human = buildSubject(recipe);
  try {
    const surface = snapshot(human), cameras = [];
    for (const path of ['shaded', 'depth']) mkdirSync(join(dest, path), { recursive: true });
    for (let frame = 0; frame < f.frames; frame++) {
      const yaw = -360 * frame / (f.frames - 1), name = String(frame).padStart(3, '0') + '.png';
      const ims = guideImages(raster(surface, f, yaw, f.size, true), f.size);
      writePixels(join(dest, 'shaded', name), ims.clay); writePixels(join(dest, 'depth', name), ims.depth);
      cameras.push({ frame, ...camera(f, yaw) });
    }
    for (const path of ['shaded','depth']) encode(join(dest,path),join(dest,path+'.mp4'));
    writeFileSync(join(dest,'cameras.json'),JSON.stringify({ spec: 'puppet-orbit-guide/1', size: f.size, frames: f.frames,
      pitch_deg: f.pitch, target: f.target, ortho_scale: f.orthoScale, backdrop: [0,220,0], lighting:'even', hands:'relaxed', cameras }, null, 2));
    console.log(dest);
  } finally { human.dispose(); }
}
interface ViewFile { yaw: number; role: 'fit' | 'check'; file: string }
function sample() {
  const guide = json<{ cameras: { frame: number; azimuth_deg: number }[] }>(stageFile('orbit/guide/cameras.json'));
  const run = json<{ frames: number }>(stageFile('orbit/run.json'));
  const samples = orbitSamples(guide.cameras, run.frames, 8);
  const bank = orbitSamples(guide.cameras, run.frames, Math.min(24, guide.cameras.length - 1));
  const observations: ViewFile[] = [], paintings = [], missing = [];
  mkdirSync(join(out, 'views'), { recursive: true });
  for (const v of new Map([...samples, ...bank].map(v => [v.frame, v])).values()) {
    const raw = stageFile('orbit/frames/frame_' + String(v.frame + 1).padStart(5, '0') + '_.png');
    const file = 'views/' + String(v.frame).padStart(3, '0') + '.png';
    if (!existsSync(raw)) { missing.push(v.frame); continue; }
    writePixels(join(out, file), cutout(readPixels(raw)));
    const slot = samples.findIndex(s => s.frame === v.frame);
    if (slot >= 0) observations.push({ ...v, file, role: slot % 2 === 0 ? 'fit' : 'check' });
    if (bank.some(s => s.frame === v.frame)) paintings.push({ ...v, file });
  }
  const status = samples.length ? 'calibrated' : 'uncalibrated';
  save('views.json', observations);
  save('paint-views.json', paintings.sort((a, b) => a.frame - b.frame));
  save('sampling.json', { status, guideFrames: guide.cameras.length, generatedFrames: run.frames, missing });
  console.log(status, observations.length, 'views');
}
function readViews(filename = 'views.json') {
  const views: InputView[] = [], missing: { yaw: number; reason: string }[] = [];
  const manifest = stageFile(filename);
  if (!existsSync(manifest)) {
    console.warn('No ' + filename + ' available; retaining the earlier character.');
    return { views, missing };
  }
  let records: ViewFile[];
  try { records = json<ViewFile[]>(manifest); }
  catch (err) {
    console.warn('Unreadable view list ' + filename + ': ' + (err as Error).message); return { views, missing };
  }
  if (!Array.isArray(records)) {
    console.warn(filename + ' has no view list; retaining the available appearance.'); return { views, missing };
  }
  for (const view of records) {
    if (!view || !Number.isFinite(view.yaw) || typeof view.file !== 'string'
      || (filename === 'views.json' && view.role !== 'fit' && view.role !== 'check')) {
      console.warn('Skipping an orbit observation without a camera angle, image or sampling role.');
      if (view && Number.isFinite(view.yaw)) missing.push({ yaw: view.yaw, reason: 'invalid observation record' });
      continue;
    }
    try { views.push({ ...view, role: view.role ?? 'fit', image: readPixels(join(dirname(manifest), view.file)) }); }
    catch (err) {
      const reason = 'unreadable orbit painting ' + view.file;
      console.warn(reason, (err as Error).message); missing.push({ yaw: view.yaw, reason });
    }
  }
  return { views, missing };
}
function refine() {
  const f = framing(), first = readRecipe(stageFile('front-body.json')), { views, missing } = readViews();
  const anchor = first.stance.profile==='portrait' ? registerFront(readPixels(join(dir,'drawing.png')),readPixels(join(dir,'pose-guide.png'))).pixels : undefined;
  const report = fitBody(first, f, views, 'orbit',anchor);
  report.omitted.push(...missing);
  save('orbit-fit.json', report); save('final-body.json', document(report.recipe));
  const measurements: Record<string, unknown> = {};
  for (const [name, recipe] of [['before',first],['after',report.recipe]] as const) {
    const human = buildSubject(recipe);
    try {
      const surface = snapshot(human);
      const { chest, waist, hips } = inspectBodyBuild(human).rest;
      measurements[name] = { chest, waist, hips };
      for (const v of views) {
        const size = 384, r = raster(surface, f, v.yaw, size, true), id = Math.round((360 + v.yaw) % 360);
        writePixels(join(out, name + '-' + id + '-overlay.png'), overlay(r.mask, sampleMask(v.image, size), size));
        writePixels(join(out, name + '-' + id + '-surface.png'), guideImages(r, size).clay);
      }
    } finally { human.dispose(); }
  }
  save('body-changes.json', measurements);
  console.log(JSON.stringify({ stage: 'orbit', status: report.status, fitGain: report.trainGain, checkGain: report.heldOutGain,
    changes: report.moves, omitted: report.omitted }));
}
function captureHair() {
  const recipe = readRecipe(stageFile('final-body.json'));
  if (recipe.hairCapture !== 'orbit') return;
  const previousWig = recipe.wig;
  delete recipe.wig;
  const fit = readViews().views,
    held = new Set(fit.filter((v) => v.role === 'check').map((v) => v.yaw));
  const source = existsSync(stageFile('paint-views.json')) ? readViews('paint-views.json').views : fit;
  const selected = source
    .filter((v) => held.has(v.yaw) || Math.abs(v.yaw % 30) < 0.001)
    .map((v) => ({ ...v, role: held.has(v.yaw) ? ('check' as const) : ('fit' as const) }));
  const f = framing(),
    observations = wigObservations(selected, f),
    train = observations.filter((v) => v.role === 'fit');
  const human = buildSubject(recipe);
  try {
    const drawing = registerFront(readPixels(join(dir, 'drawing.png')), readPixels(join(dir, 'pose-guide.png'))).pixels;
    const original = wigObservations([{ yaw: 0, role: 'check', image: drawing }], f);
    const drawingBefore = measureWig(human, f, original),
      before = measureWig(human, f, observations),
      candidate = carveWig(human, f, train);
    const head = human.anatomy.head,
      close = {
        ...f,
        target: head.center.toArray() as [number, number, number],
        orthoScale: head.height * 1.6,
        pitch: 12,
      };
    writePixels(join(out, 'hair-before.png'), guideImages(raster(snapshot(human), close, -45, 384, true), 384).clay);
    if (candidate) human.setWig(candidate);
    const proposed = candidate ? measureWig(human, f, observations) : before;
    const checks = before.filter((v) => v.role === 'check');
    const average = (list: typeof before, field: 'figureIou' | 'hairIou') =>
      list.filter((v) => v.role === 'check').reduce((s, v) => s + v[field], 0) / Math.max(1, checks.length);
    const hairGain = average(proposed, 'hairIou') - average(before, 'hairIou');
    const figureGain = average(proposed, 'figureIou') - average(before, 'figureIou');
    const promote = !!candidate && checks.length >= 2 && hairGain > 0.01 && figureGain >= -0.004;
    if (candidate) save(promote ? 'wig.json' : 'proposed-wig.json', candidate);
    if (!promote && previousWig) save('wig.json', previousWig);
    if (candidate) {
      const surface = snapshot(human),
        part = surface.parts.find((p) => p.mesh.name === 'wig')!;
      writePixels(join(out, 'hair-proposed.png'), guideImages(raster(surface, close, -45, 384, true), 384).clay);
      const wigOnly = {
        ...surface,
        faces: surface.faces.filter((i) => i >= part.start && i < part.start + part.count),
      };
      writePixels(join(out, 'wig-surface.png'), guideImages(raster(wigOnly, close, -135, 384, true), 384).clay);
    }
    save('final-body.json', { ...document(recipe), ...(promote || previousWig ? { wig: 'wig.json' } : {}) });
    for (const v of observations.filter((v) => v.yaw === 0 || v.yaw === -90 || v.yaw === -180))
      writePixels(join(out, 'hair-mask-' + Math.abs(v.yaw) + '.png'), hairMaskPreview(v));
    save('wig-fit.json', {
      status: promote ? 'mounted' : previousWig ? 'retained-previous' : 'retained-procedural',
      fitViews: train.length,
      heldOutViews: checks.length,
      hairGain,
      figureGain,
      before,
      proposed,
      originalDrawing: { before: drawingBefore, proposed: measureWig(human, f, original) },
      vertices: (candidate?.positions.length ?? 0) / 3,
      triangles: (candidate?.indices.length ?? 0) / 3,
    });
    console.log('Wig', promote ? 'mounted' : 'retained procedural hair', hairGain, figureGain);
  } finally {
    human.dispose();
  }
}
function auditPortrait() {
  const f = framing(),
    painting = registerFront(readPixels(join(dir, 'drawing.png')), readPixels(join(dir, 'pose-guide.png'))).pixels;
  const reports: Record<string, unknown> = {};
  writePixels(join(out, 'registered-paint.png'), cutout(painting));
  for (const [name, file] of [
    ['control', 'control-body.json'],
    ['first', 'front-body.json'],
    ['final', 'final-body.json'],
  ]) {
    if (!existsSync(stageFile(file))) continue;
    const human = buildSubject(readRecipe(stageFile(file)));
    try {
      const result = portraitOverlay(human, f, painting, 0);
      writePixels(join(out, name + '-edges.png'), result.outline);
      writePixels(join(out, name + '-axes.png'), result.axesLayer);
      writePixels(join(out, name + '-nudges.png'), result.nudges);
      writePixels(
        join(out, name + '-clay.png'),
        cutout(guideImages(raster(snapshot(human), f, 0, 768, true), 768).clay),
      );
      reports[name] = result.report;
      if (name === 'control' || name === 'final') {
        const evidence = readViews().views;
        reports[name + 'Orbit'] = evidence.map((v) => ({
          ...portraitOverlay(human, f, v.image, v.yaw, 256).report,
          role: v.role,
        }));
      }
    } finally {
      human.dispose();
    }
  }
  save('portrait-check.json', reports);
}
/** Include missed silhouette pixels when comparing to a held-out painting. */
function paintError(pixels: PNG, truth: Pixels) {
  let sum = 0, count = 0;
  for (let y = 0; y < pixels.height; y++) for (let x = 0; x < pixels.width; x++) {
    const j = Math.floor((y + 0.5) * truth.height / pixels.height) * truth.width + Math.floor((x + 0.5) * truth.width / pixels.width);
    if (!isSubject(truth, j)) continue;
    for (let k = 0; k < 3; k++) sum += Math.abs(pixels.data[(y * pixels.width + x) * 4 + k] - truth.data[j * 4 + k]);
    count += 3;
  }
  return count ? Number((sum / count).toFixed(2)) : null;
}
async function deliver() {
  const f = framing(), first = readRecipe(stageFile('front-body.json')), final = readRecipe(stageFile('final-body.json'));
  const omitted = new Set(json<{ omitted: { yaw: number }[] }>(stageFile('orbit-fit.json')).omitted.map(v => v.yaw));
  const views = readViews().views.filter(v => !omitted.has(v.yaw));
  const appearance = readPixels(existsSync(stageFile('repaint.png')) ? stageFile('repaint.png') : join(dir,'drawing.png'));
  const heldOut = [], reg = registerFront(appearance,readPixels(join(dir,'pose-guide.png')));
  const size = 384;
  let repaintOverlap = 0;
  for (const [stage, recipe] of [['before', first], ['after', final]] as const) {
    const human = buildSubject(recipe);
    try {
      const surface = snapshot(human);
      if (stage === 'before') repaintOverlap = overlap(raster(surface, f, 0, 256).mask, sampleMask(reg.pixels, 256));
      const training = preparePaint(surface, f, views.filter(v => v.role === 'fit'));
      for (const v of views.filter(v => v.role === 'check')) {
        const proof = paintedView(surface, f, training, v.yaw, size);
        const id = Math.round((360 + v.yaw) % 360);
        writePixels(join(out, stage + '-' + id + '-projection.png'), proof.pixels);
        heldOut.push({ stage, yaw: v.yaw, paintedFraction: proof.coveredFraction, errorOnPaintedFigure: paintError(proof.pixels, v.image) });
      }
      if (stage === 'after') {
        const paintings = existsSync(stageFile('paint-views.json')) ? readViews('paint-views.json').views : views;
        const dense = paintings.filter(v => !omitted.has(v.yaw) && hasFigure(v.image));
        const usable = dense.length ? dense : views;
        const frontOnly: InputView = { yaw: 0, role: 'fit', image: registerFront(appearance, readPixels(stageFile('front-guide.png'))).pixels };
        const bank = preparePaint(surface, f, usable.length ? usable : [frontOnly]);
        const proof = paintedView(surface, f, bank, -32.5, 640);
        writePixels(join(out, 'final-projection.png'), proof.pixels);
        const coverage = colorRig(surface, f, bank);
        if (typeof FileReader === 'undefined') Object.defineProperty(globalThis, 'FileReader', { value: class {
          result?: ArrayBuffer; onloadend?: () => void;
          async readAsArrayBuffer(blob: Blob) { this.result = await blob.arrayBuffer(); this.onloadend?.(); }
        } });
        const data = await human.exportGLB();
        writeFileSync(join(out, 'character.glb'), new Uint8Array(data));
        const wig = human.meshes.hair;
        let accessory: ArrayBuffer | undefined;
        if (wig?.name === 'wig') {
          const head = human.skeleton.bones.get('head')!,
            g = wig.geometry.clone();
          g.applyMatrix4(head.matrixWorld.clone().invert().multiply(wig.matrixWorld));
          const local = new Mesh(g, wig.material);
          local.name = 'wig';
          local.userData.mountBone = 'head';
          try {
            accessory = await exportGLB(new Group().add(local));
            writeFileSync(join(out, 'wig.glb'), new Uint8Array(accessory));
          } finally {
            g.dispose();
          }
        }
        const loaded = await verifyExport(data, human, f, accessory);
        writePixels(join(out, 'glb-vertex-colors.png'), loaded.preview);
        save('export-check.json', loaded.report);
        save('projection.json', { repaintOverlap, heldOut, exportVertexCoverage: coverage, appearanceViews: bank.length,
          appearanceSource: usable.length ? 'orbit' : 'front-fallback',
          novelYaw: -32.5, novelViewPaintedFraction: proof.coveredFraction });
      }
    } finally { human.dispose(); }
  }
}
mkdirSync(out, { recursive: true });
const commands = { front, guide, sample, refine, wig: captureHair, audit: auditPortrait, export: deliver };
const command = positionals[0];
const stages = command === 'replay' ? (readRecipe(join(dir,'seed.json')).stance.profile==='portrait'
  ? ['front','refine','wig','export','audit'] : ['front','refine','export']) : [command];
if (stages.every(s => Object.hasOwn(commands, s))) {
  const timing: Record<string, number> = {};
  for (const s of stages) {
    const start = performance.now();
    await commands[s as keyof typeof commands]();
    timing[s] = Math.round(performance.now() - start);
  }
  save(command + '-timing.json', timing);
} else {
  console.error('Usage: pnpm character front|guide|sample|refine|wig|audit|export|replay --case CHARACTER_DIR [--out RUN_DIR]');
  process.exitCode = 1;
}
