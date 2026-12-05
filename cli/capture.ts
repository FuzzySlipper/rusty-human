import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BufferGeometry, Float32BufferAttribute, Group, Mesh } from 'three';
import { readRawMesh } from '../authoring/capture/mesh-file';
import { cutout, guideImages, writePixels } from '../authoring/orbit/images';
import { buildSubject, raster, snapshot, type BodyRecipe, type Framing } from '../authoring/orbit/surface';
import { CAPTURE_PARTS, captureOutfit, PORTRAIT_STANCE, type CapturePart, type HumanModel, type HumanQuality } from '../src/core';

const usage = `Capture an outfit from a mesher's reconstruction of our dressed base body.

  pnpm capture --body <recipe.json> --mesh <dressed.glb|obj> --out <dir> [options]

  --body      recipe the dressed images were rendered from: { params, stance? }
  --mesh      the mesher's output (any frame: scale, yaw and offset are fitted)
  --out       folder for outfit.json, capture-report.json and clay renders
  --quality   skin density the outfit is indexed on (low|medium|high, default low)
  --covered   comma-separated parts known to be clothed, e.g. body.foot.L,body.foot.R
  --yaw       starting yaw guess in degrees, when the mesh faces well off +z
  --hanging   height above which cloth counts as hanging clear, metres (default 0.045)`;

const { values } = parseArgs({ options: {
  body: { type: 'string' }, mesh: { type: 'string' }, out: { type: 'string' }, quality: { type: 'string' },
  covered: { type: 'string' }, yaw: { type: 'string' }, hanging: { type: 'string' }, help: { type: 'boolean' },
} });
if (values.help || !values.body || !values.mesh || !values.out) { console.log(usage); process.exit(values.help ? 0 : 1); }
const quality = (values.quality ?? 'low') as HumanQuality;
if (!['low', 'medium', 'high'].includes(quality)) throw new Error('--quality takes low, medium or high.');
const covered = (values.covered ?? '').split(',').filter(Boolean) as CapturePart[];
for (const part of covered) if (!(CAPTURE_PARTS as readonly string[]).includes(part)) {
  throw new Error(`--covered names ${part}; the parts are ${CAPTURE_PARTS.join(', ')}.`);
}
const input = JSON.parse(readFileSync(resolve(values.body), 'utf8')) as Partial<BodyRecipe>;
if (!input.params || typeof input.params !== 'object') throw new Error(values.body + ' needs a params object.');
const recipe: BodyRecipe = { params: input.params, stance: input.stance ?? { ...PORTRAIT_STANCE, profile: 'portrait' } };
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

const body = buildSubject(recipe, quality, 'styled');
const raw = readRawMesh(resolve(values.mesh));
const started = performance.now();
const yaw = values.yaw === undefined ? undefined : Number(values.yaw);
const { outfit, report, registered } = captureOutfit(body, raw, {
  covered, hanging: values.hanging === undefined ? undefined : Number(values.hanging),
  ...(yaw === undefined ? {} : { yawGuess: yaw }),
});
writeFileSync(join(out, 'outfit.json'), JSON.stringify(outfit) + '\n');
writeFileSync(join(out, 'capture-report.json'), JSON.stringify(report, null, 2) + '\n');

// Clay renders: the bare body, the registered mesh over the same framing, and the outfit worn.
const height = body.anatomy.height;
const framing: Framing = { target: [0, height / 2, 0], orthoScale: height * 1.12, pitch: 0, size: 640, frames: 8 };
const render = (name: string, subject: Pick<HumanModel, 'root'>) => {
  for (const turn of [0, 90, 180]) {
    writePixels(join(out, `${name}-${turn}.png`), cutout(guideImages(raster(snapshot(subject), framing, turn, framing.size, true), framing.size).clay));
  }
};
for (const [name, mesh] of Object.entries(body.meshes)) mesh.visible = name.startsWith('body.');
render('body', body);
const hullGeometry = new BufferGeometry();
hullGeometry.setAttribute('position', new Float32BufferAttribute(registered.positions, 3));
hullGeometry.setIndex(Array.from(registered.indices));
const hull = new Group().add(new Mesh(hullGeometry));
render('registered', { root: hull });
const worn = buildSubject(recipe, quality, 'styled', outfit);
render('worn', worn);
const r = report.registration;
console.log(`registered: scale ${r.scale.toFixed(4)}, yaw ${r.yawDeg.toFixed(2)}°, offset ${r.translation.map(v => (v * 1000).toFixed(0)).join(' ')} mm, `
  + `bare-skin residual ${r.residualMm.toFixed(1)} mm (p90 ${r.p90Mm.toFixed(1)})`);
for (const [part, p] of Object.entries(report.parts)) {
  console.log(`  ${part.padEnd(12)} covered ${(p.coverage * 100).toFixed(0).padStart(3)}%  mean ${p.meanHeightMm.toFixed(1)} mm  `
    + `max ${p.maxHeightMm.toFixed(0)} mm  hanging ${(p.hangingFraction * 100).toFixed(0)}%  outside the mesh ${(p.outside * 100).toFixed(0)}%`);
}
console.log(`wrote ${out} in ${((performance.now() - started) / 1000).toFixed(1)} s`);
body.dispose(); worn.dispose();
