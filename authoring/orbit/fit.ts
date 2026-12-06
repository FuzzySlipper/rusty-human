import { DEFAULT_PARAMS, PARAM_BY_ID, PORTRAIT_STANCE, type HumanModel, type HumanQuality, type PortraitStance, type HumanParams } from '../../src/core';
import { bounds, hasFigure, overlap, sampleMask, type Pixels } from './images';
import { buildSubject, raster, snapshot, stancePose, type BodyRecipe, type Framing, type Surface } from './surface';
import { portraitWindows, readRegions, type RegionReading, type Window } from './regions';
import {
  analyzeGarmentBoundaries,
  findAtBoundHandles,
  segmentPaintingByRecipe,
  STANCE_BOUNDS,
  type BoundHitFlag,
  type GarmentBoundaryReport,
} from './garment-boundaries';

type NumericParam = { [K in keyof HumanParams]: HumanParams[K] extends number ? K : never }[keyof HumanParams];
type Key = NumericParam | keyof PortraitStance;
type Axis = readonly [Key, number];
export interface InputView { yaw: number; role: 'fit' | 'check'; image: Pixels }
interface Target { yaw: number; role: InputView['role']; mask: Uint8Array; windows?: Window[] }
export interface Reading { yaw: number; role: InputView['role']; iou: number; bands: number[]; regions?: RegionReading[] }

export interface FitBodyOptions {
  /** Include continuous garment extent & volume handles (hemLength, sleeveLength, neckDepth, hemFlare, fullness). */
  fitGarmentExtents?: boolean;
  /** Score garment extent handles directly on garment-boundary lines (hem, sleeveEnd, neckline, belt, bootCuff). */
  useBoundaryScore?: boolean;
  /** Include straight-arm PortraitStance axes (elbowFlex, armPitch) during front fitting. */
  fitElbowFlex?: boolean;
  /** Mesh quality used for candidate evaluations (default 'low'). */
  quality?: HumanQuality;
  /** Front painting Pixels used for recipe-color garment-boundary scoring. */
  boundaryPainting?: Pixels;
  /** Optional subset of axis keys to optimize (speeds up focused fits & unit tests). */
  onlyAxes?: readonly Key[];
}

export type GarmentBoundarySummary = Omit<
  GarmentBoundaryReport,
  'modelIds' | 'modelMask' | 'paintingIds' | 'paintingMask'
>;

const frontAxes: Axis[] = [
  ['arms', 5], ['legs', 3], ['frame.legLength', 0.05], ['frame.armLength', 0.05],
  ['body.shoulderWidth', 0.07], ['body.chestWidth', 0.07], ['body.waistWidth', 0.07],
  ['body.hipWidth', 0.07], ['body.armGirth', 0.08], ['body.legGirth', 0.08], ['frame.headSize', 0.05],
];
const orbitAxes: Axis[] = [
  ['body.chestDepth', 0.07], ['body.belly', 0.12], ['body.glutes', 0.12], ['outfit.fit', 0.20], ['style.hairVolume', 0.15],
  ['body.chestWidth', 0.035], ['body.hipWidth', 0.035], ['body.waistWidth', 0.035],
  ['body.armGirth', 0.035], ['body.legGirth', 0.035], ['arms', 2], ['legs', 1.5],
];
const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const rounded = (n: number) => Number(n.toFixed(5));
function value(recipe: BodyRecipe, key: Key): number {
  if (isStance(key)) {
    const direct = recipe.stance[key];
    if (direct !== undefined) return direct;
    if (key === 'armsL' || key === 'armsR') return recipe.stance.arms ?? PORTRAIT_STANCE.arms;
    if (key === 'armPitchL' || key === 'armPitchR') return recipe.stance.armPitch ?? PORTRAIT_STANCE.armPitch;
    if (key === 'forearmsL' || key === 'forearmsR') return recipe.stance.forearms ?? PORTRAIT_STANCE.forearms;
    if (key === 'elbowFlexL' || key === 'elbowFlexR') return recipe.stance.elbowFlex ?? PORTRAIT_STANCE.elbowFlex;
    if (key === 'fingerSpread') return 1;
    return PORTRAIT_STANCE[key] ?? 0;
  }
  return recipe.params[key] ?? DEFAULT_PARAMS[key];
}
const stanceBounds = STANCE_BOUNDS;
const isStance = (key: Key): key is keyof PortraitStance => Object.hasOwn(stanceBounds, key);
function adjust(recipe: BodyRecipe, key: Key, next: number): BodyRecipe {
  if (isStance(key)) {
    const [low, high] = stanceBounds[key];
    return { ...recipe, stance: { ...recipe.stance, [key]: rounded(Math.max(low, Math.min(high, next))) } };
  }
  const def = PARAM_BY_ID.get(key)!;
  if (def.kind !== 'range') return recipe;
  return { ...recipe, params: { ...recipe.params, [key]: rounded(Math.min(def.max, Math.max(def.min, next))) } };
}
export function measure(surface: Surface, framing: Framing, targets: Target[], size: number): Reading[] {
  return targets.map(({ yaw, role, mask, windows }) => {
    const { mask: pred, ids } = raster(surface, framing, yaw, size, false, undefined, !!windows);
    const { top, bottom } = bounds(mask, size);
    const stops = [0, 0.16, 0.40, 0.62, 0.84, 1].map(f => size * Math.round(top + (bottom + 1 - top) * f));
    const bands = stops.slice(1).map((end, i) => overlap(pred, mask, stops[i], end));
    return { yaw, role, iou: rounded(overlap(pred, mask)), bands: bands.map(rounded),
      ...(windows ? {regions: readRegions(pred,mask,size,windows,ids)} : {}) };
  });
}
function objective(readings: Reading[]) {
  return mean(readings.map(r => {
    const general = 0.75 * r.iou + 0.25 * mean(r.bands);
    if (!r.regions?.length) return general;
    const groups = ['hand.', 'foot.', 'cuff.'].map(prefix => r.regions!.filter(v => v.id.startsWith(prefix)).map(v => v.iou)).filter(g => g.length);
    return 0.64 * general + 0.36 * mean(groups.map(mean));
  }));
}
function summarizeBoundary(rep: GarmentBoundaryReport): GarmentBoundarySummary {
  const { modelIds: _mi, modelMask: _mm, paintingIds: _pi, paintingMask: _pm, ...summary } = rep;
  return summary;
}
function createModelEvaluator(quality: HumanQuality = 'low') {
  let cachedKey = '';
  let cachedHuman: HumanModel | null = null;
  const evalSurface = (recipe: BodyRecipe): Surface => {
    const key = JSON.stringify([recipe.params, recipe.wig ? 1 : 0, recipe.stance.profile ?? '']);
    if (!cachedHuman || key !== cachedKey) {
      cachedHuman?.dispose();
      cachedHuman = buildSubject(recipe, quality);
      cachedKey = key;
    } else {
      cachedHuman.setPose(stancePose(recipe.stance));
    }
    return snapshot(cachedHuman, false);
  };
  const dispose = () => {
    cachedHuman?.dispose();
    cachedHuman = null;
    cachedKey = '';
  };
  return { evalSurface, dispose };
}

/** Search a small neighbourhood of actual factory handles. Each stage starts
 * from a usable recipe. Held-out views only decide whether to promote the result. */
export function fitBody(
  seed: BodyRecipe,
  framing: Framing,
  inputs: InputView[],
  phase: 'front' | 'orbit',
  originalDrawing?: Pixels,
  options: FitBodyOptions = {},
) {
  const portrait = seed.stance.profile === 'portrait';
  const shoeStyle = seed.params['outfit.shoes'] ?? DEFAULT_PARAMS['outfit.shoes'];
  const boots = shoeStyle === 'boots' || shoeStyle === 'riding-boots';
  const isMpfb = (seed.params['frame.basis'] ?? DEFAULT_PARAMS['frame.basis']) === 'mpfb';
  const fitQuality = options.quality ?? 'low';
  const evaluator = createModelEvaluator(fitQuality);
  const model = (recipe: BodyRecipe) => evaluator.evalSurface(recipe);
  try {
  const size = portrait ? 160 : 112, verifiedSize = 256;
  let axes: Axis[] = [...(phase === 'front' ? frontAxes : orbitAxes)];
  if (phase === 'orbit' && isMpfb) {
    axes.push(['outfit.fullness', 0.22]);
  }
  if (portrait) {
    if (options.fitElbowFlex && phase === 'front') {
      axes.unshift(['elbowFlex', 18], ['armPitch', 6]);
    }
    if (phase === 'orbit') {
      axes.push(
        ['armsL', 3], ['armsR', 3],
        ['armPitchL', 4], ['armPitchR', 4],
        ['forearmsL', 4], ['forearmsR', 4],
        ['palmFacing', 12], ['handCurl', 0.12], ['fingerSpread', 0.5], ['toeOut', 8],
      );
      if (boots) {
        axes.push(['outfit.bootHeight', 0.12], ['outfit.bootCuffHeight', 0.07], ['outfit.bootFlare', 0.20]);
      }
    } else {
      axes.push(['forearms', 4], ['palmFacing', 12], ['handCurl', 0.10], ['fingerSpread', 0.5], ['toeOut', 8]);
      if (boots && !options.fitGarmentExtents) {
        axes.push(['outfit.bootHeight', 0.13], ['outfit.bootCuffHeight', 0.07], ['outfit.bootFlare', 0.18]);
      }
    }
  }

  // Garment extent handles scored directly on garment-boundary lines in a dedicated boundary pass.
  const topStyle = seed.params['outfit.top'] ?? DEFAULT_PARAMS['outfit.top'];
  const bottomStyle = seed.params['outfit.bottom'] ?? DEFAULT_PARAMS['outfit.bottom'];
  const hasTop = topStyle !== 'none';
  const hasSleeves = hasTop && topStyle !== 'tank' && topStyle !== 'jerkin';
  const hasHemGarment = hasTop || bottomStyle === 'skirt';
  let extentAxes: Axis[] = [];
  if (options.fitGarmentExtents && phase === 'front') {
    if (hasHemGarment) extentAxes.push(['outfit.hemLength', 0.06], ['outfit.hemFlare', 0.14]);
    if (hasSleeves) extentAxes.push(['outfit.sleeveLength', 0.16]);
    if (hasTop) extentAxes.push(['outfit.neckDepth', 0.025]);
    if (isMpfb) extentAxes.push(['outfit.fullness', 0.22]);
    if (boots) extentAxes.push(['outfit.bootHeight', 0.12], ['outfit.bootCuffHeight', 0.07], ['outfit.bootFlare', 0.20]);
  }
  if (options.onlyAxes?.length) {
    const allow = new Set<Key>(options.onlyAxes);
    axes = axes.filter(([k]) => allow.has(k));
    extentAxes = extentAxes.filter(([k]) => allow.has(k));
  }

  const omitted: { yaw: number; reason: string }[] = [];
  const usable = inputs.filter(v => {
    if (hasFigure(v.image, size)) return true;
    omitted.push({ yaw: v.yaw, reason: 'foreground could not be isolated' }); return false;
  });
  const makeTargets = (n: number) => usable.map(v => {
    const mask = sampleMask(v.image, n);
    return { yaw: v.yaw, role: v.role, mask, windows: portrait ? portraitWindows(mask,n,v.yaw,boots,v.image) : undefined };
  });
  const train = makeTargets(size).filter(v => v.role === 'fit'), verify = makeTargets(verifiedSize);
  const frontPainting = options.boundaryPainting ?? originalDrawing ?? usable.find((v) => Math.abs(v.yaw) < 1)?.image;
  const useBoundaries = Boolean(options.useBoundaryScore && frontPainting);
  const trainPaintSeg = useBoundaries && frontPainting ? segmentPaintingByRecipe(frontPainting, size, seed) : undefined;
  const verifyPaintSeg = frontPainting ? segmentPaintingByRecipe(frontPainting, verifiedSize, seed) : undefined;

  const evalScore = (surf: Surface, recipe: BodyRecipe, boundaryWeight = 0.26): number => {
    const base = objective(measure(surf, framing, train, size));
    if (!useBoundaries || !frontPainting || !trainPaintSeg) return base;
    const bRep = analyzeGarmentBoundaries(surf, framing, frontPainting, recipe, size, 0, trainPaintSeg);
    return (1 - boundaryWeight) * base + boundaryWeight * bRep.boundaryScore;
  };

  const startSurface = model(seed), before = measure(startSurface, framing, verify, verifiedSize);
  const boundaryBefore = frontPainting && verifyPaintSeg
    ? summarizeBoundary(analyzeGarmentBoundaries(startSurface, framing, frontPainting, seed, verifiedSize, 0, verifyPaintSeg))
    : undefined;
  const enough = phase === 'front' ? train.length > 0 : train.length >= 3 && verify.some(v => v.role === 'check');
  let current = seed, best = evalScore(startSurface, seed), candidates = 1;
  const moves: { parameter: Key; from: number; to: number; objective: number }[] = [];
  if (enough) for (const factor of [1, 0.5]) for (const [key, step] of axes) {
    const previous = current, from = value(previous, key);
    for (const sign of [-1, 1]) {
      const trial = adjust(previous, key, from + sign * factor * step), to = value(trial, key);
      if (to === from) continue;
      const score = evalScore(model(trial), trial);
      candidates++;
      if (score > best + 0.0006) { best = score; current = trial; }
    }
    if (value(current, key) !== from) moves.push({ parameter: key, from, to: value(current, key), objective: rounded(best) });
  }
  // Dedicated boundary-line optimization pass for garment extent handles (hem, sleeve, neckline, flare, boot cuff).
  if (enough && extentAxes.length) {
    const extWeight = useBoundaries ? 0.55 : 0;
    let bestExt = evalScore(model(current), current, extWeight);

    // Offset-guided initial jump: when a garment boundary starts 10–25 cm away from the painting,
    // step directly toward the measured cm offset (trying full and damped jumps) before local refinement
    // so a single `phm fit` run closes large misses instead of capping at ±1.5 fixed steps.
    if (useBoundaries && frontPainting && trainPaintSeg) {
      const boundaryDelta = (key: Key, rep: GarmentBoundaryReport): number | null => {
        const line = (name: GarmentBoundaryReport['boundaries'][number]['name']) =>
          rep.boundaries.find((b) => b.name === name)?.offsetCm ?? null;
        const width = (name: GarmentBoundaryReport['widths'][number]['name']) =>
          rep.widths.find((w) => w.name === name)?.offsetCm ?? null;
        const clampDelta = (v: number, lim: number) => Math.max(-lim, Math.min(lim, v));
        switch (key) {
          case 'outfit.hemLength': {
            const off = line('hem');
            return off !== null ? off / 100 : null;
          }
          case 'outfit.sleeveLength': {
            const off = line('sleeveEnd');
            return off !== null ? clampDelta(off / 25, 0.7) : null;
          }
          case 'outfit.neckDepth': {
            const off = line('neckline');
            return off !== null ? off / 100 : null;
          }
          case 'outfit.bootHeight': {
            const off = line('bootCuff');
            return off !== null ? clampDelta(-off / 28, 0.55) : null;
          }
          case 'outfit.hemFlare': {
            const off = width('hemWidth');
            return off !== null ? clampDelta(-off / 32, 0.6) : null;
          }
          case 'outfit.bootFlare': {
            const off = width('bootCuffWidth');
            return off !== null ? clampDelta(-off / 12, 0.75) : null;
          }
          default:
            return null;
        }
      };

      for (let pass = 0; pass < 2; pass++) {
        let anyJump = false;
        const rep = analyzeGarmentBoundaries(model(current), framing, frontPainting, current, size, 0, trainPaintSeg);
        for (const [key, step] of extentAxes) {
          const delta = boundaryDelta(key, rep);
          if (delta === null || Math.abs(delta) < step * 0.6) continue;
          const previous = current, from = value(previous, key);
          for (const scale of [1, 0.65]) {
            const trial = adjust(previous, key, from + delta * scale), to = value(trial, key);
            if (to === from) continue;
            const score = evalScore(model(trial), trial, extWeight);
            candidates++;
            if (score > bestExt + 0.0006) {
              bestExt = score;
              current = trial;
              anyJump = true;
            }
          }
          if (value(current, key) !== from) {
            moves.push({ parameter: key, from, to: value(current, key), objective: rounded(bestExt) });
          }
        }
        if (!anyJump) break;
      }
    }

    for (const factor of [1, 0.5]) for (const [key, step] of extentAxes) {
      const previous = current, from = value(previous, key);
      for (const sign of [-1, 1]) {
        const trial = adjust(previous, key, from + sign * factor * step), to = value(trial, key);
        if (to === from) continue;
        const score = evalScore(model(trial), trial, extWeight);
        candidates++;
        if (score > bestExt + 0.0006) { bestExt = score; current = trial; }
      }
      if (value(current, key) !== from) moves.push({ parameter: key, from, to: value(current, key), objective: rounded(bestExt) });
    }
  }
  const anchorDecisions: {
    region: string;
    first: number;
    candidate: number;
    retained: number;
    retainedFrontHandles: boolean;
  }[] = [];
  if (portrait && phase === 'orbit' && enough && originalDrawing && hasFigure(originalDrawing)) {
    const mask = sampleMask(originalDrawing, verifiedSize);
    const target: Target = {
      yaw: 0,
      role: 'fit',
      mask,
      windows: portraitWindows(mask, verifiedSize, 0, boots, originalDrawing),
    };
    const first = measure(startSurface, framing, [target], verifiedSize)[0];
    const groups: { name: string; keys: Key[]; select: (r: RegionReading) => boolean }[] = [
      {
        name: 'hands',
        keys: ['arms', 'forearms', 'palmFacing', 'handCurl', 'frame.armLength', 'body.armGirth'],
        select: (r) => r.id.startsWith('hand.'),
      },
      {
        name: 'footwear',
        keys: [
          'legs',
          'toeOut',
          'body.hipWidth',
          'body.legGirth',
          'outfit.bootHeight',
          'outfit.bootCuffHeight',
          'outfit.bootFlare',
        ],
        select: (r) => !r.id.startsWith('hand.'),
      },
    ];
    for (const group of groups) {
      const scores = (r: Reading) => r.regions!.filter(group.select).map((x) => x.iou);
      if (!scores(first).length) continue;
      const original = mean(scores(first)),
        candidate = mean(scores(measure(model(current), framing, [target], verifiedSize)[0]));
      let retained = candidate;
      // The image that established the posture remains evidence. Try retaining
      // that body part when a generated turn pulls it away from the drawing.
      if (candidate < original - 0.015) {
        let restore = current;
        for (const k of group.keys) restore = adjust(restore, k, value(seed, k));
        const score = mean(scores(measure(model(restore), framing, [target], verifiedSize)[0]));
        if (score > candidate + 0.01) {
          current = restore;
          retained = score;
        }
      }
      anchorDecisions.push({
        region: group.name,
        first: rounded(original),
        candidate: rounded(candidate),
        retained: rounded(retained),
        retainedFrontHandles: retained !== candidate,
      });
    }
  }
  const proposedSurface = model(current);
  const proposed = measure(proposedSurface, framing, verify, verifiedSize);
  const boundaryProposed = frontPainting && verifyPaintSeg
    ? summarizeBoundary(analyzeGarmentBoundaries(proposedSurface, framing, frontPainting, current, verifiedSize, 0, verifyPaintSeg))
    : undefined;
  const avg = (rows: Reading[], role: Reading['role']) => mean(rows.filter(r => r.role === role).map(r => r.iou));
  const trainGain = avg(proposed, 'fit') - avg(before, 'fit');
  const heldOutGain = avg(proposed, 'check') - avg(before, 'check');
  const checkedObjective = (r: Reading[], role: Reading['role']) => objective(r.filter(v => v.role === role));
  const trainObjectiveGain = checkedObjective(proposed,'fit') - checkedObjective(before,'fit');
  const checkObjectiveGain = checkedObjective(proposed,'check') - checkedObjective(before,'check');
  const boundaryGain = boundaryBefore && boundaryProposed
    ? boundaryProposed.boundaryScore - boundaryBefore.boundaryScore
    : 0;
  const effectiveTrainObjGain = useBoundaries
    ? 0.72 * trainObjectiveGain + 0.28 * boundaryGain
    : trainObjectiveGain;
  const maxSilhouetteDrop = useBoundaries && boundaryGain >= 0.04 ? -0.02 : -0.008;
  const promote = enough && (portrait
    ? effectiveTrainObjGain > 0 && trainGain >= maxSilhouetteDrop && (phase === 'front' || (checkObjectiveGain >= 0 && heldOutGain >= -0.005))
    : (useBoundaries
        ? effectiveTrainObjGain > 0 && (trainGain > 0 || (boundaryGain >= 0.04 && trainGain >= -0.02)) && (phase === 'front' || heldOutGain >= -0.005)
        : trainGain > 0 && (phase === 'front' || heldOutGain >= 0)));
  const finalRecipe = promote ? current : seed;
  const atBoundHandles: BoundHitFlag[] = findAtBoundHandles(finalRecipe);
  return { recipe: finalRecipe, proposedRecipe: current, before, proposed, after: promote ? proposed : before,
    status: promote ? 'promoted' : 'retained-previous', omitted, candidates, moves, trainGain: rounded(trainGain),
    heldOutGain: phase === 'orbit' && verify.some(v => v.role === 'check') ? rounded(heldOutGain) : null,
    atBoundHandles,
    ...(boundaryBefore && boundaryProposed
      ? { boundaryBefore, boundaryAfter: promote ? boundaryProposed : boundaryBefore, boundaryGain: rounded(boundaryGain) }
      : {}),
    ...(portrait ? { trainObjectiveGain: rounded(trainObjectiveGain), checkObjectiveGain: phase === 'orbit' ? rounded(checkObjectiveGain) : null, anchorDecisions } : {}),
    evaluationSize: verifiedSize };
  } finally {
    evaluator.dispose();
  }
}
