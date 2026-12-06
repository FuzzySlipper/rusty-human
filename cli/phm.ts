import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { studyParameters } from '../src/core/rig/portrait';
import { parseArgs } from 'node:util';
import {
  BLOCKOUT_RIG_PROFILE, MPFB_RIG_PROFILE, PARAM_BY_ID, createHuman, exportVdtmProfile, inspectHuman, inspectBodyBuild, inspectHand, inspectAnkle, inspectFistSilhouette, normalizePresetId, parameterIssues, readCapturedOutfit, readMeasuredRecipe, SIDES,
  POSE_BY_ID, PRESET_BY_ID, PRESETS, PARAMS, MATERIAL_ONLY_PARAMS, presetParams, readWigSurface, validateBlockout, validateMpfbHuman,
  type HumanOptions, type HumanParams, type ParamId, type PoseName, type PoseSpec, type PresetCategory, type VdtmSourceBuild,
} from '../src/core';
import { runBoundariesCli, runCarveClothCli, runFitCli, runMatchHairCli } from '../authoring/orbit/cli-fit';
import { deletePresetFromDisk, readPresetCatalog, savePresetToDisk } from './preset-store';

const usage = `phm inspect|validate [--preset NAME] [--params FILE] [--wig FILE] [--outfit FILE] [--recipe FILE] [--step 0..5] [--quality low|medium|high] [--surface blockout|styled] [--json]
phm preset list [--category bare|clothed|armored] [--tag TAG] [--json]
phm preset show <id> [--json]
phm preset save <id> [--params FILE] [--from PRESET] [--set key=val ...] [--name NAME] [--category bare|clothed|armored] [--tagline TEXT] [--notes TEXT] [--tags a,b,c] [--json]
phm preset delete <id> [--json]
phm boundaries --front PNG [--preset NAME] [--params FILE] [--framing FILE] [--yaw DEG] [--size PX] [--part-id-out PNG] [--json]
phm fit --front PNG [--preset NAME] [--params FILE] [--orbit-view YAW:PNG ...] [--check-view YAW:PNG ...] [--framing FILE] [--phase front|orbit|both] [--out FILE] [--report FILE] [--part-id-out PNG] [--json]
phm match-hair --front PNG [--preset NAME] [--params FILE] [--orbit-view YAW:PNG ...] [--framing FILE] [--carve-wig auto|always|never] [--out FILE] [--wig-out FILE] [--hair-mask-out PNG] [--json]
phm carve-cloth --front PNG [--preset NAME] [--params FILE] [--orbit-view YAW:PNG ...] [--check-view YAW:PNG ...] [--framing FILE] [--quality low|medium|high] [--auto-hanging] [--out outfit.json] [--config-out config.json] [--json]
phm export --profile vdtm --out proxy.glb [--meta parametric_parts.json] [--preset NAME] [--params FILE] [--wig FILE] [--outfit FILE] [--pose NAME] [--quality low|medium|high] [--mitten-hands] [--no-cull-skin] [--no-close-openings] [--json]
phm export-hand --side L|R --out hand.glb accepts the same subject and pose options as inspect.
phm parameters prints the parameter schema and each parameter's update path as JSON.
inspect accepts --pose NAME, --step 0..5 (MPFB Edit Line cutoff), --left-curl 0..1 and --right-curl 0..1.
With no input, validate checks all curated MPFB default bodies in src/core/default-bodies.json. Hand measurements are in millimetres, body distances in metres.`;

function quality(value: unknown): HumanOptions['quality'] {
  if (value === undefined || value === 'low' || value === 'medium' || value === 'high') return value;
  throw new Error('quality must be low, medium or high');
}

function surfaceMode(value: unknown): HumanOptions['surfaceMode'] {
  if (value === undefined || value === 'blockout' || value === 'styled' || value === 'mannequin' || value === 'stick') return value;
  throw new Error('surface must be blockout, styled, mannequin or stick');
}

function readSourceBuild(): VdtmSourceBuild {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  try {
    const commit = execFileSync('git', ['rev-parse', '--short=12', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || null;
    const status = execFileSync('git', ['status', '--porcelain'], {
      cwd: repoRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return { commit, dirty: status.length > 0 };
  } catch {
    return { commit: null, dirty: null };
  }
}

async function readInput(path: string): Promise<{ options: HumanOptions; pose?: PoseSpec }> {
  const data: unknown = JSON.parse(await readFile(path, 'utf8'));
  const doc = data && typeof data === 'object' && 'params' in data ? data as Record<string, unknown> : undefined;
  if (doc?.schema !== undefined && doc.schema !== 'parahuman/1' && doc.schema !== 'puppet-rusty-human/1') throw new Error('Unknown human document schema: ' + doc.schema);
  if (doc?.rigProfile !== undefined && doc.rigProfile !== BLOCKOUT_RIG_PROFILE && doc.rigProfile !== MPFB_RIG_PROFILE) {
    throw new Error('Incompatible rig profile: ' + doc.rigProfile);
  }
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
  let outfit: HumanOptions['outfit'];
  if (doc?.outfit)
    try {
      outfit = readCapturedOutfit(
        typeof doc.outfit === 'string' ? JSON.parse(await readFile(resolve(dirname(path), doc.outfit), 'utf8')) : doc.outfit,
      );
    } catch (err) {
      console.warn('Ignoring captured outfit:', (err as Error).message);
    }
  return {
    options: { params: studyParameters(patch as Partial<HumanParams>,doc?.stance), quality: quality(doc?.quality), surfaceMode: surfaceMode(doc?.surfaceMode), seed: doc?.seed as number | undefined, wig, outfit },
    pose: doc?.pose as PoseSpec | undefined,
  };
}

async function main() {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    preset: { type: 'string' }, params: { type: 'string' }, recipe: { type: 'string' }, pose: { type: 'string' },
    wig: { type: 'string' }, outfit: { type: 'string' },
    step: { type: 'string' },
    'left-curl': { type: 'string' }, 'right-curl': { type: 'string' },
    side: { type: 'string' }, out: { type: 'string' }, meta: { type: 'string' }, profile: { type: 'string' },
    front: { type: 'string' }, framing: { type: 'string' }, report: { type: 'string' },
    'part-id-out': { type: 'string' }, 'ortho-scale': { type: 'string' }, target: { type: 'string' },
    pitch: { type: 'string' }, yaw: { type: 'string' }, size: { type: 'string' }, phase: { type: 'string' },
    'orbit-view': { type: 'string', multiple: true }, 'check-view': { type: 'string', multiple: true },
    'carve-wig': { type: 'string' }, 'wig-out': { type: 'string' }, 'hair-mask-out': { type: 'string' },
    'auto-hanging': { type: 'boolean' }, 'config-out': { type: 'string' },
    'no-extents': { type: 'boolean' }, 'no-elbow-flex': { type: 'boolean' },
    'no-cull-skin': { type: 'boolean' }, 'no-close-openings': { type: 'boolean' }, 'mitten-hands': { type: 'boolean' },
    category: { type: 'string' }, tag: { type: 'string' }, from: { type: 'string' },
    name: { type: 'string' }, tagline: { type: 'string' }, notes: { type: 'string' }, tags: { type: 'string' },
    set: { type: 'string', multiple: true },
    quality: { type: 'string' }, surface: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) { console.log(usage); return; }
  const [command, subcommand, targetArg] = positionals;
  if (command === 'preset' || command === 'presets') {
    const action = subcommand ?? 'list';
    if (action === 'list') {
      const catalog = await readPresetCatalog();
      const filtered = catalog.filter((item) => {
        if (values.category && item.category !== values.category) return false;
        if (values.tag && !item.tags.includes(values.tag.toLowerCase())) return false;
        return true;
      });
      if (values.json) {
        console.log(JSON.stringify(filtered.map((item) => {
          const full = presetParams(item.id, catalog);
          return {
            id: item.id,
            name: item.name,
            category: item.category,
            heightM: Number(full['frame.height'].toFixed(2)),
            gender: Number(full['body.gender'].toFixed(2)),
            archetype: full['body.archetype'],
            tagline: item.tagline,
            notes: item.notes,
            tags: item.tags,
          };
        }), null, 2));
      } else {
        for (const item of filtered) {
          console.log(`${item.id.padEnd(18)} [${item.category.padEnd(7)}] ${item.name.padEnd(20)} ${item.notes}`);
        }
        console.log(`\n${filtered.length} default ${filtered.length === 1 ? 'body' : 'bodies'} (src/core/default-bodies.json)`);
      }
      return;
    }
    if (action === 'show') {
      const id = targetArg ?? values.preset;
      if (!id) throw new Error('preset show requires <id>');
      const catalog = await readPresetCatalog();
      const found = catalog.find((item) => item.id === id);
      if (!found) throw new Error('Unknown preset: ' + id);
      if (values.json) {
        console.log(JSON.stringify({ ...found, fullParams: presetParams(found.id, catalog) }, null, 2));
      } else {
        console.log(`${found.id} — ${found.name} [${found.category}]`);
        console.log(`  ${found.tagline}`);
        console.log(`  ${found.notes}`);
        if (found.tags.length) console.log(`  tags: ${found.tags.join(', ')}`);
        console.log(`  params: ${JSON.stringify(found.params, null, 2)}`);
      }
      return;
    }
    if (action === 'save') {
      const rawId = targetArg ?? values.preset;
      if (!rawId) throw new Error('preset save requires <id>');
      const id = normalizePresetId(rawId);
      const catalog = await readPresetCatalog();
      const existing = catalog.find((item) => item.id === id);
      const fromPreset = values.from
        ? catalog.find((item) => item.id === values.from)
        : undefined;
      if (values.from && !fromPreset) throw new Error('Unknown --from preset: ' + values.from);

      let merged: Partial<HumanParams> = {
        ...(existing?.params ?? {}),
        ...(fromPreset?.params ?? {}),
      };
      if (values.params) {
        const loaded = await readInput(values.params);
        merged = { ...merged, ...loaded.options.params };
      }
      if (values.set) {
        for (const assignment of values.set) {
          const eq = assignment.indexOf('=');
          if (eq <= 0) throw new Error(`Invalid --set "${assignment}" (expected key=value)`);
          const key = assignment.slice(0, eq).trim() as ParamId;
          const rawVal = assignment.slice(eq + 1).trim();
          const def = PARAM_BY_ID.get(key);
          if (!def) throw new Error(`Unknown parameter in --set: ${key}`);
          if (def.kind === 'range') {
            const num = Number(rawVal);
            if (!Number.isFinite(num)) throw new Error(`Expected number for ${key}, got "${rawVal}"`);
            (merged as Record<string, unknown>)[key] = num;
          } else {
            (merged as Record<string, unknown>)[key] = rawVal;
          }
        }
      }
      if (!Object.keys(merged).length) {
        throw new Error('preset save requires --params <file>, --from <preset>, --set key=val, or an existing preset id');
      }
      const tags = values.tags !== undefined
        ? values.tags.split(',').map((t) => t.trim()).filter(Boolean)
        : existing?.tags;
      const saved = await savePresetToDisk({
        id,
        name: values.name ?? existing?.name,
        category: (values.category as PresetCategory | undefined) ?? existing?.category,
        tagline: values.tagline ?? existing?.tagline,
        notes: values.notes ?? existing?.notes,
        tags,
        params: merged,
      });
      if (values.json) {
        console.log(JSON.stringify({ created: saved.created, preset: saved.preset, total: saved.presets.length }, null, 2));
      } else {
        console.log(`${saved.created ? 'Added' : 'Updated'} default body "${saved.preset.id}" (${saved.preset.name} · ${saved.preset.notes})`);
      }
      return;
    }
    if (action === 'delete' || action === 'rm' || action === 'remove') {
      const id = targetArg ?? values.preset;
      if (!id) throw new Error('preset delete requires <id>');
      const res = await deletePresetFromDisk(id);
      if (values.json) {
        console.log(JSON.stringify({ deleted: id, remaining: res.presets.length }, null, 2));
      } else {
        console.log(`Deleted default body "${id}" (${res.presets.length} remaining)`);
      }
      return;
    }
    throw new Error(`Unknown preset subcommand "${action}". Use: list, show, save, delete`);
  }
  if (command === 'parameters' && positionals.length === 1) {
    console.log(JSON.stringify(PARAMS.map(p => ({ ...p, update: MATERIAL_ONLY_PARAMS.has(p.id) ? 'material' : 'surface' })), null, 2));
    return;
  }
  if (command === 'boundaries' && positionals.length === 1) {
    if (!values.front) throw new Error('boundaries requires --front <painting.png>');
    await runBoundariesCli({
      preset: values.preset,
      paramsPath: values.params,
      frontPath: values.front,
      framingPath: values.framing,
      orthoScale: values['ortho-scale'] !== undefined ? Number(values['ortho-scale']) : undefined,
      target: values.target,
      pitch: values.pitch !== undefined ? Number(values.pitch) : undefined,
      yaw: values.yaw !== undefined ? Number(values.yaw) : undefined,
      size: values.size !== undefined ? Number(values.size) : undefined,
      quality: quality(values.quality),
      partIdOut: values['part-id-out'],
      json: values.json,
    });
    return;
  }
  if (command === 'fit' && positionals.length === 1) {
    if (!values.front) throw new Error('fit requires --front <painting.png>');
    const ph = values.phase;
    if (ph !== undefined && ph !== 'front' && ph !== 'orbit' && ph !== 'both') {
      throw new Error('--phase must be front, orbit, or both');
    }
    await runFitCli({
      preset: values.preset,
      paramsPath: values.params,
      frontPath: values.front,
      orbitViews: values['orbit-view'],
      checkViews: values['check-view'],
      framingPath: values.framing,
      orthoScale: values['ortho-scale'] !== undefined ? Number(values['ortho-scale']) : undefined,
      target: values.target,
      pitch: values.pitch !== undefined ? Number(values.pitch) : undefined,
      phase: ph,
      quality: quality(values.quality),
      fitGarmentExtents: !values['no-extents'],
      fitElbowFlex: !values['no-elbow-flex'],
      outPath: values.out,
      reportPath: values.report,
      partIdOut: values['part-id-out'],
      json: values.json,
    });
    return;
  }
  if (command === 'match-hair' && positionals.length === 1) {
    if (!values.front) throw new Error('match-hair requires --front <painting.png>');
    const cw = values['carve-wig'];
    if (cw !== undefined && cw !== 'auto' && cw !== 'always' && cw !== 'never') {
      throw new Error('--carve-wig must be auto, always, or never');
    }
    await runMatchHairCli({
      preset: values.preset,
      paramsPath: values.params,
      frontPath: values.front,
      orbitViews: values['orbit-view'],
      framingPath: values.framing,
      orthoScale: values['ortho-scale'] !== undefined ? Number(values['ortho-scale']) : undefined,
      target: values.target,
      pitch: values.pitch !== undefined ? Number(values.pitch) : undefined,
      carveWig: cw,
      outPath: values.out,
      wigOutPath: values['wig-out'],
      hairMaskOutPath: values['hair-mask-out'],
      json: values.json,
    });
    return;
  }
  if (command === 'carve-cloth' && positionals.length === 1) {
    if (!values.front) throw new Error('carve-cloth requires --front <painting.png>');
    await runCarveClothCli({
      preset: values.preset,
      paramsPath: values.params,
      frontPath: values.front,
      orbitViews: values['orbit-view'],
      checkViews: values['check-view'],
      framingPath: values.framing,
      orthoScale: values['ortho-scale'] !== undefined ? Number(values['ortho-scale']) : undefined,
      target: values.target,
      pitch: values.pitch !== undefined ? Number(values.pitch) : undefined,
      quality: quality(values.quality),
      autoHanging: Boolean(values['auto-hanging']),
      outPath: values.out,
      configOutPath: values['config-out'],
      json: values.json,
    });
    return;
  }
  if (
    positionals.length !== 1 ||
    (command !== 'inspect' && command !== 'validate' && command !== 'export-hand' && command !== 'export')
  ) {
    throw new Error(usage);
  }
  const outputSide = values.side;
  if (command === 'export-hand' && ((outputSide !== 'L' && outputSide !== 'R') || !values.out)) throw new Error('export-hand needs --side L or R and an --out file for the requested hand.');
  if (command === 'export' && !values.out) throw new Error('export requires --out <file.glb> (and optional --profile vdtm --meta <parts.json>).');
  if (values.preset && !PRESET_BY_ID.has(values.preset)) throw new Error('Unknown preset: ' + values.preset);
  if (values.pose && (!POSE_BY_ID.has(values.pose as PoseName) || command === 'validate')) throw new Error('--pose expects a named studio pose with inspect, export or export-hand');
  const curls = { L: values['left-curl'], R: values['right-curl'] };
  for (const value of Object.values(curls)) {
    if (value !== undefined && (command === 'validate' || !value.trim() || !Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 1))
      throw new Error('Use inspect, export or export-hand with a hand curl from 0 (open) to 1 (fist).');
  }
  const input = values.params ? await readInput(values.params) : { options: {} as HumanOptions, pose: undefined };
  const cliWig = values.wig ? readWigSurface(JSON.parse(await readFile(values.wig, 'utf8'))) : undefined;
  const cliOutfit = values.outfit ? readCapturedOutfit(JSON.parse(await readFile(values.outfit, 'utf8'))) : undefined;
  const options: HumanOptions = {
    ...input.options,
    wig: cliWig ?? input.options.wig,
    outfit: cliOutfit ?? input.options.outfit,
    recipe: values.recipe ? readMeasuredRecipe(JSON.parse(await readFile(values.recipe, 'utf8'))) : undefined,
    editLineStep: values.step !== undefined ? Number(values.step) : undefined,
    quality: quality(values.quality ?? input.options.quality),
    surfaceMode: surfaceMode(values.surface ?? input.options.surfaceMode) ?? (command === 'export' ? 'styled' : 'blockout'),
  };
  function subject(preset: string): HumanOptions {
    const params = presetParams(preset);
    if (!values.preset && options.recipe) params['frame.height'] = options.recipe.heightMm / 1000;
    return { ...options, params: { ...params, ...input.options.params } };
  }
  if (command === 'inspect' || command === 'export-hand' || command === 'export') {
    const defaultPreset = command === 'export' ? 'mpfb-wayfarer' : 'mpfb-neutral';
    const human = createHuman({ ...subject(values.preset ?? defaultPreset), textures: false });
    try {
      human.setPose(values.pose as PoseName ?? input.pose ?? (command === 'export' ? 'portrait' : 'a-pose'));
      for (const side of SIDES) if (curls[side] !== undefined) human.setHandCurl(side, Number(curls[side]));
      if (command === 'export') {
        const profile = values.profile ?? 'vdtm';
        const sourceBuild = readSourceBuild();
        if (profile === 'vdtm') {
          const res = await exportVdtmProfile(human, {
            cullCoveredSkin: !values['no-cull-skin'],
            closeGarmentOpenings: !values['no-close-openings'],
            mittenHands: Boolean(values['mitten-hands']),
            sourceBuild,
          });
          await writeFile(values.out!, new Uint8Array(res.glb));
          if (values.meta) {
            await writeFile(values.meta, JSON.stringify(res.metadata, null, 2) + '\n', 'utf8');
          }
          if (values.json) {
            console.log(JSON.stringify({
              out: values.out,
              meta: values.meta ?? null,
              glbBytes: res.glb.byteLength,
              source_build: sourceBuild,
              stats: res.metadata.stats,
              clothConfig: res.metadata.cloth_config,
              partRanges: res.metadata.part_ranges,
            }, null, 2));
          } else {
            const st = res.metadata.stats;
            const buildTag = sourceBuild.commit ? `, build ${sourceBuild.commit}${sourceBuild.dirty ? '-dirty' : ''}` : '';
            console.log(
              `Wrote VDTM outer-shell GLB ${values.out} (${res.glb.byteLength} bytes, ${st.totalVerts} verts, ${st.totalTris} tris, ` +
              `culled ${st.skinTrisCulled}/${st.skinTrisBefore} skin tris (${st.skinCullPct}%), ` +
              `closed ${st.garmentOpenLoopsClosed} garment loops (+${st.garmentCapTris} cap tris), ` +
              `${st.sourceBoneCount}->${st.runtimeBoneCount} runtime bones, ${st.clothPieceCount} cloth pieces${buildTag})`,
            );
            if (values.meta) console.log(`Wrote VDTM metadata ${values.meta}`);
          }
          return;
        }
        if (typeof FileReader === 'undefined') Object.defineProperty(globalThis, 'FileReader', { value: class {
          result?: ArrayBuffer; onloadend?: () => void;
          async readAsArrayBuffer(blob: Blob) { this.result = await blob.arrayBuffer(); this.onloadend?.(); }
        } });
        const data = await human.exportGLB();
        await writeFile(values.out!, new Uint8Array(data));
        if (values.json) {
          console.log(JSON.stringify({ out: values.out, glbBytes: data.byteLength, source_build: sourceBuild }, null, 2));
        } else {
          console.log(`Wrote ${values.out} (${data.byteLength} bytes)`);
        }
        return;
      }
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
      const extras = human.skeleton.mpfbRig
        ? { parameters: human.params, pose: human.getPose() }
        : {
            bodyBuild: inspectBodyBuild(human), parameters: human.params, pose: human.getPose(),
            hands: SIDES.map(side => inspectHand(human, side)), ankles: SIDES.map(side => inspectAnkle(human, side)),
            fistSilhouettes: SIDES.filter(side => human.getHandCurl(side) === 1).map(side => inspectFistSilhouette(human, side)),
          };
      console.log(JSON.stringify({ ...report, ...extras }, null, 2));
      if (report.issues.length) process.exitCode = 1;
    } finally { human.dispose(); }
    return;
  }
  const validatePresets = values.preset || values.params || values.recipe
    ? [values.preset ?? 'mpfb-neutral']
    : PRESETS.map((p) => p.id);
  const reports = validatePresets.map(preset => {
    const config = subject(preset);
    const basis = options.recipe ? 'hm08' : (config.params?.['frame.basis'] ?? 'mpfb');
    if (basis === 'mpfb') {
      const mpfbConfig: HumanOptions = {
        ...config,
        quality: config.quality ?? (values.preset || values.params ? 'medium' : 'low'),
        surfaceMode: values.surface ? config.surfaceMode : 'styled',
      };
      const report = validateMpfbHuman(mpfbConfig);
      if (input.pose === undefined) return { preset, mode: 'mpfb' as const, ...report };
      const human = createHuman(mpfbConfig);
      try {
        human.setPose(input.pose);
        const { bounds, seams, issues } = inspectHuman(human);
        report.issues.push(...issues.map(issue => ({ ...issue, part: 'saved-pose/' + issue.part })));
        return { preset, mode: 'mpfb' as const, ...report, savedPose: { bounds, seams } };
      } finally { human.dispose(); }
    }
    const report = validateBlockout(config);
    if (input.pose === undefined) return { preset, mode: 'blockout' as const, ...report };
    const human = createHuman(config);
    try {
      human.setPose(input.pose);
      const { bounds, seams, issues } = inspectHuman(human);
      report.issues.push(...issues.map(issue => ({ ...issue, part: 'saved-pose/' + issue.part })));
      return { preset, mode: 'blockout' as const, ...report, savedPose: { bounds, seams } };
    } finally { human.dispose(); }
  });
  if (values.json) console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) {
    if (report.mode === 'mpfb') {
      console.log(`${report.preset} (${report.heightMetres.toFixed(2)} m · ${report.archetype}) · ${report.rigProfile} · ${report.bones} bones`);
      for (const p of report.poses) {
        console.log(`  ${p.pose.padEnd(8)} sole ${(p.soleMinY * 1000).toFixed(2)} mm · ${p.parts} parts · ${p.triangles.toLocaleString()} tris`);
      }
      console.log(`  ${report.issues.length} structural issues`);
      for (const issue of report.issues) console.log(`  ${issue.check} / ${issue.part}: ${issue.message}`);
      continue;
    }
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
