import { DEFAULT_PARAMS, PARAM_BY_ID, PORTRAIT_STANCE, type PortraitStance, type HumanParams } from '../../src/core';
import { bounds, hasFigure, overlap, sampleMask, type Pixels } from './images';
import { buildSubject, raster, snapshot, type BodyRecipe, type Framing, type Surface } from './surface';
import { portraitWindows, readRegions, type RegionReading, type Window } from './regions';

type NumericParam = { [K in keyof HumanParams]: HumanParams[K] extends number ? K : never }[keyof HumanParams];
type Key = NumericParam | keyof PortraitStance;
type Axis = readonly [Key, number];
export interface InputView { yaw: number; role: 'fit' | 'check'; image: Pixels }
interface Target { yaw: number; role: InputView['role']; mask: Uint8Array; windows?: Window[] }
export interface Reading { yaw: number; role: InputView['role']; iou: number; bands: number[]; regions?: RegionReading[] }
const frontAxes: Axis[] = [
  ['arms', 5], ['legs', 3], ['frame.legLength', 0.05], ['frame.armLength', 0.05],
  ['body.shoulderWidth', 0.07], ['body.chestWidth', 0.07], ['body.waistWidth', 0.07],
  ['body.hipWidth', 0.07], ['body.armGirth', 0.08], ['body.legGirth', 0.08], ['frame.headSize', 0.05],
];
const orbitAxes: Axis[] = [
  ['body.chestDepth', 0.07], ['body.belly', 0.12], ['outfit.fit', 0.20], ['style.hairVolume', 0.15],
  ['body.chestWidth', 0.035], ['body.hipWidth', 0.035], ['body.waistWidth', 0.035],
  ['body.armGirth', 0.035], ['body.legGirth', 0.035], ['arms', 2], ['legs', 1.5],
];
const mean = (values: number[]) => values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
const rounded = (n: number) => Number(n.toFixed(5));
function value(recipe: BodyRecipe, key: Key): number {
  if (isStance(key)) return recipe.stance[key] ?? PORTRAIT_STANCE[key];
  return recipe.params[key] ?? DEFAULT_PARAMS[key];
}
const stanceBounds: Record<keyof PortraitStance, [number, number]> = {
  arms: [-16, 16],
  legs: [-10, 10],
  forearms: [-15, 15],
  palmFacing: [-24, 30],
  toeOut: [-5, 35],
  handCurl: [0, 0.5],
};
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
function model(recipe: BodyRecipe) {
  const h = buildSubject(recipe);
  try { return snapshot(h, false); } finally { h.dispose(); }
}

/** Search a small neighbourhood of actual factory handles. Each stage starts
 * from a usable recipe. Held-out views only decide whether to promote the result. */
export function fitBody(seed: BodyRecipe, framing: Framing, inputs: InputView[], phase: 'front' | 'orbit', originalDrawing?: Pixels) {
  const portrait = seed.stance.profile === 'portrait', boots = seed.params['outfit.shoes'] === 'boots';
  const size = portrait ? 160 : 112, verifiedSize = 256, axes = [...(phase === 'front' ? frontAxes : orbitAxes)];
  if (portrait) {
    axes.push(['forearms',4], ['palmFacing',12], ['handCurl',0.10], ['toeOut',8]);
    if (boots) axes.push(['outfit.bootHeight',0.13], ['outfit.bootCuffHeight',0.07], ['outfit.bootFlare',0.12]);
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
  const startSurface = model(seed), before = measure(startSurface, framing, verify, verifiedSize);
  const enough = phase === 'front' ? train.length > 0 : train.length >= 3 && verify.some(v => v.role === 'check');
  let current = seed, best = objective(measure(startSurface, framing, train, size)), candidates = 1;
  const moves: { parameter: Key; from: number; to: number; objective: number }[] = [];
  if (enough) for (const factor of [1, 0.5]) for (const [key, step] of axes) {
    const previous = current, from = value(previous, key);
    for (const sign of [-1, 1]) {
      const trial = adjust(previous, key, from + sign * factor * step), to = value(trial, key);
      if (to === from) continue;
      const score = objective(measure(model(trial), framing, train, size));
      candidates++;
      if (score > best + 0.0006) { best = score; current = trial; }
    }
    if (value(current, key) !== from) moves.push({ parameter: key, from, to: value(current, key), objective: rounded(best) });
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
  const proposed = measure(model(current), framing, verify, verifiedSize);
  const avg = (rows: Reading[], role: Reading['role']) => mean(rows.filter(r => r.role === role).map(r => r.iou));
  const trainGain = avg(proposed, 'fit') - avg(before, 'fit');
  const heldOutGain = avg(proposed, 'check') - avg(before, 'check');
  const checkedObjective = (r: Reading[], role: Reading['role']) => objective(r.filter(v => v.role === role));
  const trainObjectiveGain = checkedObjective(proposed,'fit') - checkedObjective(before,'fit');
  const checkObjectiveGain = checkedObjective(proposed,'check') - checkedObjective(before,'check');
  const promote = enough && (portrait
    ? trainObjectiveGain > 0 && trainGain >= -0.005 && (phase === 'front' || (checkObjectiveGain >= 0 && heldOutGain >= -0.005))
    : trainGain > 0 && (phase === 'front' || heldOutGain >= 0));
  return { recipe: promote ? current : seed, proposedRecipe: current, before, proposed, after: promote ? proposed : before,
    status: promote ? 'promoted' : 'retained-previous', omitted, candidates, moves, trainGain: rounded(trainGain),
    heldOutGain: phase === 'orbit' && verify.some(v => v.role === 'check') ? rounded(heldOutGain) : null,
    ...(portrait ? { trainObjectiveGain: rounded(trainObjectiveGain), checkObjectiveGain: phase === 'orbit' ? rounded(checkObjectiveGain) : null, anchorDecisions } : {}),
    evaluationSize: verifiedSize };
}
