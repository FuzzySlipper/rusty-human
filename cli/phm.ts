import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { studyParameters } from '../src/core/rig/portrait';
import { parseArgs } from 'node:util';
import {
  BLOCKOUT_PRESETS, BLOCKOUT_RIG_PROFILE, createHuman, inspectHuman, inspectBodyBuild, inspectHand, inspectAnkle, inspectFistSilhouette, parameterIssues, readMeasuredRecipe, SIDES,
  POSE_BY_ID, PRESET_BY_ID, PARAMS, MATERIAL_ONLY_PARAMS, presetParams, readWigSurface, validateBlockout,
  type HumanOptions, type HumanParams, type PoseName, type PoseSpec,
} from '../src/core';

const usage = `phm inspect|validate [--preset NAME] [--params FILE] [--recipe FILE] [--quality low|medium|high] [--surface blockout|styled] [--json]
phm export-hand --side L|R --out hand.glb accepts the same subject and pose options as inspect.
phm parameters prints the parameter schema and each parameter's update path as JSON.
inspect accepts --pose NAME, --left-curl 0..1 and --right-curl 0..1. validate also checks open, half and fist on each hand.
With no input, validate builds Heavy, Willow and Measured HM08. Hand measurements are in millimetres, body distances in metres.`;

function quality(value: unknown): HumanOptions['quality'] {
  if (value === undefined || value === 'low' || value === 'medium' || value === 'high') return value;
  throw new Error('quality must be low, medium or high');
}

function surfaceMode(value: unknown): HumanOptions['surfaceMode'] {
  if (value === undefined || value === 'blockout' || value === 'styled') return value;
  throw new Error('surface must be blockout or styled');
}

async function readInput(path: string): Promise<{ options: HumanOptions; pose?: PoseSpec }> {
  const data: unknown = JSON.parse(await readFile(path, 'utf8'));
  const doc = data && typeof data === 'object' && 'params' in data ? data as Record<string, unknown> : undefined;
  if (doc?.schema !== undefined && doc.schema !== 'parahuman/1') throw new Error('Unknown human document schema: ' + doc.schema);
  if (doc?.rigProfile !== undefined && doc.rigProfile !== BLOCKOUT_RIG_PROFILE) throw new Error('Incompatible rig profile: ' + doc.rigProfile);
  const patch = doc ? doc.params : data;
  const issues = parameterIssues(patch);
  if (issues.length) throw new Error(issues.join('\n'));
  if (doc?.seed !== undefined && (typeof doc.seed !== 'number' || !Number.isFinite(doc.seed))) throw new Error('seed must be a finite number');
  let wig: HumanOptions['wig'];
  if (doc?.wig)
    try {
      wig = readWigSurface(
        typeof doc.wig === 'string' ? JSON.parse(await readFile(resolve(dirname(path), doc.wig), 'utf8')) : doc.wig,
      );
    } catch (err) {
      console.warn('Using procedural hair:', (err as Error).message);
    }
  return {
    options: { params: studyParameters(patch as Partial<HumanParams>,doc?.stance), quality: quality(doc?.quality), surfaceMode: surfaceMode(doc?.surfaceMode), seed: doc?.seed as number | undefined, wig },
    pose: doc?.pose as PoseSpec | undefined,
  };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    preset: { type: 'string' }, params: { type: 'string' }, recipe: { type: 'string' }, pose: { type: 'string' },
    'left-curl': { type: 'string' }, 'right-curl': { type: 'string' },
    side: { type: 'string' }, out: { type: 'string' },
    quality: { type: 'string' }, surface: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  const [command] = positionals;
  if (command === 'parameters' && positionals.length === 1) {
    console.log(JSON.stringify(PARAMS.map(p => ({ ...p, update: MATERIAL_ONLY_PARAMS.has(p.id) ? 'material' : 'surface' })), null, 2));
    return;
  }
  if (positionals.length !== 1 || (command !== 'inspect' && command !== 'validate' && command !== 'export-hand')) throw new Error(usage);
  const outputSide = values.side;
  if (command === 'export-hand' && ((outputSide !== 'L' && outputSide !== 'R') || !values.out)) throw new Error('export-hand needs --side L or R and an --out file for the requested hand.');
  if (values.preset && !PRESET_BY_ID.has(values.preset)) throw new Error('Unknown preset: ' + values.preset);
  if (values.pose && (!POSE_BY_ID.has(values.pose as PoseName) || command === 'validate')) throw new Error('--pose expects a named studio pose with inspect or export-hand');
  const curls = { L: values['left-curl'], R: values['right-curl'] };
  for (const value of Object.values(curls)) {
    if (value !== undefined && (command === 'validate' || !value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1))
      throw new Error('Use inspect or export-hand with a hand curl from 0 (open) to 1 (fist).');
  }
  const input = values.params ? await readInput(values.params) : { options: {} as HumanOptions, pose: undefined };
  const options: HumanOptions = {
    ...input.options,
    recipe: values.recipe ? readMeasuredRecipe(JSON.parse(await readFile(values.recipe, 'utf8'))) : undefined,
    quality: quality(values.quality ?? input.options.quality),
    surfaceMode: surfaceMode(values.surface ?? input.options.surfaceMode) ?? 'blockout',
  };
  function subject(preset: string): HumanOptions {
    const params = presetParams(preset);
    if (!values.preset && options.recipe) params['frame.height'] = options.recipe.heightMm / 1000;
    return { ...options, params: { ...params, ...input.options.params } };
  }
  if (command === 'inspect' || command === 'export-hand') {
    const human = createHuman({ ...subject(values.preset ?? 'everyday'), textures: false });
    try {
      human.setPose(values.pose as PoseName ?? input.pose ?? 'a-pose');
      for (const side of SIDES) if (curls[side] !== undefined) human.setHandCurl(side, Number(curls[side]));
      if (command === 'export-hand' && (outputSide === 'L' || outputSide === 'R')) {
        // Three's binary writer asks FileReader for array buffers. Node's
        // Blob provides the same binary data through its promise API.
        if (typeof FileReader === 'undefined') Object.defineProperty(globalThis, 'FileReader', { value: class {
          result?: ArrayBuffer; onloadend?: () => void;
          async readAsArrayBuffer(blob: Blob) { this.result = await blob.arrayBuffer(); this.onloadend?.(); }
        } });
        const data = await human.exportHandGLB(outputSide);
        await writeFile(values.out!, new Uint8Array(data));
        console.log(`Wrote ${values.out} (${data.byteLength} bytes, hand.close.${outputSide})`);
        return;
      }
      const report = inspectHuman(human);
      console.log(JSON.stringify({ ...report, bodyBuild: inspectBodyBuild(human), parameters: human.params, pose: human.getPose(),
        hands: SIDES.map(side => inspectHand(human, side)), ankles: SIDES.map(side => inspectAnkle(human, side)),
        fistSilhouettes: SIDES.filter(side => human.getHandCurl(side) === 1).map(side => inspectFistSilhouette(human, side)) }, null, 2));
      if (report.issues.length) process.exitCode = 1;
    } finally { human.dispose(); }
    return;
  }
  const presets = values.preset || values.params || values.recipe ? [values.preset ?? 'everyday'] : BLOCKOUT_PRESETS;
  const reports = presets.map(preset => {
    const config = subject(preset);
    const report = validateBlockout(config);
    if (input.pose === undefined) return { preset, ...report };
    const human = createHuman(config);
    try {
      human.setPose(input.pose);
      const { bounds, seams, issues } = inspectHuman(human);
      report.issues.push(...issues.map(issue => ({ ...issue, part: 'saved-pose/' + issue.part })));
      return { preset, ...report, savedPose: { bounds, seams } };
    } finally { human.dispose(); }
  });
  if (values.json) console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) {
    console.log(`${report.preset} (${report.heightMetres} m) · ${report.rigProfile}`);
    for (const p of report.poses) {
      const gaps = p.seams.flatMap(s => s.maxGapMetres === null ? [] : [s.maxGapMetres]);
      const gap = gaps.length ? (Math.max(...gaps) * 1000).toFixed(3) + ' mm' : 'unmeasurable';
      console.log(`  ${p.pose.padEnd(7)} floor ${(p.bounds.min[1] * 1000).toFixed(2)} mm, maximum joint gap ${gap}`);
    }
    const shape = report.bodyBuild[0].rest;
    console.log(`  build   chest/waist/hip widths ${[shape.chest, shape.waist, shape.hips].map(s => s.widthMm.toFixed(0)).join('/')} mm, upper-arm circumference ${shape.bicepsGirthMm.toFixed(0)} mm`);
    console.log(`  bust    left/right projection above rib wall ${shape.bust.sides.map(s => s.peak?.projectionMm.toFixed(1) ?? '—').join('/')} mm, ${shape.bust.anteriorTriangles} anterior chest triangles`);
    for (const pose of report.bodyBuild) console.log(`  ${pose.pose} neck/left shoulder/right shoulder folded edges ${[pose.neck, ...pose.shoulders].map(s => s.foldedEdges).join('/')}, jaw rim p95 ${pose.jawJoin.p95TurnDeg.toFixed(1)}°`);
    for (const ear of report.bodyBuild[0].ears) console.log(`  ear.${ear.side}  rim to bowl ${ear.rimToBowlMm.toFixed(1)} mm, posterior return ${ear.posteriorReturnMm.toFixed(1)} mm`);
    console.log(`  clip    elbow ${report.clip.degrees.toFixed(1)}°, hand travel ${(report.clip.handTravel * 100).toFixed(1)} cm`);
    for (const { side, sweep, silhouette } of report.hands) {
      const fist = sweep[2], gaps = fist.fingers.map(f => Math.min(f.tipToPalmMm, f.padToPalmMm));
      const shaft = fist.thumb.shaft.find(s => s.t === 0.52)!;
      console.log(`  thumb.${side} shaft at 52%, open ${shaft.openWidthMm.toFixed(1)} mm, closed ${shaft.widthMm.toFixed(1)} mm`);
      console.log(`  fist.${side}  finger–palm clearances ${gaps.map(v => v.toFixed(2)).join(', ')} mm, distal thumb pad ${fist.thumb.closestPadMm.toFixed(2)} mm; largest radial/end pockets ${silhouette.radial.largestPocketMm2.toFixed(1)}/${silhouette.distal.largestPocketMm2.toFixed(1)} mm²`);
    }
    for (const {side, sweep} of report.ankles) console.log(`  ankle.${side}  rest/−22°/+22° folded edges ${sweep.map(s => s.foldedEdges).join('/')}, maximum turns ${sweep.map(s => s.maxTurnDeg.toFixed(1)).join('/')}°`);
    console.log(`  ${report.issues.length} structural issues`);
    for (const issue of report.issues) console.log(`  ${issue.check} / ${issue.part}: ${issue.message}`);
  }
  if (reports.some(report => report.issues.length)) process.exitCode = 1;
}

main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
