import { readFile, writeFile } from 'node:fs/promises';
import { Vector3 } from 'three';
import {
  DEFAULT_PARAMS,
  PORTRAIT_STANCE,
  PRESET_BY_ID,
  presetParams,
  type HumanParams,
  type HumanQuality,
  type PortraitStance,
} from '../../src/core';
import { bounds, image, padToSquare, readPixels, sampleMask, writePixels, type Pixels } from './images';
import { buildSubject, snapshot, type BodyRecipe, type Framing } from './surface';
import { fitBody, type FitBodyOptions, type InputView } from './fit';
import {
  analyzeGarmentBoundaries,
  renderPartIdImage,
  type GarmentBoundaryReport,
} from './garment-boundaries';
import { matchHairStyle } from './hair-match';
import { hairMaskPreview } from './wig';
import { carveClothResidual, suggestHangingRecipe } from './cloth-carve';

export interface LoadedRecipeDoc {
  recipe: BodyRecipe;
  preset: string;
  quality: HumanQuality;
  isPuppetStudioDoc: boolean;
  rawDoc?: Record<string, unknown>;
}

/** Load either a Puppet Studio `orbit/rusty_human.json`, a `parahuman/1` config, or a named preset. */
export async function loadRecipeInput(
  presetName?: string,
  paramsPath?: string,
  qualityOverride?: HumanQuality,
): Promise<LoadedRecipeDoc> {
  let rawDoc: Record<string, unknown> | undefined;
  let isPuppetStudioDoc = false;
  if (paramsPath) {
    rawDoc = JSON.parse(await readFile(paramsPath, 'utf8')) as Record<string, unknown>;
    isPuppetStudioDoc = rawDoc.schema === 'puppet-rusty-human/1' || 'mannequin_surface' in rawDoc || 'proxy_surface' in rawDoc;
  }
  const preset =
    presetName ??
    (typeof rawDoc?.preset === 'string' && PRESET_BY_ID.has(rawDoc.preset) ? rawDoc.preset : 'mpfb-wayfarer');
  const baseParams = presetParams(preset);
  const patchParams = (rawDoc && typeof rawDoc.params === 'object' && rawDoc.params !== null
    ? rawDoc.params
    : rawDoc && !('params' in rawDoc)
      ? rawDoc
      : {}) as Partial<HumanParams>;

  const mergedParams: Partial<HumanParams> = { ...baseParams, ...patchParams };

  // Extract portrait stance from either `doc.stance` or `doc.pose.portrait`.
  const poseObj = rawDoc?.pose && typeof rawDoc.pose === 'object' ? (rawDoc.pose as Record<string, unknown>) : undefined;
  const posePortrait =
    poseObj?.portrait && typeof poseObj.portrait === 'object'
      ? (poseObj.portrait as Partial<PortraitStance>)
      : undefined;
  const docStance =
    rawDoc?.stance && typeof rawDoc.stance === 'object'
      ? (rawDoc.stance as Partial<BodyRecipe['stance']>)
      : undefined;

  const stance: BodyRecipe['stance'] = {
    ...PORTRAIT_STANCE,
    ...(docStance ?? {}),
    ...(posePortrait ?? {}),
    profile: 'portrait',
  };

  const docQuality = rawDoc?.quality === 'low' || rawDoc?.quality === 'medium' || rawDoc?.quality === 'high'
    ? (rawDoc.quality as HumanQuality)
    : 'low';

  return {
    recipe: { params: mergedParams, stance },
    preset,
    quality: qualityOverride ?? docQuality,
    isPuppetStudioDoc,
    rawDoc,
  };
}

/** Estimate orthographic Framing from the front portrait's foreground bounding box when no explicit camera is supplied. */
export function estimateFramingFromFront(frontSq: Pixels, heightM: number, pitch = 0, size = 256): Framing {
  const mask = sampleMask(frontSq, size);
  const box = bounds(mask, size);
  const figFracH = Math.max(0.25, (box.bottom - box.top) / size);
  const orthoScale = heightM / figFracH;
  const cyNorm = (0.5 * (box.top + box.bottom)) / size;
  const targetY = heightM * 0.5 + (cyNorm - 0.5) * orthoScale;
  return {
    target: [0, Number(targetY.toFixed(4)), 0],
    orthoScale: Number(orthoScale.toFixed(4)),
    pitch,
    size,
    frames: 1,
  };
}

export async function resolveFraming(
  frontSq: Pixels,
  heightM: number,
  opts: { framingPath?: string; orthoScale?: number; target?: string; pitch?: number; size?: number; recipe?: BodyRecipe },
): Promise<Framing> {
  if (opts.framingPath) {
    const raw = JSON.parse(await readFile(opts.framingPath, 'utf8')) as Record<string, unknown>;
    const ortho = typeof raw.orthoScale === 'number' ? raw.orthoScale : typeof raw.ortho_scale === 'number' ? raw.ortho_scale : undefined;
    const pitch = typeof raw.pitch === 'number' ? raw.pitch : typeof raw.pitch_deg === 'number' ? raw.pitch_deg : 0;
    if (Array.isArray(raw.target) && raw.target.length === 3 && ortho !== undefined) {
      let tz = Number(raw.target[2]);
      // Puppet Studio orbit manifests center the exported GLB around X=0,Z=0 while MPFB skin sits around z ~ -0.135m.
      // When joints_m.l_shoulder is present and target.z === 0, register target.z automatically from the shoulder bone delta.
      const joints = raw.joints_m && typeof raw.joints_m === 'object' ? (raw.joints_m as Record<string, number[]>) : undefined;
      if (Math.abs(tz) < 1e-6 && joints?.l_shoulder && opts.recipe) {
        const probe = buildSubject({ ...opts.recipe, params: { ...opts.recipe.params, 'outfit.top': 'none', 'outfit.bottom': 'none', 'outfit.cloak': 'none', 'outfit.armor': 'none', 'outfit.belt': 'none', 'outfit.shoes': 'barefoot' } }, 'low', 'blockout');
        probe.root.updateMatrixWorld(true);
        const sh = new Vector3();
        probe.skeleton.bones.get('upperarm.L')?.getWorldPosition(sh);
        probe.dispose();
        tz = Number((sh.z - Number(joints.l_shoulder[2])).toFixed(5));
      }
      return {
        target: [Number(raw.target[0]), Number(raw.target[1]), tz],
        orthoScale: ortho,
        pitch,
        size: typeof raw.size === 'number' ? raw.size : opts.size ?? 256,
        frames: typeof raw.frames === 'number' ? raw.frames : 1,
      };
    }
  }
  const est = estimateFramingFromFront(frontSq, heightM, opts.pitch ?? 0, opts.size ?? 256);
  if (opts.orthoScale !== undefined && Number.isFinite(opts.orthoScale)) est.orthoScale = opts.orthoScale;
  if (opts.target) {
    const parts = opts.target.split(',').map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) est.target = [parts[0], parts[1], parts[2]];
  }
  return est;
}

export function writePartIdComparisonPng(outPath: string, report: GarmentBoundaryReport): void {
  const s = report.size;
  const left = renderPartIdImage(report.modelMask, report.modelIds, s);
  const right = renderPartIdImage(report.paintingMask, report.paintingIds, s);
  const gap = 8;
  const w = s * 2 + gap;
  const combined = image(w, s, (i) => {
    const x = i % w;
    const y = (i - x) / w;
    if (x < s) {
      const o = (y * s + x) * 4;
      return [left.data[o], left.data[o + 1], left.data[o + 2], 255];
    }
    if (x >= s + gap) {
      const o = (y * s + (x - s - gap)) * 4;
      return [right.data[o], right.data[o + 1], right.data[o + 2], 255];
    }
    return [12, 15, 20, 255];
  });
  writePixels(outPath, combined);
}

export function formatBoundaryReportText(rep: Omit<GarmentBoundaryReport, 'modelIds' | 'modelMask' | 'paintingIds' | 'paintingMask'>): string {
  const lines: string[] = [
    `Garment-boundary report (yaw=${rep.yaw}°, size=${rep.size}px, ${rep.cmPerPx.toFixed(3)} cm/px)`,
    `  silhouette IoU: ${rep.silhouetteIoU.toFixed(4)}  |  boundary score: ${rep.boundaryScore.toFixed(4)}`,
  ];
  for (const b of rep.boundaries) {
    const m = b.modelCmFromFloor !== null ? `${b.modelCmFromFloor.toFixed(1)} cm` : '—';
    const p = b.paintingCmFromFloor !== null ? `${b.paintingCmFromFloor.toFixed(1)} cm` : '—';
    const d = b.offsetCm !== null ? `${b.offsetCm >= 0 ? '+' : ''}${b.offsetCm.toFixed(1)} cm` : '—';
    lines.push(`  ${b.name.padEnd(10)}  model ${m.padStart(8)}  |  painting ${p.padStart(8)}  |  offset ${d}`);
  }
  for (const w of rep.widths) {
    const m = w.modelCm !== null ? `${w.modelCm.toFixed(1)} cm` : '—';
    const p = w.paintingCm !== null ? `${w.paintingCm.toFixed(1)} cm` : '—';
    const d = w.offsetCm !== null ? `${w.offsetCm >= 0 ? '+' : ''}${w.offsetCm.toFixed(1)} cm` : '—';
    lines.push(`  ${w.name.padEnd(14)} model ${m.padStart(8)}  |  painting ${p.padStart(8)}  |  offset ${d}`);
  }
  if (rep.atBoundHandles.length) {
    lines.push(`  AT BOUND (${rep.atBoundHandles.length}): ` + rep.atBoundHandles.map((h) => `${h.handle}=${h.value} (${h.bound})`).join(', '));
  } else {
    lines.push('  AT BOUND: none');
  }
  return lines.join('\n');
}

function parseViewSpecs(specs: string[] | undefined, role: 'fit' | 'check'): InputView[] {
  const out: InputView[] = [];
  for (const spec of specs ?? []) {
    const colon = spec.indexOf(':');
    if (colon <= 0) throw new Error(`View spec must be YAW:PATH (got "${spec}")`);
    const yaw = Number(spec.slice(0, colon));
    const imgPath = spec.slice(colon + 1);
    if (!Number.isFinite(yaw) || !imgPath) throw new Error(`Invalid view spec "${spec}"`);
    out.push({ yaw, role, image: padToSquare(readPixels(imgPath)) });
  }
  return out;
}

export interface RunBoundariesArgs {
  preset?: string;
  paramsPath?: string;
  frontPath: string;
  framingPath?: string;
  orthoScale?: number;
  target?: string;
  pitch?: number;
  yaw?: number;
  size?: number;
  quality?: HumanQuality;
  partIdOut?: string;
  json?: boolean;
}

export async function runBoundariesCli(args: RunBoundariesArgs): Promise<void> {
  const loaded = await loadRecipeInput(args.preset, args.paramsPath, args.quality);
  const frontSq = padToSquare(readPixels(args.frontPath));
  const H = loaded.recipe.params['frame.height'] ?? DEFAULT_PARAMS['frame.height'];
  const framing = await resolveFraming(frontSq, H, {
    framingPath: args.framingPath,
    orthoScale: args.orthoScale,
    target: args.target,
    pitch: args.pitch,
    size: args.size ?? 256,
    recipe: loaded.recipe,
  });
  const h = buildSubject(loaded.recipe, loaded.quality, 'styled');
  const surf = snapshot(h, false);
  h.dispose();
  const rep = analyzeGarmentBoundaries(surf, framing, frontSq, loaded.recipe, args.size ?? 256, args.yaw ?? 0);
  if (args.partIdOut) writePartIdComparisonPng(args.partIdOut, rep);
  const { modelIds: _mi, modelMask: _mm, paintingIds: _pi, paintingMask: _pm, ...summary } = rep;
  if (args.json) {
    console.log(JSON.stringify({ preset: loaded.preset, framing, ...summary }, null, 2));
  } else {
    console.log(formatBoundaryReportText(summary));
  }
}

export interface RunFitArgs {
  preset?: string;
  paramsPath?: string;
  frontPath: string;
  orbitViews?: string[];
  checkViews?: string[];
  framingPath?: string;
  orthoScale?: number;
  target?: string;
  pitch?: number;
  phase?: 'front' | 'orbit' | 'both';
  quality?: HumanQuality;
  fitGarmentExtents?: boolean;
  fitElbowFlex?: boolean;
  outPath?: string;
  reportPath?: string;
  partIdOut?: string;
  json?: boolean;
}

export async function runFitCli(args: RunFitArgs): Promise<void> {
  const loaded = await loadRecipeInput(args.preset, args.paramsPath, args.quality);
  const frontSq = padToSquare(readPixels(args.frontPath));
  const H = loaded.recipe.params['frame.height'] ?? DEFAULT_PARAMS['frame.height'];
  const framing = await resolveFraming(frontSq, H, {
    framingPath: args.framingPath,
    orthoScale: args.orthoScale,
    target: args.target,
    pitch: args.pitch,
    size: 256,
    recipe: loaded.recipe,
  });

  const orbitFitViews = parseViewSpecs(args.orbitViews, 'fit');
  const checkViews = parseViewSpecs(args.checkViews, 'check');
  const phase = args.phase ?? (orbitFitViews.length >= 2 ? 'both' : 'front');

  const fitOpts: FitBodyOptions = {
    fitGarmentExtents: args.fitGarmentExtents ?? true,
    useBoundaryScore: true,
    fitElbowFlex: args.fitElbowFlex ?? true,
    quality: loaded.quality,
    boundaryPainting: frontSq,
  };

  let recipe = loaded.recipe;
  let frontResult: ReturnType<typeof fitBody> | undefined;
  let orbitResult: ReturnType<typeof fitBody> | undefined;

  if (phase === 'front' || phase === 'both') {
    const frontInputs: InputView[] = [{ yaw: 0, role: 'fit', image: frontSq }];
    frontResult = fitBody(recipe, framing, frontInputs, 'front', frontSq, fitOpts);
    recipe = frontResult.recipe;
  }

  if (phase === 'orbit' || phase === 'both') {
    const orbitInputs: InputView[] = [
      { yaw: 0, role: 'fit', image: frontSq },
      ...orbitFitViews.filter((v) => Math.abs(v.yaw) > 1),
      ...checkViews,
    ];
    orbitResult = fitBody(recipe, framing, orbitInputs, 'orbit', frontSq, {
      ...fitOpts,
      fitGarmentExtents: false,
      fitElbowFlex: false,
    });
    recipe = orbitResult.recipe;
  }

  // Final garment-boundary verification + optional part-ID visualization
  const finalHuman = buildSubject(recipe, loaded.quality, 'styled');
  const finalSurf = snapshot(finalHuman, false);
  finalHuman.dispose();
  const finalBoundary = analyzeGarmentBoundaries(finalSurf, framing, frontSq, recipe, 256, 0);
  if (args.partIdOut) writePartIdComparisonPng(args.partIdOut, finalBoundary);
  const { modelIds: _mi, modelMask: _mm, paintingIds: _pi, paintingMask: _pm, ...boundarySummary } = finalBoundary;

  const outDoc = loaded.isPuppetStudioDoc
    ? {
        ...(loaded.rawDoc ?? {}),
        schema: 'puppet-rusty-human/1',
        enabled: true,
        preset: loaded.preset,
        quality: loaded.quality,
        params: recipe.params,
        pose: {
          name: 'Portrait',
          portrait: { ...PORTRAIT_STANCE, ...recipe.stance },
        },
        updated_at: new Date().toISOString(),
      }
    : {
        schema: 'parahuman/1',
        preset: loaded.preset,
        quality: loaded.quality,
        params: recipe.params,
        stance: recipe.stance,
        pose: {
          name: 'Portrait',
          portrait: { ...PORTRAIT_STANCE, ...recipe.stance },
        },
      };

  if (args.outPath) {
    await writeFile(args.outPath, JSON.stringify(outDoc, null, 2) + '\n', 'utf8');
  }

  const report = {
    schema: 'parahuman-fit/1',
    preset: loaded.preset,
    phase,
    framing,
    front: frontResult
      ? {
          status: frontResult.status,
          candidates: frontResult.candidates,
          trainGain: frontResult.trainGain,
          boundaryGain: frontResult.boundaryGain ?? null,
          moves: frontResult.moves,
          before: frontResult.before,
          after: frontResult.after,
        }
      : null,
    orbit: orbitResult
      ? {
          status: orbitResult.status,
          candidates: orbitResult.candidates,
          trainGain: orbitResult.trainGain,
          heldOutGain: orbitResult.heldOutGain,
          moves: orbitResult.moves,
          before: orbitResult.before,
          after: orbitResult.after,
          anchorDecisions: orbitResult.anchorDecisions ?? [],
        }
      : null,
    boundaries: boundarySummary,
    atBoundHandles: boundarySummary.atBoundHandles,
    recipe: outDoc,
  };

  if (args.reportPath) {
    await writeFile(args.reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    if (frontResult) {
      console.log(
        `Front fit: ${frontResult.status} (${frontResult.candidates} evals, IoU gain ${frontResult.trainGain >= 0 ? '+' : ''}${frontResult.trainGain.toFixed(4)}, ${frontResult.moves.length} moves)`,
      );
    }
    if (orbitResult) {
      console.log(
        `Orbit fit: ${orbitResult.status} (${orbitResult.candidates} evals, train ${orbitResult.trainGain >= 0 ? '+' : ''}${orbitResult.trainGain.toFixed(4)}, held-out ${orbitResult.heldOutGain !== null ? `${orbitResult.heldOutGain >= 0 ? '+' : ''}${orbitResult.heldOutGain.toFixed(4)}` : 'n/a'})`,
      );
    }
    console.log(formatBoundaryReportText(boundarySummary));
    if (args.outPath) console.log(`Wrote fitted config: ${args.outPath}`);
  }
}

export interface RunMatchHairArgs {
  preset?: string;
  paramsPath?: string;
  frontPath: string;
  orbitViews?: string[];
  framingPath?: string;
  orthoScale?: number;
  target?: string;
  pitch?: number;
  carveWig?: 'auto' | 'always' | 'never';
  outPath?: string;
  wigOutPath?: string;
  hairMaskOutPath?: string;
  json?: boolean;
}

function estimateCrownLoftM(frontSq: Pixels, heightM: number, size = 256): number {
  const mask = sampleMask(frontSq, size);
  const box = bounds(mask, size);
  const h = Math.max(1, box.bottom - box.top + 1);
  const rowWidth = (fracY: number) => {
    const y = Math.min(size - 1, Math.max(0, Math.round(box.top + fracY * h)));
    let l = size, r = -1;
    for (let x = box.left; x <= box.right; x++) if (mask[y * size + x]) { if (x < l) l = x; if (x > r) r = x; }
    return r >= l ? r - l + 1 : 0;
  };
  const topW = Math.max(rowWidth(0.015), rowWidth(0.025));
  const skullW = Math.max(rowWidth(0.065), rowWidth(0.085), rowWidth(0.105));
  if (skullW > 0 && topW > 0 && topW < skullW * 0.72) {
    // Narrow protrusion above skull (bun / topknot / mohawk): scan down until width reaches 78% of skull width.
    let loftRows = 0;
    for (let dy = 0; dy < Math.round(0.07 * h); dy++) {
      if (rowWidth(dy / h) >= skullW * 0.78) break;
      loftRows++;
    }
    return Math.min(0.09, Math.max(0.025, (loftRows / h) * heightM));
  }
  return 0.018;
}

export async function runMatchHairCli(args: RunMatchHairArgs): Promise<void> {
  const loaded = await loadRecipeInput(args.preset, args.paramsPath, 'low');
  const frontSq = padToSquare(readPixels(args.frontPath));
  const H = loaded.recipe.params['frame.height'] ?? DEFAULT_PARAMS['frame.height'];
  const effectiveH = args.framingPath ? H : H + estimateCrownLoftM(frontSq, H, 256);
  const framing = await resolveFraming(frontSq, effectiveH, {
    framingPath: args.framingPath,
    orthoScale: args.orthoScale,
    target: args.target,
    pitch: args.pitch,
    size: 384,
    recipe: loaded.recipe,
  });

  const orbitViews = parseViewSpecs(args.orbitViews, 'fit').filter((v) => Math.abs(v.yaw) > 1);
  const views: InputView[] = [{ yaw: 0, role: 'fit', image: frontSq }, ...orbitViews];
  const res = matchHairStyle(loaded.recipe, framing, views, {
    carveWig: args.carveWig ?? 'auto',
  });

  if (args.hairMaskOutPath && res.observations.length > 0) {
    const frontObs = res.observations.reduce((best, v) =>
      Math.cos((v.yaw * Math.PI) / 180) > Math.cos((best.yaw * Math.PI) / 180) ? v : best,
    );
    writePixels(args.hairMaskOutPath, hairMaskPreview(frontObs));
  }

  if (args.wigOutPath && res.wig) {
    await writeFile(args.wigOutPath, JSON.stringify(res.wig, null, 2) + '\n', 'utf8');
  }

  const outDoc = loaded.isPuppetStudioDoc
    ? {
        ...(loaded.rawDoc ?? {}),
        schema: 'puppet-rusty-human/1',
        enabled: true,
        preset: loaded.preset,
        params: res.recipe.params,
        ...(args.wigOutPath && res.wig ? { wig: args.wigOutPath } : {}),
        updated_at: new Date().toISOString(),
      }
    : {
        schema: 'parahuman/1',
        preset: loaded.preset,
        params: res.recipe.params,
        stance: res.recipe.stance,
        ...(args.wigOutPath && res.wig ? { wig: args.wigOutPath } : {}),
      };

  if (args.outPath) {
    await writeFile(args.outPath, JSON.stringify(outDoc, null, 2) + '\n', 'utf8');
  }

  const summary = {
    schema: 'parahuman-hair-match/1',
    bestStyle: res.bestStyle,
    suggestedHairColor: res.suggestedHairColor,
    proceduralHairIou: res.proceduralHairIou,
    wigHairIou: res.wigHairIou ?? null,
    recommended: res.recommended,
    wigVerts: res.wig ? res.wig.positions.length / 3 : 0,
    topRanking: res.ranking.slice(0, 6),
    notes: res.notes,
    framing,
    recipe: outDoc,
  };

  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `Hair match: best procedural '${res.bestStyle}' (hair IoU ${res.proceduralHairIou.toFixed(3)}, color ${res.suggestedHairColor})` +
        (res.wigHairIou !== undefined ? ` | carved wig IoU ${res.wigHairIou.toFixed(3)}` : '') +
        ` -> recommended: ${res.recommended}`,
    );
    for (const r of res.ranking.slice(0, 5)) {
      console.log(
        `  ${r.style.padEnd(12)} score ${r.score.toFixed(3)} | hairIoU ${r.hairIou.toFixed(3)} | crownErr ${r.crownErrorCm.toFixed(1)} cm | dropErr ${r.dropErrorCm.toFixed(1)} cm | len ${r.hairLength} vol ${r.hairVolume} bangs ${r.hairBangs}`,
      );
    }
    for (const note of res.notes) console.log(`  note: ${note}`);
    if (args.wigOutPath && res.wig) console.log(`Wrote carved wig: ${args.wigOutPath}`);
    if (args.outPath) console.log(`Wrote updated config: ${args.outPath}`);
  }
}

export interface RunCarveClothArgs {
  preset?: string;
  paramsPath?: string;
  frontPath: string;
  orbitViews?: string[];
  checkViews?: string[];
  framingPath?: string;
  orthoScale?: number;
  target?: string;
  pitch?: number;
  quality?: HumanQuality;
  autoHanging?: boolean;
  outPath?: string;
  configOutPath?: string;
  json?: boolean;
}

export async function runCarveClothCli(args: RunCarveClothArgs): Promise<void> {
  const loaded = await loadRecipeInput(args.preset, args.paramsPath, args.quality ?? 'medium');
  const frontSq = padToSquare(readPixels(args.frontPath));
  const H = loaded.recipe.params['frame.height'] ?? DEFAULT_PARAMS['frame.height'];
  const framing = await resolveFraming(frontSq, H, {
    framingPath: args.framingPath,
    orthoScale: args.orthoScale,
    target: args.target,
    pitch: args.pitch,
    size: 384,
    recipe: loaded.recipe,
  });

  const orbitFit = parseViewSpecs(args.orbitViews, 'fit').filter((v) => Math.abs(v.yaw) > 1);
  const checkViews = parseViewSpecs(args.checkViews, 'check');
  const views: InputView[] = [{ yaw: 0, role: 'fit', image: frontSq }, ...orbitFit, ...checkViews];

  let recipe = loaded.recipe;
  let human = buildSubject(recipe, loaded.quality, 'styled');
  let carved = carveClothResidual(human, framing, views);
  human.dispose();

  let enabledHanging = false;
  if (args.autoHanging && (carved.report.hangingDetected.cape || carved.report.hangingDetected.robeSkirt)) {
    const suggested = suggestHangingRecipe(recipe, carved.report.hangingDetected);
    if (
      suggested.params['outfit.cloak'] !== recipe.params['outfit.cloak'] ||
      suggested.params['outfit.top'] !== recipe.params['outfit.top']
    ) {
      recipe = suggested;
      enabledHanging = true;
      human = buildSubject(recipe, loaded.quality, 'styled');
      carved = carveClothResidual(human, framing, views);
      human.dispose();
    }
  }

  if (args.outPath) {
    await writeFile(args.outPath, JSON.stringify(carved.outfit, null, 2) + '\n', 'utf8');
  }

  if (args.configOutPath) {
    const outDoc = loaded.isPuppetStudioDoc
      ? {
          ...(loaded.rawDoc ?? {}),
          schema: 'puppet-rusty-human/1',
          enabled: true,
          preset: loaded.preset,
          quality: loaded.quality,
          params: recipe.params,
          ...(args.outPath ? { outfit: args.outPath } : {}),
          updated_at: new Date().toISOString(),
        }
      : {
          schema: 'parahuman/1',
          preset: loaded.preset,
          quality: loaded.quality,
          params: recipe.params,
          stance: recipe.stance,
          ...(args.outPath ? { outfit: args.outPath } : {}),
        };
    await writeFile(args.configOutPath, JSON.stringify(outDoc, null, 2) + '\n', 'utf8');
  }

  const summary = {
    schema: 'parahuman-cloth-carve/1',
    enabledHanging,
    framing,
    report: carved.report,
    outPath: args.outPath ?? null,
    configOutPath: args.configOutPath ?? null,
  };

  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    const r = carved.report;
    console.log(
      `Carved cloth residual (${r.mode}, ${r.fitViews} fit / ${r.checkViews} check views): ` +
        `fit IoU ${r.beforeFitIou.toFixed(4)} -> ${r.afterFitIou.toFixed(4)}` +
        (r.beforeCheckIou !== null && r.afterCheckIou !== null
          ? ` | held-out ${r.beforeCheckIou.toFixed(4)} -> ${r.afterCheckIou.toFixed(4)}`
          : ''),
    );
    if (r.hangingDetected.cape || r.hangingDetected.robeSkirt) {
      console.log(
        `  hanging detected: cape=${r.hangingDetected.cape} (${(r.hangingDetected.capeExcess * 100).toFixed(1)}%), ` +
          `robe/skirt=${r.hangingDetected.robeSkirt} (${(r.hangingDetected.robeSkirtExcess * 100).toFixed(1)}%)` +
          (enabledHanging ? ' [auto-enabled]' : ''),
      );
    }
    for (const g of r.garments) {
      console.log(
        `  ${g.name.padEnd(18)} ${g.activeVertices}/${g.vertices} active verts | mean ${g.meanHeightMm.toFixed(1)} mm | max +${g.maxHeightMm.toFixed(1)} mm / min ${g.minHeightMm.toFixed(1)} mm`,
      );
    }
    if (args.outPath) console.log(`Wrote carved outfit residual: ${args.outPath}`);
    if (args.configOutPath) console.log(`Wrote updated config: ${args.configOutPath}`);
  }
}
