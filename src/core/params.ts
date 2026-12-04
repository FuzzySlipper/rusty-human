/**
 * The single source of truth for everything the modeler can change.
 *
 * Every handle the library exposes has an entry here: a stable dotted id, a human
 * label, a range, a description of the geometry it drives, and (for the important
 * proportions) a 3D drag handle. The studio builds its inspector directly from
 * this list, and tests assert that it covers every field of `HumanParams`.
 */

export type { Side } from './rig/bones';

export type ParamGroupId = 'frame' | 'body' | 'head' | 'style' | 'outfit';

export type HairStyle =
  | 'buzz'
  | 'crop'
  | 'bob'
  | 'long'
  | 'ponytail'
  | 'bun'
  | 'curly'
  | 'mohawk'
  | 'bald';

export type TopStyle = 'tee' | 'longsleeve' | 'tank' | 'none';
export type BottomStyle = 'jeans' | 'shorts' | 'none';
export type ShoeStyle = 'sneakers' | 'boots' | 'barefoot';
export const NEUTRAL_BUST_VOLUME = 0.18;
export type FacialHair = 'none' | 'stubble' | 'moustache' | 'beard';

/** Anchors the studio can project to the screen and attach drag handles to. */
export type LandmarkId =
  | 'crown'
  | 'head.center'
  | 'head.L'
  | 'head.R'
  | 'jaw.L'
  | 'jaw.R'
  | 'eye.L'
  | 'eye.R'
  | 'nose.tip'
  | 'neck'
  | 'shoulder.L'
  | 'shoulder.R'
  | 'chest.front'
  | 'waist.L'
  | 'waist.R'
  | 'hip.L'
  | 'hip.R'
  | 'belly.front'
  | 'bicep.L'
  | 'bicep.R'
  | 'forearm.L'
  | 'forearm.R'
  | 'thigh.L'
  | 'thigh.R'
  | 'knee.L'
  | 'knee.R'
  | 'wrist.L'
  | 'wrist.R'
  | 'hand.L'
  | 'hand.R'
  | 'calf.L'
  | 'calf.R'
  | 'ankle.L'
  | 'ankle.R'
  | 'heel.L'
  | 'heel.R'
  | 'toe.L'
  | 'toe.R';

export interface HumanParams {
  'frame.basis': 'procedural' | 'hm08';
  'frame.height': number;
  'frame.headSize': number;
  'frame.legLength': number;
  'frame.torsoLength': number;
  'frame.armLength': number;

  'body.muscle': number;
  'body.heroicMuscle': number;
  'body.hourglass': number;
  'body.fat': number;
  'body.shoulderWidth': number;
  'body.chestWidth': number;
  'body.chestDepth': number;
  'body.chestShape': number;
  'body.waistWidth': number;
  'body.hipWidth': number;
  'body.belly': number;
  'body.glutes': number;
  'body.armGirth': number;
  'body.legGirth': number;
  'body.neckGirth': number;
  'body.shoulderSlope': number;

  'head.width': number;
  'head.height': number;
  'head.depth': number;
  'head.jawWidth': number;
  'head.chin': number;
  'head.cheekbones': number;
  'head.brow': number;
  'head.noseWidth': number;
  'head.noseLength': number;
  'head.noseTip': number;
  'head.eyeSize': number;
  'head.eyeSpacing': number;
  'head.eyeTilt': number;
  'head.mouthWidth': number;
  'head.lipThickness': number;
  'head.earSize': number;

  'style.skinTone': string;
  'style.hairColor': string;
  'style.eyeColor': string;
  'style.hairStyle': HairStyle;
  'style.hairVolume': number;
  'style.facialHair': FacialHair;

  'outfit.top': TopStyle;
  'outfit.topColor': string;
  'outfit.bottom': BottomStyle;
  'outfit.bottomColor': string;
  'outfit.shoes': ShoeStyle;
  'outfit.bootHeight': number;
  'outfit.bootCuffHeight': number;
  'outfit.bootFlare': number;
  'outfit.shoeColor': string;
  'outfit.accentColor': string;
  'outfit.fit': number;
}

export type ParamId = keyof HumanParams;
export type ParamValue = HumanParams[ParamId];

export interface ParamGroup {
  id: ParamGroupId;
  label: string;
  /** One line shown in the inspector header. */
  hint: string;
  color: string;
}

export const PARAM_GROUPS: readonly ParamGroup[] = [
  { id: 'frame', label: 'Frame', hint: 'Overall scale and limb-to-torso ratios.', color: '#e0b374' },
  { id: 'body', label: 'Body', hint: 'Mass, muscle and silhouette.', color: '#d9896a' },
  { id: 'head', label: 'Head & Face', hint: 'Skull, jaw and feature placement.', color: '#b49bdc' },
  { id: 'style', label: 'Skin & Hair', hint: 'Surface color and hair silhouette.', color: '#79c8b4' },
  { id: 'outfit', label: 'Outfit', hint: 'Garment cut, color and footwear.', color: '#7fa8d9' },
] as const;

export interface HandleSpec {
  landmark: LandmarkId;
  /** World axis the pointer delta is projected onto. */
  axis: 'x' | 'y' | 'z';
  /** Parameter units per world unit dragged. */
  gain: number;
}

interface ParamBase {
  id: ParamId;
  label: string;
  group: ParamGroupId;
  section: string;
  description: string;
  affects: string;
  handle?: HandleSpec;
  /** Advanced controls are collapsed behind a disclosure in the studio. */
  advanced?: boolean;
}

export interface RangeParam extends ParamBase {
  kind: 'range';
  default: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  display?: 'number' | 'percent' | 'meters' | 'degrees';
}

export interface ColorParam extends ParamBase {
  kind: 'color';
  default: string;
  swatches: readonly string[];
}

export interface EnumParam extends ParamBase {
  kind: 'enum';
  default: string;
  options: readonly { value: string; label: string }[];
}

export type ParamDef = RangeParam | ColorParam | EnumParam;

const n = (
  id: ParamId,
  label: string,
  group: ParamGroupId,
  section: string,
  def: number,
  min: number,
  max: number,
  step: number,
  description: string,
  affects: string,
  extra: Partial<RangeParam> = {},
): RangeParam => ({
  id, label, group, section, kind: 'range', default: def, min, max, step, description, affects, ...extra,
});

export const PARAMS: readonly ParamDef[] = [
  {
    kind: 'enum', id: 'frame.basis', label: 'Anatomical basis', group: 'frame', section: 'Stature',
    default: 'procedural', options: [{ value: 'procedural', label: 'Original blockout' }, { value: 'hm08', label: 'Measured HM08' }],
    description: 'Rest landmarks and surface sections used to construct this figure.',
    affects: 'Skeleton fitting, torso, head and limb contours.',
  },
  // ── Frame ──────────────────────────────────────────────────────────────────
  n('frame.height', 'Height', 'frame', 'Stature', 1.78, 1.45, 2.05, 0.005,
    'Floor-to-crown height of the finished figure, in metres.',
    'Every landmark, bone and garment. The model is rebuilt in proportion, not scaled.',
    {
      unit: 'm', display: 'meters',
      handle: { landmark: 'crown', axis: 'y', gain: 1 },
    }),
  n('frame.headSize', 'Head size', 'frame', 'Proportions', 1, 0.86, 1.14, 0.005,
    'Head-to-body ratio. Larger values read younger or more stylized.',
    'Skull, face, hair, eyes and the head-to-shoulder relationship.',
    { display: 'percent' }),
  n('frame.legLength', 'Leg length', 'frame', 'Proportions', 1, 0.88, 1.12, 0.005,
    'Inseam as a share of total height.',
    'Hip, knee and ankle height; torso compression follows automatically.',
    {
      display: 'percent',
      handle: { landmark: 'knee.L', axis: 'y', gain: 0.7 },
    }),
  n('frame.torsoLength', 'Torso length', 'frame', 'Proportions', 1, 0.9, 1.1, 0.005,
    'Raises or lowers the shoulder line relative to the hips.',
    'Chest, waist, shoulder and arm-root height.',
    { display: 'percent' }),
  n('frame.armLength', 'Arm length', 'frame', 'Proportions', 1, 0.88, 1.12, 0.005,
    'Upper arm and forearm length together.',
    'Elbow, wrist and finger root placement.',
    { display: 'percent' }),

  // ── Body ───────────────────────────────────────────────────────────────────
  n('body.muscle', 'Muscle', 'body', 'Shape', 0.42, 0, 1, 0.01,
    'Global muscle volume. Shapes the shoulders, arms, chest, glutes and calves.',
    'Deltoid caps, bicep and forearm swells, pectorals, lats, glutes and calves.',
    {
      display: 'percent',
      handle: { landmark: 'bicep.L', axis: 'x', gain: 1.35 },
    }),
  n('body.heroicMuscle', 'Heroic musculature', 'body', 'Shape', 0, 0, 1, 0.01,
    'Builds a V-taper with rounded shoulders, upper arms and a fuller upper chest.',
    'Clavicle span, deltoids, biceps, triceps, pectorals, lats and thigh volume.',
    { display: 'percent' }),
  n('body.hourglass', 'Hourglass', 'body', 'Shape', 0, 0, 1, 0.01,
    'Shapes a narrower waist between a fuller bust and wider hips.',
    'Paired bust contours, waist, pelvis, glutes and upper thighs.',
    { display: 'percent' }),
  n('body.chestShape', 'Bust volume', 'body', 'Shape', NEUTRAL_BUST_VOLUME, 0, 1, 0.01,
    'Adjusts breast fullness from a shallow chest through to a pronounced heroic profile.',
    'Paired breast volume, upper slope, lower curve and fitted clothing.',
    { display: 'percent' }),
  n('body.fat', 'Body fat', 'body', 'Shape', 0.3, 0, 1, 0.01,
    'Soft tissue volume layered over the muscle frame.',
    'Waist, belly, hips, upper arms, thighs and face fullness.',
    { display: 'percent' }),
  n('body.shoulderWidth', 'Shoulder width', 'body', 'Torso', 1, 0.82, 1.18, 0.005,
    'Biacromial width — the distance between the two shoulder joints.',
    'Shoulder joints, clavicles, deltoid roots and arm spacing.',
    {
      display: 'percent',
      handle: { landmark: 'shoulder.L', axis: 'x', gain: 1.8 },
    }),
  n('body.chestWidth', 'Chest width', 'body', 'Torso', 1, 0.85, 1.15, 0.005,
    'Ribcage width below the armpits.',
    'Ribcage rings, armpit position and shirt fit.',
    { display: 'percent' }),
  n('body.chestDepth', 'Chest depth', 'body', 'Torso', 1, 0.85, 1.15, 0.005,
    'Front-to-back ribcage depth.',
    'Sternum projection, back arc and side silhouette.',
    {
      display: 'percent',
      handle: { landmark: 'chest.front', axis: 'z', gain: 1.8 },
    }),
  n('body.waistWidth', 'Waist width', 'body', 'Torso', 1, 0.82, 1.18, 0.005,
    'Narrowest point between ribcage and hips.',
    'Waist ring and the shirt/pants transition.',
    {
      display: 'percent',
      handle: { landmark: 'waist.L', axis: 'x', gain: 1.8 },
    }),
  n('body.hipWidth', 'Hip width', 'body', 'Torso', 1, 0.85, 1.15, 0.005,
    'Width across the greater trochanters.',
    'Pelvis rings, leg root spacing, glute mass and trouser fit.',
    {
      display: 'percent',
      handle: { landmark: 'hip.L', axis: 'x', gain: 1.8 },
    }),
  n('body.belly', 'Belly', 'body', 'Torso', 0.2, 0, 1, 0.01,
    'Forward softness below the navel.',
    'Lower-abdomen arc and how the waistband sits.',
    {
      display: 'percent',
      handle: { landmark: 'belly.front', axis: 'z', gain: 1.5 },
    }),
  n('body.glutes', 'Glutes', 'body', 'Torso', 0.45, 0, 1, 0.01,
    'Backward mass at the pelvis.',
    'Rear pelvis rings and trouser seat.',
    { display: 'percent' }),
  n('body.armGirth', 'Arm girth', 'body', 'Limbs', 1, 0.85, 1.15, 0.005,
    'Thickness of the upper arm and forearm.',
    'Deltoid taper, elbow and wrist radius.',
    {
      display: 'percent',
      handle: { landmark: 'forearm.L', axis: 'x', gain: 1.65 },
    }),
  n('body.legGirth', 'Leg girth', 'body', 'Limbs', 1, 0.85, 1.15, 0.005,
    'Thickness of the thigh and calf.',
    'Thigh and calf radii and trouser drape.',
    {
      display: 'percent',
      handle: { landmark: 'thigh.L', axis: 'x', gain: 1.65 },
    }),
  n('body.neckGirth', 'Neck girth', 'body', 'Limbs', 1, 0.85, 1.15, 0.005,
    'Neck thickness where it meets the skull.',
    'Neck loft, collar opening and head-to-torso transition.',
    { display: 'percent' }),
  n('body.shoulderSlope', 'Shoulder slope', 'body', 'Torso', 0.5, 0, 1, 0.01,
    'Square shoulders at zero, sloping trapezius at one.',
    'Clavicle line, trapezius ramp and the shirt shoulder seam.',
    { display: 'percent' }),

  // ── Head ───────────────────────────────────────────────────────────────────
  n('head.width', 'Head width', 'head', 'Skull', 1, 0.9, 1.1, 0.005,
    'Bitemporal width of the skull.',
    'Cranium, temples, eye spacing and hair cap.',
    {
      display: 'percent',
      handle: { landmark: 'head.L', axis: 'x', gain: 1.5 },
    }),
  n('head.height', 'Head height', 'head', 'Skull', 1, 0.92, 1.08, 0.005,
    'Crown-to-chin height.',
    'Every facial landmark, ear position and hairline.',
    { display: 'percent' }),
  n('head.depth', 'Head depth', 'head', 'Skull', 1, 0.9, 1.1, 0.005,
    'Occiput-to-face-plane depth.',
    'Cranium, brow, jaw angle and profile.',
    { display: 'percent' }),
  n('head.jawWidth', 'Jaw width', 'head', 'Skull', 1, 0.85, 1.15, 0.005,
    'Width of the mandible at the gonial angle.',
    'Jawline, chin transition and lower-face silhouette.',
    {
      display: 'percent',
      handle: { landmark: 'jaw.L', axis: 'x', gain: 1.8 },
    }),
  n('head.chin', 'Chin projection', 'head', 'Skull', 1, 0.8, 1.2, 0.005,
    'Forward projection and height of the chin.',
    'Lower face profile, lip support and beard coverage.',
    { display: 'percent' }),
  n('head.cheekbones', 'Cheekbones', 'head', 'Skull', 0.45, 0, 1, 0.01,
    'Zygomatic width and definition.',
    'Cheek highlight, eye support and midface width.',
    { display: 'percent' }),
  n('head.brow', 'Brow ridge', 'head', 'Features', 0.4, 0, 1, 0.01,
    'Forward projection of the brow ridge.',
    'Forehead profile, eye shadow and brow strip.',
    { display: 'percent' }),
  n('head.noseWidth', 'Nose width', 'head', 'Features', 1, 0.8, 1.2, 0.005,
    'Width across the nostril wings.',
    'Nose base, tip and nostril placement.',
    { display: 'percent' }),
  n('head.noseLength', 'Nose length', 'head', 'Features', 1, 0.85, 1.15, 0.005,
    'Bridge length from brow to tip.',
    'Nose profile and the vertical position of the tip.',
    {
      display: 'percent',
      handle: { landmark: 'nose.tip', axis: 'y', gain: 2.4 },
    }),
  n('head.noseTip', 'Nose tip', 'head', 'Features', 0.5, 0, 1, 0.01,
    'Tip projection and roundness.',
    'Bridge slope, tip volume and nostril opening.',
    { display: 'percent' }),
  n('head.eyeSize', 'Eye size', 'head', 'Features', 1, 0.85, 1.15, 0.005,
    'Scale of the eyeball and iris.',
    'Eye opening, lid coverage and the overall expression.',
    { display: 'percent' }),
  n('head.eyeSpacing', 'Eye spacing', 'head', 'Features', 1, 0.9, 1.1, 0.005,
    'Distance between the pupils.',
    'Eye placement, inner brow gap and nose bridge width.',
    {
      display: 'percent',
      handle: { landmark: 'eye.L', axis: 'x', gain: 2.2 },
    }),
  n('head.eyeTilt', 'Eye tilt', 'head', 'Features', 0, -10, 10, 0.5,
    'Outer-corner elevation, in degrees.',
    'Eyelid arc, brow angle and expression.',
    { unit: '°', display: 'degrees' }),
  n('head.mouthWidth', 'Mouth width', 'head', 'Features', 1, 0.85, 1.15, 0.005,
    'Corner-to-corner width of the mouth.',
    'Lip curves, philtrum width and smile read.',
    { display: 'percent' }),
  n('head.lipThickness', 'Lip thickness', 'head', 'Features', 1, 0.7, 1.3, 0.005,
    'Combined volume of the upper and lower lips.',
    'Lip loft and mouth shadow.',
    { display: 'percent' }),
  n('head.earSize', 'Ear size', 'head', 'Features', 1, 0.8, 1.2, 0.005,
    'Scales the ear around its attachment to the scalp.',
    'Outer rim, inner folds, bowl and earlobe.',
    { display: 'percent' }),

  // ── Skin & hair ────────────────────────────────────────────────────────────
  {
    kind: 'color', id: 'style.skinTone', label: 'Skin tone', group: 'style', section: 'Skin',
    default: '#c58e67',
    description: 'Base albedo for skin. Lips, shadow tint and stubble are mixed from it.',
    affects: 'Skin material, lips, nails, eyelid edges and facial-hair tint.',
    swatches: ['#f1c9a5', '#e2b08a', '#c58e67', '#a96b47', '#82502f', '#5f3a25', '#3f2a1e'],
  },
  {
    kind: 'color', id: 'style.hairColor', label: 'Hair color', group: 'style', section: 'Hair',
    default: '#3a2a22',
    description: 'Hair and brow base color.',
    affects: 'Hair geometry, brows and facial-hair tint.',
    swatches: ['#1c1713', '#3a2a22', '#6c4a2e', '#a8773d', '#c9a86a', '#8b8c8f', '#d9d3c6', '#7d2f2b'],
  },
  {
    kind: 'color', id: 'style.eyeColor', label: 'Eye color', group: 'style', section: 'Skin',
    default: '#6a4b34',
    description: 'Iris albedo.',
    affects: 'Iris discs only.',
    swatches: ['#4d3626', '#6a4b34', '#94712f', '#5b7b62', '#47708d', '#6e7f88', '#3a3b40'],
  },
  {
    kind: 'enum', id: 'style.hairStyle', label: 'Hair style', group: 'style', section: 'Hair',
    default: 'crop',
    description: 'Hair silhouette template. All styles are generated from the same skull cap.',
    affects: 'Cap coverage, fringe, length, ponytail/bun volumes and the nape line.',
    options: [
      { value: 'buzz', label: 'Buzz' },
      { value: 'crop', label: 'Crop' },
      { value: 'bob', label: 'Bob' },
      { value: 'long', label: 'Long' },
      { value: 'ponytail', label: 'Ponytail' },
      { value: 'bun', label: 'Bun' },
      { value: 'curly', label: 'Curly' },
      { value: 'mohawk', label: 'Mohawk' },
      { value: 'bald', label: 'Bald' },
    ],
  },
  n('style.hairVolume', 'Hair volume', 'style', 'Hair', 0.5, 0, 1, 0.01,
    'Lift of the hair mass away from the skull.',
    'Cap offset, fringe thickness, ponytail girth and bun size.',
    { display: 'percent' }),
  {
    kind: 'enum', id: 'style.facialHair', label: 'Facial hair', group: 'style', section: 'Hair',
    default: 'none',
    description: 'Tint and geometry for facial hair. Stubble is a surface tint, not a texture map.',
    affects: 'Jaw tint, moustache and beard silhouettes.',
    options: [
      { value: 'none', label: 'Clean' },
      { value: 'stubble', label: 'Stubble' },
      { value: 'moustache', label: 'Moustache' },
      { value: 'beard', label: 'Beard' },
    ],
  },

  // ── Outfit ─────────────────────────────────────────────────────────────────
  {
    kind: 'enum', id: 'outfit.top', label: 'Top', group: 'outfit', section: 'Top',
    default: 'tee',
    description: 'Upper-body garment. Every garment is a shell generated around the body loft.',
    affects: 'Torso shell, sleeves, neckline and cuff.',
    options: [
      { value: 'tee', label: 'T-shirt' },
      { value: 'longsleeve', label: 'Long sleeve' },
      { value: 'tank', label: 'Tank' },
      { value: 'none', label: 'None' },
    ],
  },
  {
    kind: 'color', id: 'outfit.topColor', label: 'Top color', group: 'outfit', section: 'Top',
    default: '#46566a',
    description: 'Main fabric color.',
    affects: 'The shirt shell and sleeve tubes.',
    swatches: ['#e8e1d2', '#c3c8cb', '#46566a', '#315a56', '#7a3630', '#c4923f', '#2c2b2e', '#6b5a7c'],
  },
  {
    kind: 'enum', id: 'outfit.bottom', label: 'Bottom', group: 'outfit', section: 'Bottom',
    default: 'jeans',
    description: 'Lower-body garment. Jeans run to the ankle, shorts to the knee.',
    affects: 'Pelvis shell, leg tubes, waistband and hem.',
    options: [
      { value: 'jeans', label: 'Jeans' },
      { value: 'shorts', label: 'Shorts' },
      { value: 'none', label: 'None' },
    ],
  },
  {
    kind: 'color', id: 'outfit.bottomColor', label: 'Bottom color', group: 'outfit', section: 'Bottom',
    default: '#33414f',
    description: 'Main trouser fabric color.',
    affects: 'Pelvis and leg shells, waistband shading.',
    swatches: ['#33414f', '#202a36', '#6b6558', '#3f4a33', '#72503b', '#2c2b2e', '#a99f8c'],
  },
  {
    kind: 'enum', id: 'outfit.shoes', label: 'Footwear', group: 'outfit', section: 'Footwear',
    default: 'sneakers',
    description: 'Footwear silhouette. Barefoot shows the modeled toes.',
    affects: 'Shoe upper, sole, cuff height and toe box.',
    options: [
      { value: 'sneakers', label: 'Sneakers' },
      { value: 'boots', label: 'Boots' },
      { value: 'barefoot', label: 'Barefoot' },
    ],
  },
  {
    kind: 'color', id: 'outfit.shoeColor', label: 'Shoe color', group: 'outfit', section: 'Footwear',
    default: '#d6d0c4',
    description: 'Upper and sole base color.',
    affects: 'Shoe shell and toe cap.',
    swatches: ['#d6d0c4', '#ece7dd', '#2c2b2e', '#6a3f2e', '#4d5a48', '#b35a3f'],
  },
  {
    kind: 'color', id: 'outfit.accentColor', label: 'Accent color', group: 'outfit', section: 'Footwear',
    default: '#c08a4a',
    description: 'Sole stripe, lace band and cuff accent.',
    affects: 'Shoe sole, laces and the trouser waistband stitch.',
    swatches: ['#c08a4a', '#e8e1d2', '#2c2b2e', '#5d8a84', '#a94a3c'],
  },
  n('outfit.bootHeight', 'Boot shaft height', 'outfit', 'Footwear', 1, 0.55, 1.22, 0.01,
    'Sets the height of a riding boot above the ankle.', 'Boot shaft and folded cuff.', { display: 'percent' }),
  n('outfit.bootCuffHeight', 'Folded cuff height', 'outfit', 'Footwear', 0.18, 0, 0.38, 0.01,
    'Length of the turned-down leather band as a fraction of the shaft.', 'Boot cuff and lower folded edge.', { display: 'percent' }),
  n('outfit.bootFlare', 'Boot cuff flare', 'outfit', 'Footwear', 0.20, 0, 0.55, 0.01,
    'Extra radius at the hanging edge of the cuff.', 'Front and side boot profile.', { display: 'percent' }),
  n('outfit.fit', 'Garment fit', 'outfit', 'Top', 0.55, 0, 1, 0.01,
    'Loose drape at zero, close fit at one.',
    'Cloth offset from skin, sleeve and trouser girth.',
    { display: 'percent' }),
] as const;

/** Convenience lookup used by the engine and by consumers building their own UI. */
export const PARAM_BY_ID: ReadonlyMap<ParamId, ParamDef> = new Map(
  PARAMS.map((param) => [param.id, param]),
);

export function paramsInGroup(group: ParamGroupId): ParamDef[] {
  return PARAMS.filter((param) => param.group === group);
}

export const DEFAULT_PARAMS: HumanParams = Object.fromEntries(
  PARAMS.map((param) => [param.id, param.default]),
) as unknown as HumanParams;

export function createDefaultParams(): HumanParams {
  return { ...DEFAULT_PARAMS };
}

/** Typed shallow merge that also guards unknown ids at runtime. */
export function mergeParams(base: HumanParams, patch: Partial<HumanParams>): HumanParams {
  const next = { ...base };
  for (const [id, value] of Object.entries(patch)) {
    if (!PARAM_BY_ID.has(id as ParamId)) {
      throw new Error(`Unknown human parameter "${id}". See PARAMS for the full handle list.`);
    }
    (next as Record<string, unknown>)[id] = value;
  }
  return next;
}

/** Clamp a range parameter to its declared bounds. */
export function coerceParam(id: ParamId, value: unknown): ParamValue {
  const def = PARAM_BY_ID.get(id);
  if (!def) throw new Error(`Unknown human parameter "${id}".`);
  if (def.kind === 'range') {
    const numeric = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(numeric)) return def.default;
    return Math.min(def.max, Math.max(def.min, numeric));
  }
  if (def.kind === 'color') {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : def.default;
  }
  const allowed = def.options.some((option) => option.value === value);
  return allowed ? (value as string) : def.default;
}

export function clampParams(params: HumanParams): HumanParams {
  const next = { ...params };
  for (const param of PARAMS) {
    (next as Record<string, ParamValue>)[param.id] = coerceParam(param.id, next[param.id]);
  }
  return next;
}

/** These colours are entirely material-driven. Skin and hair colours can also
 * drive baked vertex tints, so those edits go through surface construction. */
export const MATERIAL_ONLY_PARAMS: ReadonlySet<ParamId> = new Set<ParamId>([
  'style.eyeColor', 'outfit.topColor', 'outfit.bottomColor', 'outfit.shoeColor', 'outfit.accentColor',
]);

/** Report bad document fields together so an imported preset cannot silently
 * turn into a different body as a result of a misspelling or a fallback. */
export function parameterIssues(patch: unknown): string[] {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return ['params must be an object'];
  const issues: string[] = [];
  for (const [id, value] of Object.entries(patch)) {
    const def = PARAM_BY_ID.get(id as ParamId);
    if (!def) issues.push(`${id}: unknown parameter`);
    else if (def.kind === 'range' && (typeof value !== 'number' || !Number.isFinite(value) || value < def.min || value > def.max)) {
      issues.push(`${id}: expected a number from ${def.min} to ${def.max}`);
    } else if (def.kind === 'color' && (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))) {
      issues.push(`${id}: expected #RRGGBB`);
    } else if (def.kind === 'enum' && !def.options.some(option => option.value === value)) {
      issues.push(`${id}: expected ${def.options.map(option => option.value).join(', ')}`);
    }
  }
  return issues;
}

export function resolveParams(base: HumanParams, patch: Partial<HumanParams>): HumanParams {
  const issues = parameterIssues(patch);
  if (issues.length) throw new Error(issues.join('\n'));
  return { ...base, ...patch };
}
