import type { HumanParams, ParamId } from './params';
import { clampParams, createDefaultParams, DEFAULT_PARAMS, PARAMS } from './params';

export interface HumanPreset {
  id: string;
  name: string;
  tagline: string;
  /** Short human-readable shape summary shown on the preset card. */
  notes: string;
  params: Partial<HumanParams>;
}

const preset = (
  id: string,
  name: string,
  tagline: string,
  notes: string,
  params: Partial<HumanParams>,
): HumanPreset => ({ id, name, tagline, notes, params });

const BARE_OUTFIT: Partial<HumanParams> = {
  'outfit.top': 'none',
  'outfit.bottom': 'none',
  'outfit.shoes': 'barefoot',
  'outfit.belt': 'none',
};

export const PRESETS: readonly HumanPreset[] = [
  preset('mpfb-neutral', 'MPFB Neutral', '13,380-vert MPFB2 morph kernel + 123-bone rig', '1.76 m · canonical UVs · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.76, 'body.archetype': 'neutral', 'body.gender': 0.5, 'body.age': 0.5, 'body.muscle': 0.45,
    'body.fat': 0.38, 'body.proportions': 0.6, 'body.chestShape': 0.25, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-warrior', 'MPFB Heroic Warrior', 'Conan barbarian calibrated from m_warrior', '1.90 m · hyper-muscular · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.90, 'body.archetype': 'heroic-warrior', 'body.gender': 1.0, 'body.age': 0.55,
    'body.muscle': 1.0, 'body.fat': 0.30, 'body.proportions': 0.90, 'body.heroicMuscle': 0.85, 'body.shoulderWidth': 1.06,
    'body.chestDepth': 1.08, 'body.armGirth': 1.08, 'body.legGirth': 1.06, 'body.waistWidth': 0.96, 'body.neckGirth': 1.08,
    'head.jawWidth': 1.08, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-innkeeper', 'MPFB Stout Innkeeper', 'Barrel-chested heavy belly calibrated from m_innkeeper', '1.74 m · stout belly · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.74, 'body.archetype': 'stout-innkeeper', 'body.gender': 1.0, 'body.age': 0.66,
    'body.muscle': 0.48, 'body.fat': 0.92, 'body.proportions': 0.30, 'body.belly': 0.72, 'body.waistWidth': 1.12,
    'body.chestDepth': 1.08, 'body.neckGirth': 1.10, 'head.jawWidth': 1.08, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-soldier', 'MPFB Soldier', 'Sturdy athletic RPG infantry calibrated from m_soldier', '1.80 m · athletic male · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.80, 'body.archetype': 'soldier', 'body.gender': 1.0, 'body.age': 0.52,
    'body.muscle': 0.68, 'body.fat': 0.34, 'body.proportions': 0.65, 'body.heroicMuscle': 0.25, 'body.shoulderWidth': 1.03,
    'head.jawWidth': 1.04, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-dancer', 'MPFB Heroic Dancer', 'Natural curvy athletic build calibrated from f_dancer_full', '1.74 m · natural heavy bust · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.74, 'body.archetype': 'heroic-dancer', 'body.gender': 0.0, 'body.age': 0.48,
    'body.muscle': 0.52, 'body.fat': 0.38, 'body.proportions': 0.80, 'body.hourglass': 0.30, 'body.chestShape': 0.92,
    'body.hipWidth': 1.02, 'body.legGirth': 1.04, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-fae', 'MPFB Heroic Fae', 'Dramatic lifted fantasy hourglass calibrated from f_fae', '1.76 m · stylized hourglass · pointed ears', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.76, 'body.archetype': 'heroic-fae', 'body.gender': 0.0, 'body.age': 0.44,
    'body.muscle': 0.36, 'body.fat': 0.28, 'body.proportions': 1.0, 'body.hourglass': 0.62, 'body.chestShape': 0.88,
    'body.waistWidth': 0.92, 'body.hipWidth': 1.05, 'head.earPointed': 0.95, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-rogue', 'MPFB Agile Rogue', 'Sleek lean RPG heroine calibrated from f_rogue', '1.68 m · agile athletic · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.68, 'body.archetype': 'agile-rogue', 'body.gender': 0.0, 'body.age': 0.45,
    'body.muscle': 0.48, 'body.fat': 0.18, 'body.proportions': 0.88, 'body.hourglass': 0.22, 'body.chestShape': 0.64,
    'body.waistWidth': 0.95, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-elder', 'MPFB Elder', 'Weathered older adult on the MPFB2 age macro axis', '1.72 m · elder · 123 bones', {
    ...BARE_OUTFIT,
    'frame.basis': 'mpfb', 'frame.height': 1.72, 'body.archetype': 'neutral', 'body.gender': 0.85, 'body.age': 0.92, 'body.muscle': 0.35,
    'body.fat': 0.38, 'body.proportions': 0.5, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('mpfb-paladin', 'MPFB Warrior (Clothed)', 'Heroic Warrior in belted tunic, trousers, riding boots & long cloak', '1.90 m · full outfit · 123 bones', {
    'frame.basis': 'mpfb', 'frame.height': 1.90, 'body.archetype': 'heroic-warrior', 'body.gender': 1.0, 'body.age': 0.55,
    'body.muscle': 1.0, 'body.fat': 0.30, 'body.proportions': 0.90, 'body.heroicMuscle': 0.85, 'body.shoulderWidth': 1.06,
    'body.chestDepth': 1.08, 'body.armGirth': 1.08, 'body.legGirth': 1.06, 'body.waistWidth': 0.96, 'body.neckGirth': 1.08,
    'head.jawWidth': 1.08, 'style.hairStyle': 'crop', 'style.hairColor': '#4a3324', 'style.facialHair': 'beard',
    'outfit.top': 'tunic', 'outfit.topColor': '#3f4f61', 'outfit.bottom': 'trousers', 'outfit.bottomColor': '#262930',
    'outfit.belt': 'cinched', 'outfit.accentColor': '#8f673b', 'outfit.cloak': 'long', 'outfit.cloakColor': '#6b2a2a',
    'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#3b291e', 'outfit.bootHeight': 0.95, 'outfit.bootCuffHeight': 0.20, 'outfit.bootFlare': 0.22,
    'outfit.fit': 0.45,
  }),
  preset('mpfb-mage', 'MPFB Fae Mage (Clothed)', 'Heroic Fae in flowing long robe, cloth sash, short cape & boots', '1.76 m · robe + sash + cape · pointed ears', {
    'frame.basis': 'mpfb', 'frame.height': 1.76, 'body.archetype': 'heroic-fae', 'body.gender': 0.0, 'body.age': 0.44,
    'body.muscle': 0.36, 'body.fat': 0.28, 'body.proportions': 1.0, 'body.hourglass': 0.62, 'body.chestShape': 0.88,
    'body.nippleProjection': 0.08,
    'body.waistWidth': 0.92, 'body.hipWidth': 1.05, 'head.earPointed': 0.95, 'style.hairStyle': 'half-up', 'style.hairBangs': 'curtain', 'style.hairColor': '#d6cbb8', 'style.facialHair': 'none',
    'outfit.top': 'robe', 'outfit.topColor': '#4c3e66', 'outfit.bottom': 'none', 'outfit.belt': 'sash', 'outfit.accentColor': '#b9924c',
    'outfit.cloak': 'short', 'outfit.cloakColor': '#2b3d34', 'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#312529',
    'outfit.bootHeight': 0.72, 'outfit.bootCuffHeight': 0.0, 'outfit.bootFlare': 0.08, 'outfit.fit': 0.40,
  }),
  preset('mpfb-crusader', 'MPFB Soldier Crusader', 'Soldier in long-sleeved shirt, open-sided heraldic tabard, trousers & tall boots', '1.80 m · shirt + tabard + trousers', {
    'frame.basis': 'mpfb', 'frame.height': 1.80, 'body.archetype': 'soldier', 'body.gender': 1.0, 'body.age': 0.52,
    'body.muscle': 0.68, 'body.fat': 0.34, 'body.proportions': 0.65, 'body.heroicMuscle': 0.25, 'body.shoulderWidth': 1.03,
    'head.jawWidth': 1.04, 'style.hairStyle': 'crop', 'style.hairColor': '#2e241d', 'style.facialHair': 'stubble',
    'outfit.top': 'shirt', 'outfit.topColor': '#d8d0c0', 'outfit.bottom': 'trousers', 'outfit.bottomColor': '#2d323a',
    'outfit.belt': 'cinched', 'outfit.accentColor': '#5c3c24', 'outfit.cloak': 'tabard', 'outfit.cloakColor': '#2d4768',
    'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#2e221b', 'outfit.bootHeight': 1.05, 'outfit.bootCuffHeight': 0.22, 'outfit.bootFlare': 0.20,
    'outfit.fit': 0.50,
  }),
  preset('mpfb-wayfarer', 'MPFB Rogue Wayfarer', 'Agile Rogue in sleeveless jerkin, cuffed breeches, riding boots & short cape', '1.68 m · jerkin + breeches + cape', {
    'frame.basis': 'mpfb', 'frame.height': 1.68, 'body.archetype': 'agile-rogue', 'body.gender': 0.0, 'body.age': 0.45,
    'body.muscle': 0.48, 'body.fat': 0.18, 'body.proportions': 0.88, 'body.hourglass': 0.22, 'body.chestShape': 0.64,
    'body.nippleProjection': 0.08,
    'body.waistWidth': 0.95, 'style.hairStyle': 'bob', 'style.hairColor': '#6c3a28', 'style.facialHair': 'none',
    'outfit.top': 'jerkin', 'outfit.topColor': '#3c4a3b', 'outfit.bottom': 'breeches', 'outfit.bottomColor': '#4a3c30',
    'outfit.belt': 'cinched', 'outfit.accentColor': '#8c6239', 'outfit.cloak': 'short', 'outfit.cloakColor': '#2a2b30',
    'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#36261d', 'outfit.bootHeight': 1.02, 'outfit.bootCuffHeight': 0.26, 'outfit.bootFlare': 0.28,
    'outfit.fit': 0.55,
  }),
  preset('mpfb-dancer-clad', 'MPFB Dancer (Jerkin & Skirt)', 'Heroic Dancer in fitted jerkin, flared A-line skirt, cloth sash & boots', '1.74 m · jerkin + skirt + sash', {
    'frame.basis': 'mpfb', 'frame.height': 1.74, 'body.archetype': 'heroic-dancer', 'body.gender': 0.0, 'body.age': 0.48,
    'body.muscle': 0.52, 'body.fat': 0.38, 'body.proportions': 0.80, 'body.hourglass': 0.30, 'body.chestShape': 0.92,
    'body.nippleProjection': 0.08,
    'body.hipWidth': 1.02, 'body.legGirth': 1.04, 'style.hairStyle': 'braid', 'style.hairBangs': 'wispy', 'style.hairColor': '#34231b', 'style.facialHair': 'none',
    'outfit.top': 'jerkin', 'outfit.topColor': '#7c3333', 'outfit.bottom': 'skirt', 'outfit.bottomColor': '#362e3d',
    'outfit.belt': 'sash', 'outfit.accentColor': '#c4984c', 'outfit.cloak': 'none',
    'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#3b2920', 'outfit.bootHeight': 0.85, 'outfit.bootCuffHeight': 0.16, 'outfit.bootFlare': 0.18,
    'outfit.fit': 0.48,
  }),
  preset('mpfb-knight', 'MPFB Knight (Full Plate)', 'Heroic Warrior in Track 2 steel plate armor layered over tunic, trousers, boots & cloak', '1.90 m · full steel plate · 123 bones', {
    'frame.basis': 'mpfb', 'frame.height': 1.90, 'body.archetype': 'heroic-warrior', 'body.gender': 1.0, 'body.age': 0.55,
    'body.muscle': 1.0, 'body.fat': 0.30, 'body.proportions': 0.90, 'body.heroicMuscle': 0.85, 'body.shoulderWidth': 1.06,
    'body.chestDepth': 1.08, 'body.armGirth': 1.08, 'body.legGirth': 1.06, 'body.waistWidth': 0.96, 'body.neckGirth': 1.08,
    'head.jawWidth': 1.08, 'style.hairStyle': 'crop', 'style.hairColor': '#3a2c22', 'style.facialHair': 'beard',
    'outfit.top': 'tunic', 'outfit.topColor': '#2e3c4d', 'outfit.bottom': 'trousers', 'outfit.bottomColor': '#22252b',
    'outfit.armor': 'plate', 'outfit.armorColor': '#9aa4b0', 'outfit.belt': 'cinched', 'outfit.accentColor': '#7a5630',
    'outfit.cloak': 'long', 'outfit.cloakColor': '#6b2323', 'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#2c2019',
    'outfit.bootHeight': 0.92, 'outfit.bootCuffHeight': 0.0, 'outfit.bootFlare': 0.08, 'outfit.fit': 0.50,
  }),
  preset('mpfb-valkyrie', 'MPFB Valkyrie (Gold Plate)', 'Heroic Dancer in burnished gold plate armor over fitted bodice, flared skirt & boots', '1.74 m · valkyrie plate · 123 bones', {
    'frame.basis': 'mpfb', 'frame.height': 1.74, 'body.archetype': 'heroic-dancer', 'body.gender': 0.0, 'body.age': 0.48,
    'body.muscle': 0.52, 'body.fat': 0.38, 'body.proportions': 0.80, 'body.hourglass': 0.30, 'body.chestShape': 0.92,
    'body.nippleProjection': 0.08,
    'body.hipWidth': 1.02, 'body.legGirth': 1.04, 'style.hairStyle': 'long', 'style.hairColor': '#c9a662', 'style.facialHair': 'none',
    'outfit.top': 'jerkin', 'outfit.topColor': '#6b2828', 'outfit.bottom': 'skirt', 'outfit.bottomColor': '#2f2938',
    'outfit.armor': 'plate', 'outfit.armorColor': '#b99752', 'outfit.belt': 'cinched', 'outfit.accentColor': '#6c4928',
    'outfit.cloak': 'short', 'outfit.cloakColor': '#5c2222', 'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#34241c',
    'outfit.bootHeight': 0.86, 'outfit.bootCuffHeight': 0.0, 'outfit.bootFlare': 0.08, 'outfit.fit': 0.50,
  }),
  preset('mpfb-merc', 'MPFB Scout Mercenary', 'Agile Rogue in Track 2 dark-iron scout pauldrons & bracers over jerkin, breeches & boots', '1.68 m · scout armor · 123 bones', {
    'frame.basis': 'mpfb', 'frame.height': 1.68, 'body.archetype': 'agile-rogue', 'body.gender': 0.0, 'body.age': 0.45,
    'body.muscle': 0.48, 'body.fat': 0.18, 'body.proportions': 0.88, 'body.hourglass': 0.22, 'body.chestShape': 0.64,
    'body.nippleProjection': 0.08,
    'body.waistWidth': 0.95, 'style.hairStyle': 'twin-braids', 'style.hairPart': 'center', 'style.hairColor': '#1f1a18', 'style.facialHair': 'none',
    'outfit.top': 'jerkin', 'outfit.topColor': '#344236', 'outfit.bottom': 'breeches', 'outfit.bottomColor': '#3d332a',
    'outfit.armor': 'scout', 'outfit.armorColor': '#4a4f57', 'outfit.belt': 'cinched', 'outfit.accentColor': '#7d5934',
    'outfit.cloak': 'short', 'outfit.cloakColor': '#26282e', 'outfit.shoes': 'riding-boots', 'outfit.shoeColor': '#2f221a',
    'outfit.bootHeight': 0.98, 'outfit.bootCuffHeight': 0.24, 'outfit.bootFlare': 0.24, 'outfit.fit': 0.55,
  }),
  preset('everyday', 'Everyday (legacy)', 'Legacy procedural blockout baseline', '1.78 m · legacy procedural', {
    'frame.basis': 'procedural',
  }),
  preset('measured-hm08', 'Measured HM08 (legacy)', 'Reconstructed from MakeHuman sections', '1.75 m · legacy HM08 sections', {
    'frame.basis': 'hm08', 'frame.height': 1.75, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('heroic-masculine', 'Heroic masculine (legacy)', 'Broad shoulders and a muscular V-taper', '1.86 m · legacy HM08', {
    'frame.basis': 'hm08', 'frame.height': 1.86, 'body.heroicMuscle': 1, 'body.muscle': 0.82, 'body.fat': 0.20,
    'body.waistWidth': 1.16, 'body.shoulderWidth': 0.99, 'body.neckGirth': 1.10, 'head.jawWidth': 1.06, 'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('heroic-feminine', 'Heroic feminine (legacy)', 'Full bust and hips with a defined waist', '1.75 m · legacy HM08', {
    'frame.basis': 'hm08', 'frame.height': 1.75, 'body.hourglass': 1, 'body.chestShape': 0.75, 'body.muscle': 0.35,
    'style.hairStyle': 'bald', 'style.facialHair': 'none',
  }),
  preset('athlete', 'Athlete (legacy)', 'Trained, broad and lean', '1.86 m · legacy procedural', {
    'frame.basis': 'procedural',
    'frame.height': 1.86,
    'body.muscle': 0.82,
    'body.fat': 0.16,
    'body.shoulderWidth': 1.1,
    'body.chestWidth': 1.09,
    'body.chestDepth': 1.07,
    'body.waistWidth': 0.9,
    'body.armGirth': 1.07,
    'body.legGirth': 1.05,
    'body.shoulderSlope': 0.32,
    'head.width': 0.98,
    'head.jawWidth': 1.06,
    'style.skinTone': '#a96b47',
    'style.hairColor': '#1c1713',
    'style.hairStyle': 'buzz',
    'style.facialHair': 'stubble',
    'outfit.top': 'tank',
    'outfit.topColor': '#c3c8cb',
    'outfit.bottom': 'shorts',
    'outfit.bottomColor': '#202a36',
    'outfit.shoes': 'sneakers',
    'outfit.shoeColor': '#ece7dd',
    'outfit.accentColor': '#5d8a84',
    'outfit.fit': 0.8,
  }),
  preset('heavy', 'Heavy (legacy)', 'Broad, soft and grounded', '1.74 m · legacy procedural', {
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
  }),
  preset('willow', 'Willow (legacy)', 'Tall, narrow and quiet', '1.82 m · legacy procedural', {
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
  }),
  preset('compact', 'Compact', 'Short, dense and strong', '1.62 m · stocky · cropped hair', {
    'frame.height': 1.62,
    'frame.legLength': 0.94,
    'body.muscle': 0.72,
    'body.fat': 0.45,
    'body.shoulderWidth': 1.12,
    'body.chestWidth': 1.11,
    'body.chestDepth': 1.1,
    'body.waistWidth': 1.06,
    'body.hipWidth': 1.02,
    'body.armGirth': 1.1,
    'body.legGirth': 1.12,
    'body.neckGirth': 1.1,
    'body.shoulderSlope': 0.28,
    'head.width': 1.04,
    'head.height': 0.98,
    'head.jawWidth': 1.1,
    'head.chin': 1.05,
    'style.skinTone': '#5f3a25',
    'style.hairColor': '#1c1713',
    'style.hairStyle': 'crop',
    'style.facialHair': 'moustache',
    'outfit.top': 'tee',
    'outfit.topColor': '#315a56',
    'outfit.bottom': 'shorts',
    'outfit.bottomColor': '#6b6558',
    'outfit.shoes': 'boots',
    'outfit.shoeColor': '#2c2b2e',
    'outfit.accentColor': '#e8e1d2',
    'outfit.fit': 0.5,
  }),
  preset('muse', 'Muse', 'Balanced, clean, androgynous', '1.72 m · slim · bun', {
    'frame.height': 1.72,
    'body.muscle': 0.34,
    'body.fat': 0.22,
    'body.shoulderWidth': 0.98,
    'body.chestWidth': 0.94,
    'body.chestShape': 0.45,
    'body.waistWidth': 0.92,
    'body.hipWidth': 0.99,
    'body.armGirth': 0.94,
    'body.legGirth': 0.96,
    'head.width': 0.97,
    'head.jawWidth': 0.9,
    'head.cheekbones': 0.72,
    'head.brow': 0.28,
    'head.lipThickness': 1.14,
    'style.skinTone': '#c58e67',
    'style.hairColor': '#3a2a22',
    'style.eyeColor': '#6b4a35',
    'style.hairStyle': 'bun',
    'style.hairVolume': 0.55,
    'outfit.top': 'tank',
    'outfit.topColor': '#e8e1d2',
    'outfit.bottom': 'jeans',
    'outfit.bottomColor': '#33414f',
    'outfit.shoes': 'sneakers',
    'outfit.shoeColor': '#d6d0c4',
    'outfit.accentColor': '#c08a4a',
    'outfit.fit': 0.72,
  }),
  preset('elder', 'Elder', 'Weathered, soft and silver', '1.68 m · high fat · silver bun', {
    'frame.height': 1.68,
    'frame.headSize': 1.04,
    'body.muscle': 0.24,
    'body.fat': 0.68,
    'body.shoulderWidth': 0.96,
    'body.chestWidth': 0.99,
    'body.chestDepth': 1.04,
    'body.waistWidth': 1.1,
    'body.hipWidth': 1.06,
    'body.belly': 0.66,
    'body.glutes': 0.36,
    'body.armGirth': 1.02,
    'body.legGirth': 1.02,
    'body.neckGirth': 1.04,
    'body.shoulderSlope': 0.78,
    'head.width': 1.02,
    'head.jawWidth': 0.94,
    'head.chin': 0.9,
    'head.cheekbones': 0.74,
    'head.noseLength': 1.08,
    'head.earSize': 1.12,
    'head.brow': 0.3,
    'style.skinTone': '#e2b08a',
    'style.hairColor': '#d9d3c6',
    'style.eyeColor': '#6e7f88',
    'style.hairStyle': 'bun',
    'style.hairVolume': 0.4,
    'style.facialHair': 'stubble',
    'outfit.top': 'longsleeve',
    'outfit.topColor': '#6b6558',
    'outfit.bottom': 'jeans',
    'outfit.bottomColor': '#3f4a33',
    'outfit.shoes': 'boots',
    'outfit.shoeColor': '#6a3f2e',
    'outfit.accentColor': '#c08a4a',
    'outfit.fit': 0.3,
  }),
  preset('runner', 'Runner', 'Long-limbed and efficient', '1.79 m · lean · ponytail', {
    'frame.height': 1.79,
    'frame.legLength': 1.08,
    'frame.armLength': 1.04,
    'body.muscle': 0.55,
    'body.fat': 0.12,
    'body.shoulderWidth': 0.98,
    'body.chestWidth': 0.92,
    'body.chestDepth': 0.9,
    'body.waistWidth': 0.86,
    'body.hipWidth': 0.93,
    'body.armGirth': 0.93,
    'body.legGirth': 0.95,
    'body.neckGirth': 0.94,
    'body.shoulderSlope': 0.58,
    'head.width': 0.96,
    'head.jawWidth': 0.94,
    'head.cheekbones': 0.66,
    'style.skinTone': '#a96b47',
    'style.hairColor': '#6c4a2e',
    'style.hairStyle': 'ponytail',
    'style.hairVolume': 0.45,
    'outfit.top': 'tank',
    'outfit.topColor': '#7a3630',
    'outfit.bottom': 'shorts',
    'outfit.bottomColor': '#202a36',
    'outfit.shoes': 'sneakers',
    'outfit.shoeColor': '#ece7dd',
    'outfit.accentColor': '#c08a4a',
    'outfit.fit': 0.84,
  }),
  preset('youth', 'Youth', 'Light frame, larger head', '1.58 m · slim · curly', {
    'frame.height': 1.58,
    'frame.headSize': 1.1,
    'frame.legLength': 0.97,
    'body.muscle': 0.22,
    'body.fat': 0.26,
    'body.shoulderWidth': 0.9,
    'body.chestWidth': 0.9,
    'body.chestDepth': 0.9,
    'body.waistWidth': 0.94,
    'body.hipWidth': 0.96,
    'body.armGirth': 0.9,
    'body.legGirth': 0.92,
    'body.neckGirth': 0.9,
    'body.shoulderSlope': 0.66,
    'head.width': 1.03,
    'head.height': 1.02,
    'head.jawWidth': 0.92,
    'head.chin': 0.9,
    'head.cheekbones': 0.6,
    'head.noseLength': 0.94,
    'head.eyeSize': 1.08,
    'style.skinTone': '#e2b08a',
    'style.hairColor': '#a8773d',
    'style.eyeColor': '#5b7b62',
    'style.hairStyle': 'curly',
    'style.hairVolume': 0.7,
    'outfit.top': 'tee',
    'outfit.topColor': '#c4923f',
    'outfit.bottom': 'shorts',
    'outfit.bottomColor': '#6b6558',
    'outfit.shoes': 'sneakers',
    'outfit.shoeColor': '#ece7dd',
    'outfit.accentColor': '#5d8a84',
    'outfit.fit': 0.6,
  }),
] as const;

export const PRESET_BY_ID: ReadonlyMap<string, HumanPreset> = new Map(
  PRESETS.map((item) => [item.id, item]),
);

export function presetParams(id: string): HumanParams {
  const found = PRESET_BY_ID.get(id) ?? PRESETS[0];
  return clampParams({ ...DEFAULT_PARAMS, ...found.params });
}

/* ── Seeded randomized humans ─────────────────────────────────────────────── */

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SKIN_SWATCHES = ['#f1c9a5', '#e2b08a', '#c58e67', '#a96b47', '#82502f', '#5f3a25', '#3f2a1e'];
const HAIR_SWATCHES = ['#1c1713', '#3a2a22', '#6c4a2e', '#a8773d', '#c9a86a', '#8b8c8f', '#d9d3c6'];
const TOP_SWATCHES = ['#e8e1d2', '#c3c8cb', '#46566a', '#315a56', '#7a3630', '#c4923f', '#2c2b2e', '#6b5a7c'];
const BOTTOM_SWATCHES = ['#33414f', '#202a36', '#6b6558', '#3f4a33', '#72503b', '#2c2b2e', '#a99f8c'];
const HAIR_STYLES = ['buzz', 'crop', 'bob', 'long', 'ponytail', 'bun', 'curly'] as const;
const TOP_STYLES = ['tee', 'longsleeve', 'tank', 'tee', 'tee'] as const;
const BOTTOM_STYLES = ['jeans', 'jeans', 'shorts'] as const;

export interface RandomizedHuman {
  seed: number;
  params: HumanParams;
}

/**
 * Build a plausible, reproducible human from a numeric seed.
 *
 * Correlations matter more than uniform randomness: shoulders follow muscle,
 * waists follow fat, and height pulls limb length with it. The result stays
 * recognisably human instead of reading as a bag of independent sliders.
 */
export function randomParams(seed: number, base?: HumanParams): RandomizedHuman {
  const normalizedSeed = Math.abs(Math.floor(seed)) % 2 ** 31;
  const random = mulberry32(normalizedSeed);
  const pick = <T,>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const range = (min: number, max: number): number => min + random() * (max - min);
  const around = (min: number, max: number, center = 0.5): number => {
    const a = range(min, max);
    const b = range(min, max);
    const c = range(min, max);
    return a * 0.2 + b * 0.3 + c * 0.5 * center + (1 - center) * (a + b + c) / 3;
  };

  const height = range(1.55, 1.94);
  const muscle = around(0.1, 0.9, 0.45);
  const fat = Math.min(0.92, Math.max(0.06, around(0.05, 0.9, 0.4) * (1 - muscle * 0.42)));
  const shoulder = 1 + muscle * 0.09 - fat * 0.03 + range(-0.035, 0.035);
  const waist = 1 + fat * 0.13 - muscle * 0.05 + range(-0.03, 0.03);
  const hips = 1 + fat * 0.08 + range(-0.04, 0.04);

  const nameNoise = random();
  const styleBias = nameNoise > 0.6 ? 'long' : nameNoise > 0.25 ? 'short' : 'up';

  const params: HumanParams = {
    ...(base ?? createDefaultParams()),
    'frame.height': height,
    'frame.headSize': range(0.92, 1.07),
    'frame.legLength': range(0.93, 1.07),
    'frame.torsoLength': range(0.95, 1.05),
    'frame.armLength': range(0.94, 1.06),
    'body.muscle': muscle,
    'body.fat': fat,
    'body.shoulderWidth': Math.min(1.17, Math.max(0.84, shoulder)),
    'body.chestWidth': Math.min(1.14, Math.max(0.86, 1 + muscle * 0.06 + range(-0.025, 0.03))),
    'body.chestDepth': Math.min(1.14, Math.max(0.86, 1 + muscle * 0.05 + fat * 0.05 + range(-0.02, 0.03))),
    'body.chestShape': range(0, 0.35) + (random() > 0.56 ? range(0.15, 0.4) : 0),
    'body.waistWidth': Math.min(1.17, Math.max(0.83, waist)),
    'body.hipWidth': Math.min(1.14, Math.max(0.86, hips)),
    'body.belly': Math.min(0.95, Math.max(0.02, fat * 0.78 + range(-0.1, 0.12))),
    'body.glutes': Math.min(0.95, Math.max(0.15, 0.3 + fat * 0.4 + range(-0.15, 0.2))),
    'body.armGirth': Math.min(1.14, Math.max(0.86, 0.94 + muscle * 0.1 + fat * 0.05 + range(-0.02, 0.02))),
    'body.legGirth': Math.min(1.14, Math.max(0.86, 0.94 + muscle * 0.08 + fat * 0.07 + range(-0.02, 0.02))),
    'body.neckGirth': Math.min(1.14, Math.max(0.86, 0.92 + muscle * 0.1 + fat * 0.05 + range(-0.02, 0.02))),
    'body.shoulderSlope': Math.min(0.95, Math.max(0.05, 0.55 - muscle * 0.32 + range(-0.12, 0.12))),
    'head.width': range(0.94, 1.06),
    'head.height': range(0.96, 1.04),
    'head.depth': range(0.94, 1.06),
    'head.jawWidth': range(0.9, 1.1),
    'head.chin': range(0.88, 1.12),
    'head.cheekbones': range(0.2, 0.85),
    'head.brow': range(0.15, 0.8),
    'head.noseWidth': range(0.86, 1.14),
    'head.noseLength': range(0.9, 1.12),
    'head.noseTip': range(0.1, 0.85),
    'head.eyeSize': range(0.9, 1.1),
    'head.eyeSpacing': range(0.94, 1.06),
    'head.eyeTilt': range(-6, 6),
    'head.mouthWidth': range(0.9, 1.1),
    'head.lipThickness': range(0.78, 1.22),
    'head.earSize': range(0.86, 1.14),
    'style.skinTone': pick(SKIN_SWATCHES),
    'style.hairColor': pick(HAIR_SWATCHES),
    'style.eyeColor': pick(['#4d3626', '#6a4b34', '#5b7b62', '#47708d', '#6e7f88']),
    'style.hairStyle': styleBias === 'long'
      ? pick(['long', 'bob', 'ponytail'] as const)
      : styleBias === 'up'
        ? pick(['bun', 'ponytail', 'buzz'] as const)
        : pick(['crop', 'curly', 'bob', 'buzz'] as const),
    'style.hairVolume': range(0.2, 0.9),
    'style.facialHair': random() > 0.72 ? pick(['stubble', 'moustache', 'beard'] as const) : 'none',
    'outfit.top': pick(TOP_STYLES),
    'outfit.topColor': pick(TOP_SWATCHES),
    'outfit.bottom': pick(BOTTOM_STYLES),
    'outfit.bottomColor': pick(BOTTOM_SWATCHES),
    'outfit.shoes': random() > 0.8 ? 'boots' : 'sneakers',
    'outfit.shoeColor': pick(['#d6d0c4', '#ece7dd', '#2c2b2e', '#6a3f2e'] as const),
    'outfit.accentColor': pick(['#c08a4a', '#e8e1d2', '#5d8a84', '#2c2b2e'] as const),
    'outfit.fit': range(0.2, 0.9),
  };

  // Keep the internal hair style in sync when the preset passes a `base` outfit.
  void HAIR_STYLES;
  return { seed: normalizedSeed, params: clampParams(params) };
}

/** Diff a set of params against defaults, useful for copyable "recipe" JSON. */
export function diffFromDefaults(params: HumanParams): Partial<HumanParams> {
  const diff: Partial<HumanParams> = {};
  for (const def of PARAMS) {
    if (params[def.id] !== def.default) (diff as Record<ParamId, unknown>)[def.id] = params[def.id];
  }
  return diff;
}
