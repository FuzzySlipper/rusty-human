import {
  type HairBangs,
  type HairStyle,
  type HumanModel,
  type HumanParams,
  type WigSurface,
} from '../../src/core';
import type { InputView } from './fit';
import { bounds, overlap, padToSquare } from './images';
import { buildSubject, PART_ID, raster, snapshot, type BodyRecipe, type Framing } from './surface';
import { carveBestWig, wigObservations, type WigObservation } from './wig';

export const ALL_HAIR_STYLES: readonly HairStyle[] = [
  'bald',
  'buzz',
  'crop',
  'bob',
  'long',
  'half-up',
  'ponytail',
  'braid',
  'twin-braids',
  'bun',
  'topknot',
  'curly',
  'mohawk',
] as const;

export const ALL_HAIR_BANGS: readonly HairBangs[] = ['none', 'wispy', 'curtain', 'full'] as const;

export interface HairCandidateScore {
  style: HairStyle;
  hairLength: number;
  hairVolume: number;
  hairBangs: HairBangs;
  score: number;
  hairIou: number;
  crownErrorCm: number;
  dropErrorCm: number;
  widthRatioError: number;
  modelHairPixels: number;
  observedHairPixels: number;
}

export interface HairMatchOptions {
  /** Subset of hairstyles to search. Defaults to all 13 built-in styles. */
  styles?: readonly HairStyle[];
  /** Refine `style.hairLength`, `style.hairVolume`, and `style.hairBangs` on the top candidates. Default true. */
  tuneParams?: boolean;
  /** Whether to carve a custom `WigSurface` (`parahuman-wig/1`): 'auto' carves when procedural hair IoU < 0.62. */
  carveWig?: 'auto' | 'always' | 'never';
  /** Raster resolution for the coarse style ranking pass (px). Default 192; final verification runs at 384. */
  searchSize?: number;
}

export interface HairMatchResult {
  bestStyle: HairStyle;
  suggestedHairColor: string;
  ranking: HairCandidateScore[];
  recipe: BodyRecipe;
  proceduralHairIou: number;
  wig?: WigSurface;
  wigHairIou?: number;
  recommended: 'procedural' | 'wig';
  observations: WigObservation[];
  notes: string[];
}

const OBS_N = 384;

function downsampleMask(src: Uint8Array, srcN: number, dstN: number): Uint8Array {
  if (srcN === dstN) return src;
  const out = new Uint8Array(dstN * dstN);
  for (let y = 0; y < dstN; y++) {
    const sy = Math.min(srcN - 1, Math.floor(((y + 0.5) * srcN) / dstN));
    for (let x = 0; x < dstN; x++) {
      const sx = Math.min(srcN - 1, Math.floor(((x + 0.5) * srcN) / dstN));
      out[y * dstN + x] = src[sy * srcN + sx];
    }
  }
  return out;
}

function buildHeadOnlyModel(recipe: BodyRecipe, wig?: WigSurface): HumanModel {
  const bareParams: Partial<HumanParams> = {
    ...recipe.params,
    'outfit.top': 'none',
    'outfit.bottom': 'none',
    'outfit.cloak': 'none',
    'outfit.armor': 'none',
    'outfit.belt': 'none',
    'outfit.shoes': 'barefoot',
  };
  return buildSubject({ ...recipe, params: bareParams, wig }, 'low', 'styled');
}

interface ObsPrepared {
  obs: WigObservation;
  hairMask: Uint8Array;
  hairBox: ReturnType<typeof bounds>;
  hairPixels: number;
}

function scoreHairModel(
  h: HumanModel,
  framing: Framing,
  prepared: ObsPrepared[],
  size: number,
): Omit<HairCandidateScore, 'style' | 'hairLength' | 'hairVolume' | 'hairBangs'> {
  const s = snapshot(h, false);
  const cmPerPx = (framing.orthoScale / size) * 100;
  let sumIou = 0;
  let sumCrownErr = 0;
  let sumDropErr = 0;
  let sumWidthErr = 0;
  let sumModelPx = 0;
  let sumObsPx = 0;
  let count = 0;

  for (const p of prepared) {
    const r = raster(s, framing, p.obs.yaw, size, false, undefined, true);
    const modeled = new Uint8Array(size * size);
    let modelPx = 0;
    for (let i = 0; i < modeled.length; i++) {
      if (r.ids![i] === PART_ID.hair) {
        modeled[i] = 1;
        modelPx++;
      }
    }
    const iou = overlap(modeled, p.hairMask);
    const mBox = bounds(modeled, size);
    const oBox = p.hairBox;

    // Crown height error (top of hair silhouette, cm)
    const crownErrCm =
      mBox.count > 0 && oBox.count > 0 ? Math.abs(mBox.top - oBox.top) * cmPerPx : 12;
    // Lower hair drop error (bottom of hair silhouette, cm)
    const dropErrCm =
      mBox.count > 0 && oBox.count > 0 ? Math.abs(mBox.bottom - oBox.bottom) * cmPerPx : 18;
    // Width ratio error
    const oW = Math.max(1, oBox.right - oBox.left + 1);
    const mW = mBox.count > 0 ? Math.max(1, mBox.right - mBox.left + 1) : 0;
    const widthErr = Math.abs(mW - oW) / oW;

    sumIou += iou;
    sumCrownErr += crownErrCm;
    sumDropErr += dropErrCm;
    sumWidthErr += widthErr;
    sumModelPx += modelPx;
    sumObsPx += p.hairPixels;
    count++;
  }

  if (count === 0) {
    return {
      score: 0,
      hairIou: 0,
      crownErrorCm: 0,
      dropErrorCm: 0,
      widthRatioError: 0,
      modelHairPixels: 0,
      observedHairPixels: 0,
    };
  }

  const hairIou = sumIou / count;
  const crownErrorCm = sumCrownErr / count;
  const dropErrorCm = sumDropErr / count;
  const widthRatioError = sumWidthErr / count;

  // Combined score balances pixel overlap with silhouette crown height, hair drop, and width ratio.
  const crownScore = Math.max(0, 1 - crownErrorCm / 12);
  const dropScore = Math.max(0, 1 - dropErrorCm / 22);
  const widthScore = Math.max(0, 1 - widthRatioError / 0.85);
  const score = 0.56 * hairIou + 0.2 * crownScore + 0.14 * dropScore + 0.1 * widthScore;

  return {
    score: Number(score.toFixed(4)),
    hairIou: Number(hairIou.toFixed(4)),
    crownErrorCm: Number(crownErrorCm.toFixed(2)),
    dropErrorCm: Number(dropErrorCm.toFixed(2)),
    widthRatioError: Number(widthRatioError.toFixed(3)),
    modelHairPixels: Math.round(sumModelPx / count),
    observedHairPixels: Math.round(sumObsPx / count),
  };
}

/**
 * Matches a painting or multi-view orbit bank's hair against built-in procedural hairstyles
 * (ranking all 13 styles and tuning `hairLength`, `hairVolume`, `hairBangs`, and `hairColor`),
 * and optionally carves a custom `WigSurface` (`parahuman-wig/1`) for direct comparison.
 */
export function matchHairStyle(
  seed: BodyRecipe,
  framing: Framing,
  inputs: InputView[],
  options: HairMatchOptions = {},
): HairMatchResult {
  const normalizedInputs = inputs.map((v) => ({ ...v, image: padToSquare(v.image) }));
  const observations = wigObservations(normalizedInputs, framing);
  const notes: string[] = [];

  if (!observations.length) {
    const recipe: BodyRecipe = {
      params: { ...seed.params, 'style.hairStyle': 'bald' },
      stance: { ...seed.stance },
    };
    notes.push('No contrasting hair pigment region detected above the brow; defaulting to bald.');
    return {
      bestStyle: 'bald',
      suggestedHairColor: (seed.params['style.hairColor'] as string | undefined) ?? '#3a2c22',
      ranking: [],
      recipe,
      proceduralHairIou: 0,
      recommended: 'procedural',
      observations: [],
      notes,
    };
  }

  // Pick median observed hair hex from frontmost view (or first observation).
  const frontObs = observations.reduce((best, v) =>
    Math.cos((v.yaw * Math.PI) / 180) > Math.cos((best.yaw * Math.PI) / 180) ? v : best,
  );
  const suggestedHairColor = frontObs.hairHex;

  const searchSize = options.searchSize ?? 192;
  const preparedSearch: ObsPrepared[] = observations.map((obs) => {
    const hairMask = downsampleMask(obs.hair, OBS_N, searchSize);
    const hairBox = bounds(hairMask, searchSize);
    return { obs, hairMask, hairBox, hairPixels: hairBox.count };
  });
  const preparedFull: ObsPrepared[] = observations.map((obs) => {
    const hairBox = bounds(obs.hair, OBS_N);
    return { obs, hairMask: obs.hair, hairBox, hairPixels: obs.hairPixels };
  });

  const styles = options.styles ?? ALL_HAIR_STYLES;
  const baseLength = (seed.params['style.hairLength'] as number | undefined) ?? 1.0;
  const baseVolume = (seed.params['style.hairVolume'] as number | undefined) ?? 0.45;
  const baseBangs = (seed.params['style.hairBangs'] as HairBangs | undefined) ?? 'none';

  const evalRecipe = (
    style: HairStyle,
    hairLength: number,
    hairVolume: number,
    hairBangs: HairBangs,
    prep: ObsPrepared[],
    size: number,
  ): HairCandidateScore => {
    const r: BodyRecipe = {
      params: {
        ...seed.params,
        'style.hairStyle': style,
        'style.hairLength': hairLength,
        'style.hairVolume': hairVolume,
        'style.hairBangs': hairBangs,
        'style.hairColor': suggestedHairColor,
      },
      stance: seed.stance,
    };
    const h = buildHeadOnlyModel(r);
    try {
      const m = scoreHairModel(h, framing, prep, size);
      return { style, hairLength, hairVolume, hairBangs, ...m };
    } finally {
      h.dispose();
    }
  };

  // Phase 1: rank all hairstyles at searchSize
  const ranking: HairCandidateScore[] = [];
  for (const style of styles) {
    ranking.push(evalRecipe(style, baseLength, baseVolume, baseBangs, preparedSearch, searchSize));
  }
  ranking.sort((a, b) => b.score - a.score);

  // Phase 2: tune hairLength, hairVolume, and hairBangs on the top 2 styles
  if (options.tuneParams !== false && ranking.length > 0) {
    const finalists = ranking.slice(0, Math.min(2, ranking.length)).filter((c) => c.style !== 'bald');
    for (const cand of finalists) {
      let curLen = cand.hairLength;
      let curVol = cand.hairVolume;
      let curBangs = cand.hairBangs;
      let curScore = cand;

      for (const len of [0.65, 0.85, 1.0, 1.18, 1.38]) {
        const s = evalRecipe(cand.style, len, curVol, curBangs, preparedSearch, searchSize);
        if (s.score > curScore.score) {
          curScore = s;
          curLen = len;
        }
      }
      for (const vol of [0.15, 0.42, 0.7, 0.96]) {
        const s = evalRecipe(cand.style, curLen, vol, curBangs, preparedSearch, searchSize);
        if (s.score > curScore.score) {
          curScore = s;
          curVol = vol;
        }
      }
      for (const bangs of ALL_HAIR_BANGS) {
        const s = evalRecipe(cand.style, curLen, curVol, bangs, preparedSearch, searchSize);
        if (s.score > curScore.score) {
          curScore = s;
          curBangs = bangs;
        }
      }
      const idx = ranking.findIndex((r) => r.style === cand.style);
      if (idx >= 0) ranking[idx] = curScore;
    }
    ranking.sort((a, b) => b.score - a.score);
  }

  // Final verification of top 3 finalists at full OBS_N (384) and re-sort so best high-res match wins.
  const verifyCount = Math.min(3, ranking.length);
  for (let i = 0; i < verifyCount; i++) {
    const c = ranking[i];
    ranking[i] = evalRecipe(c.style, c.hairLength, c.hairVolume, c.hairBangs, preparedFull, OBS_N);
  }
  ranking.sort((a, b) => b.score - a.score);
  const finalProc = ranking[0];

  const recipe: BodyRecipe = {
    params: {
      ...seed.params,
      'style.hairStyle': finalProc.style,
      'style.hairLength': finalProc.hairLength,
      'style.hairVolume': finalProc.hairVolume,
      'style.hairBangs': finalProc.hairBangs,
      'style.hairColor': suggestedHairColor,
    },
    stance: { ...seed.stance },
  };

  // Phase 3: optional custom carved wig comparison
  const carveMode = options.carveWig ?? 'auto';
  const shouldCarve = carveMode === 'always' || (carveMode === 'auto' && finalProc.hairIou < 0.62);
  let wig: WigSurface | undefined;
  let wigHairIou: number | undefined;
  if (shouldCarve) {
    const baseHead = buildHeadOnlyModel(recipe);
    try {
      wig = carveBestWig(baseHead, framing, observations);
    } finally {
      baseHead.dispose();
    }
    if (wig) {
      const wigHead = buildHeadOnlyModel(recipe, wig);
      try {
        const wScore = scoreHairModel(wigHead, framing, preparedFull, OBS_N);
        wigHairIou = wScore.hairIou;
      } finally {
        wigHead.dispose();
      }
      notes.push(
        observations.length >= 3
          ? `Carved multi-view wig (${wig.positions.length / 3} verts): hair IoU ${wigHairIou.toFixed(3)} vs procedural '${finalProc.style}' ${finalProc.hairIou.toFixed(3)}.`
          : `Carved single-view portrait wig (${wig.positions.length / 3} verts): hair IoU ${wigHairIou.toFixed(3)} vs procedural '${finalProc.style}' ${finalProc.hairIou.toFixed(3)}.`,
      );
    }
  }

  const recommended: 'procedural' | 'wig' =
    wig && wigHairIou !== undefined && wigHairIou > finalProc.hairIou + 0.04 ? 'wig' : 'procedural';

  return {
    bestStyle: finalProc.style,
    suggestedHairColor,
    ranking,
    recipe,
    proceduralHairIou: finalProc.hairIou,
    wig,
    wigHairIou,
    recommended,
    observations,
    notes,
  };
}
