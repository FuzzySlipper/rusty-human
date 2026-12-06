import { clampParams, DEFAULT_PARAMS, type HumanParams } from '../../src/core';

export type LegacyFixtureId =
  | 'everyday'
  | 'measured-hm08'
  | 'heroic-masculine'
  | 'heroic-feminine'
  | 'heavy'
  | 'willow';

const FIXTURES: Record<LegacyFixtureId, Partial<HumanParams>> = {
  everyday: {
    'frame.basis': 'procedural',
  },
  'measured-hm08': {
    'frame.basis': 'hm08',
    'frame.height': 1.75,
    'style.hairStyle': 'bald',
    'style.facialHair': 'none',
  },
  'heroic-masculine': {
    'frame.basis': 'hm08',
    'frame.height': 1.86,
    'body.heroicMuscle': 1,
    'body.muscle': 0.82,
    'body.fat': 0.2,
    'body.waistWidth': 1.16,
    'body.shoulderWidth': 0.99,
    'body.neckGirth': 1.1,
    'head.jawWidth': 1.06,
    'style.hairStyle': 'bald',
    'style.facialHair': 'none',
  },
  'heroic-feminine': {
    'frame.basis': 'hm08',
    'frame.height': 1.75,
    'body.hourglass': 1,
    'body.chestShape': 0.75,
    'body.muscle': 0.35,
    'style.hairStyle': 'bald',
    'style.facialHair': 'none',
  },
  heavy: {
    'frame.basis': 'procedural',
    'frame.height': 1.74,
    'body.muscle': 0.38,
    'body.fat': 0.82,
    'body.shoulderWidth': 1.08,
    'body.chestWidth': 1.08,
    'body.chestDepth': 1.1,
    'body.waistWidth': 1.15,
    'body.hipWidth': 1.1,
    'body.belly': 0.82,
    'body.glutes': 0.7,
    'body.armGirth': 1.12,
    'body.legGirth': 1.12,
    'body.neckGirth': 1.12,
    'head.width': 1.04,
    'head.jawWidth': 1.08,
    'head.cheekbones': 0.65,
    'style.skinTone': '#82502f',
    'style.hairColor': '#3a2a22',
    'style.hairStyle': 'buzz',
    'style.facialHair': 'beard',
    'outfit.top': 'longsleeve',
    'outfit.topColor': '#7a3630',
    'outfit.bottom': 'jeans',
    'outfit.bottomColor': '#202a36',
    'outfit.shoes': 'boots',
    'outfit.shoeColor': '#6a3f2e',
    'outfit.accentColor': '#c08a4a',
    'outfit.fit': 0.25,
  },
  willow: {
    'frame.basis': 'procedural',
    'frame.height': 1.82,
    'frame.legLength': 1.06,
    'body.muscle': 0.2,
    'body.fat': 0.28,
    'body.shoulderWidth': 0.88,
    'body.chestWidth': 0.9,
    'body.chestDepth': 0.9,
    'body.waistWidth': 0.86,
    'body.hipWidth': 0.98,
    'body.armGirth': 0.92,
    'body.legGirth': 0.94,
    'body.neckGirth': 0.92,
    'body.shoulderSlope': 0.68,
    'head.width': 0.96,
    'head.depth': 0.98,
    'head.jawWidth': 0.92,
    'head.chin': 0.92,
    'head.cheekbones': 0.7,
    'style.skinTone': '#e2b08a',
    'style.hairColor': '#6c4a2e',
    'style.eyeColor': '#5b7b62',
    'style.hairStyle': 'long',
    'style.hairVolume': 0.62,
    'outfit.top': 'tee',
    'outfit.topColor': '#6b5a7c',
    'outfit.bottom': 'jeans',
    'outfit.bottomColor': '#2c2b2e',
    'outfit.shoes': 'sneakers',
    'outfit.shoeColor': '#ece7dd',
    'outfit.accentColor': '#c08a4a',
    'outfit.fit': 0.8,
  },
};

/** Test-only param fixtures for low-level procedural/HM08 engine tests. */
export function legacyFixture(id: LegacyFixtureId): HumanParams {
  return clampParams({ ...DEFAULT_PARAMS, ...FIXTURES[id] });
}
