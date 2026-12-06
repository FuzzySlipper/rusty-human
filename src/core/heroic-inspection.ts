import { createHuman, type HumanOptions } from './human';
import { measureDancerSilhouette, measureWarriorSilhouette, type HeroicSubject, type TrunkFrame } from './heroic-profile';
import type { HumanParams } from './params';
import { heroicReferences } from './recipes/heroic';
import { surfaceFromMeshes } from './mesh/sections';

const HEROIC_BASELINE: Record<HeroicSubject, Partial<HumanParams>> = {
  warrior: {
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
  dancer: {
    'frame.basis': 'hm08',
    'frame.height': 1.75,
    'body.hourglass': 1,
    'body.chestShape': 0.75,
    'body.muscle': 0.35,
    'style.hairStyle': 'bald',
    'style.facialHair': 'none',
  },
};

const labels: Readonly<Record<string, string>> = {
  shoulderPerSupport: 'Shoulder breadth / shoulder height', waistPerSupport: 'Waist / shoulder height',
  shoulderToWaist: 'Shoulders / waist', pecReliefPerWaist: 'Pectoral relief / waist', abReliefPerWaist: 'Abdominal relief / waist',
  bustToWaist: 'Bust / waist', hipToWaist: 'Hips / waist', bustLeadPerWaist: 'Bust projection / waist',
  seatLeadPerWaist: 'Seat projection / waist', waistLevel: 'Waist level, hip to shoulder', outerThighPerFemur: 'Outer thigh / femur length',
};
function readings(target: Record<string, number>, generated: Record<string, number>) {
  return Object.entries(target).map(([id, reference]) => ({ id, label: labels[id], reference, generated: generated[id] }));
}

/** Use a disposable, equally posed high-density subject for the comparison.
 * The studio and CLI can measure the same parameters without touching a live
 * figure's pose, animation mixer, clothing, or camera. */
export function compareHeroicBuild(subject: HeroicSubject, options: Pick<HumanOptions, 'params' | 'recipe'> = {},
  references: typeof heroicReferences = heroicReferences) {
  const reference = references[subject];
  const human = createHuman({ recipe: options.recipe, params: { ...HEROIC_BASELINE[subject], ...options.params },
    quality: 'high', surfaceMode: 'blockout', textures: false });
  try {
    const a = human.anatomy, arm = a.arms.L;
    const spread = Math.atan2(Math.abs(arm.elbow.x - arm.shoulder.x), arm.shoulder.y - arm.elbow.y) * 180 / Math.PI;
    const delta = reference.armAngleDegrees - spread;
    human.setPose({ rotations: { 'upperarm.L': [0, 0, delta], 'upperarm.R': [0, 0, -delta] } });
    human.root.updateMatrixWorld(true);
    const skin = Object.entries(human.meshes).filter(([name]) => /^body\.(torso|arm\.|leg\.)/.test(name));
    const surface = surfaceFromMeshes(skin.map(([, mesh]) => mesh));
    const hip = a.hipY * 1000, shoulder = a.shoulderY * 1000, span = shoulder - hip;
    const frame: TrunkFrame = { floor: 0, shoulder, waistBand: [hip + span * 0.26, hip + span * 0.55] };
    const legs = Object.values(a.legs).map(l => ({ hip: l.hip.clone().multiplyScalar(1000), knee: l.knee.clone().multiplyScalar(1000) }));
    const measurements = subject === 'warrior'
      ? readings(references.warrior.ratios, measureWarriorSilhouette(surface, frame).ratios)
      : readings(references.dancer.ratios, measureDancerSilhouette(surface, { ...frame, hip, legs }).ratios);
    return { subject, armAngleDegrees: reference.armAngleDegrees, referenceForward: reference.forward,
      toeToHeelReachRatio: reference.toeVsHeel, measurements };
  } finally { human.dispose(); }
}

export type HeroicComparison = ReturnType<typeof compareHeroicBuild>;
