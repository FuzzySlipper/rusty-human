import { Vector3 } from 'three';
import { BodyBuild, proceduralTrunk } from './body-build';
import { BustPlan } from './bust';
import { facialRelief, MOUTH_LEVEL, type FacePlanes } from './face-surface';
import { earWindow, type AuriclePlan } from './recipes/auricle';
import { MeasuredBasis, placeMeasuredHandles } from './recipes/basis';
import { hm08 } from './recipes/hm08';
import type { MeasuredRecipe } from './recipes/measured';
import type { ExtremityRecipe } from './recipes/extremities';
import { pathFromPoints, type DigitPath } from './digits';
import { makeHandPlan } from './hand-plan';
import type { HumanParams, LandmarkId } from './params';
import type { Side } from './rig/bones';
import {
  fingerBone,
  SIDES,
  type BoneId,
  type FingerId,
  type FingerSegment,
} from './rig/bones';

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (edge0: number, edge1: number, x: number): number => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const DEG = Math.PI / 180;

/** Hermite interpolation on unevenly spaced anatomical sections. */
function sectionValue(previous: number, a: number, b: number, next: number, leftSpan: number, span: number, rightSpan: number, t: number): number {
  const m0 = (b - previous) * span / (leftSpan + span);
  const m1 = (next - a) * span / (span + rightSpan);
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * b + (t3 - t2) * m1;
}

export interface TorsoRing {
  outline?: (angle: number) => { x: number; y?: number; z: number };
  /** World height. */
  y: number;
  halfWidth: number;
  frontDepth: number;
  backDepth: number;
  centerZ: number;
  /** 2 = ellipse; higher values square off the section. */
  exponent: number;
  /** 0..1 mass drivers used by the torso sculptor. */
  pec: number;
  glute: number;
  belly: number;
  lat: number;
  trap: number;
}

export interface ArmStation {
  /** 0 = shoulder root, 1 = elbow, 2 = wrist. */
  t: number;
  radius: number;
  /** Extra radius on the outside of the arm. */
  outer: number;
}

export interface ArmSpec {
  side: Side;
  shoulder: Vector3;
  elbow: Vector3;
  wrist: Vector3;
  root: Vector3;
  upperDirection: Vector3;
  foreDirection: Vector3;
  upperLength: number;
  foreLength: number;
  stations: ArmStation[];
  radiusAt: (t: number, angle?: number) => number;
}

export interface LegStation {
  /** 0 = hip root, 1 = knee, 2 = ankle. */
  t: number;
  radius: number;
  front: number;
  back: number;
}

export interface LegSpec {
  side: Side;
  hip: Vector3;
  knee: Vector3;
  ankle: Vector3;
  root: Vector3;
  thighDirection: Vector3;
  shinDirection: Vector3;
  thighLength: number;
  shinLength: number;
  stations: LegStation[];
  radiusAt: (t: number, angle?: number) => number;
}

export interface FingerSpec {
  hinges: [number, number];
  id: FingerId;
  side: Side;
  base: Vector3;
  direction: Vector3;
  segmentLengths: [number, number, number];
  radius: number;
  splay: number;
  tip: Vector3;
  bonePositions: [Vector3, Vector3, Vector3];
}

export interface HandSpec {
  scale: { across: number; along: number; depth: number };
  side: Side;
  wrist: Vector3;
  direction: Vector3;
  palmNormal: Vector3;
  widthAxis: Vector3;
  palmLength: number;
  palmWidth: number;
  palmThickness: number;
  knuckleCenter: Vector3;
  fingers: FingerSpec[];
  thumb: FingerSpec;
}

export interface HeadRing {
  outline?: (angle: number) => { x: number; y?: number; z: number };
  /** 0 = crown, 1 = chin. */
  t: number;
  y: number;
  halfWidth: number;
  frontDepth: number;
  backDepth: number;
  centerZ: number;
  exponent: number;
}

export interface HeadSpec {
  center: Vector3;
  boneOrigin: Vector3;
  crownY: number;
  chinY: number;
  height: number;
  halfWidth: number;
  halfDepth: number;
  rings: HeadRing[];
  eyeY: number;
  eyeX: number;
  eyeZ: number;
  eyeRadius: number;
  eyeTilt: number;
  browY: number;
  browZ: number;
  noseBaseY: number;
  noseTipY: number;
  noseTipZ: number;
  noseBaseZ: number;
  noseHalfWidth: number;
  mouthY: number;
  mouthZ: number;
  mouthHalfWidth: number;
  lipThickness: number;
  chinZ: number;
  jawHalfWidth: number;
  auricle?: AuriclePlan;
  earY: number;
  earX: number;
  earZ: number;
  earHeight: number;
  earWidth: number;
  cheekY: number;
  cheekX: number;
  cheekZ: number;
  planes: FacePlanes;
  sectionAt: (fraction: number) => HeadRing;
  /** Anterior skin depth in model space at a crown-to-chin fraction. */
  faceZAt: (fraction: number, x?: number) => number;
}

export interface FootSpec {
  toes: DigitPath[];
  side: Side;
  ankle: Vector3;
  ball: Vector3;
  toeTip: Vector3;
  heel: Vector3;
  width: number;
  heelWidth: number;
  soleY: number;
  footHeight: number;
  toeLength: number;
}

export interface LandmarkAnchor {
  bone: BoneId;
  offset: Vector3;
}

export interface Anatomy {
  build: BodyBuild;
  extremities: ExtremityRecipe;
  measured?: MeasuredBasis;
  params: HumanParams;
  height: number;
  crownY: number;
  chinY: number;
  headHeight: number;
  headBoneY: number;
  neckBaseY: number;
  neckLength: number;
  shoulderY: number;
  hipY: number;
  kneeY: number;
  ankleY: number;
  waistY: number;
  chestY: number;
  crotchY: number;
  torsoBottomY: number;
  torsoTopY: number;
  shoulderHalfWidth: number;
  neckRadius: number;
  torsoRings: TorsoRing[];
  torsoCage: TorsoRing[];
  bust: BustPlan;
  /** Sample the skin plan between original cage rows, before socket fitting. */
  torsoSectionAt: (row: number) => TorsoRing;
  shoulderOpening: { bottom: number; top: number };
  arms: Record<Side, ArmSpec>;
  legs: Record<Side, LegSpec>;
  hands: Record<Side, HandSpec>;
  feet: Record<Side, FootSpec>;
  head: HeadSpec;
  joints: Map<BoneId, Vector3>;
  parents: Map<BoneId, BoneId | null>;
  landmarks: Map<LandmarkId, LandmarkAnchor>;
}

const sideSign = (side: Side): 1 | -1 => (side === 'L' ? 1 : -1);

function torsoRing(
  y: number,
  halfWidth: number,
  frontDepth: number,
  backDepth: number,
  centerZ: number,
  exponent: number,
  drivers: Partial<Pick<TorsoRing, 'pec' | 'glute' | 'belly' | 'lat' | 'trap'>> = {},
): TorsoRing {
  return {
    y,
    halfWidth,
    frontDepth,
    backDepth,
    centerZ,
    exponent,
    pec: drivers.pec ?? 0,
    glute: drivers.glute ?? 0,
    belly: drivers.belly ?? 0,
    lat: drivers.lat ?? 0,
    trap: drivers.trap ?? 0,
  };
}

function headRing(t: number, crownY: number, headHeight: number): HeadRing {
  const y = crownY - t * headHeight;
  return { t, y, halfWidth: 0, frontDepth: 0, backDepth: 0, centerZ: 0, exponent: 2.2 };
}

/**
 * Turn the high-level parameters into every measured landmark, ring and bone
 * position the geometry builders need. Pure and deterministic.
 */
export function deriveAnatomy(params: HumanParams, suppliedRecipe?: MeasuredRecipe): Anatomy {
  const recipe = suppliedRecipe ?? (params['frame.basis'] === 'hm08' ? hm08 : undefined);
  const measured = recipe && new MeasuredBasis(recipe, params);
  const extremities = recipe?.extremities ?? hm08.extremities!;
  const h = params['frame.height'];
  const headSize = params['frame.headSize'];
  const headHW = params['head.width'];
  const headHH = params['head.height'];
  const headHD = params['head.depth'];
  const build = new BodyBuild(params);
  const muscle = params['body.muscle'];
  const fat = params['body.fat'];
  const gluteP = params['body.glutes'];
  const bellyP = params['body.belly'];

  const headHeight = (measured ? h - measured.joint('chin').y : h * 0.128) * headSize * headHH;
  const crownY = h;
  const chinY = crownY - headHeight;
  const neckLength = (measured ? measured.joint('chin').y - measured.joint('neck').y : h * 0.033) * (0.9 + 0.1 * params['body.neckGirth']);
  const neckBaseY = chinY - neckLength;
  const shoulderBase = neckBaseY - (measured ? measured.joint('neck').y - measured.joint('shoulder').y : h * 0.026);
  const shoulderY = clamp(
    shoulderBase + (params['frame.torsoLength'] - 1) * h * 0.22,
    neckBaseY - h * 0.058,
    neckBaseY - h * 0.01,
  );
  const hipY = (measured?.joint('hip').y ?? h * 0.52) * params['frame.legLength'];
  const crotchY = hipY - (measured ? (measured.recipe.landmarksMm.hip[1] - measured.recipe.crotchMm) * measured.unit : h * 0.055);
  const kneeY = (measured?.joint('knee').y ?? h * 0.285) * params['frame.legLength'];
  const ankleY = (measured?.joint('ankle').y ?? h * 0.072) * params['frame.legLength'];
  const waistY = hipY + (shoulderY - hipY) * 0.36;
  const chestY = hipY + (shoulderY - hipY) * 0.74;

  const neckRadius = h * 0.031 * params['body.neckGirth'] * (1 + muscle * 0.12 + fat * 0.08);
  const shoulderHalfWidth = h * 0.113 * params['body.shoulderWidth'] * (1 + muscle * 0.055 + fat * 0.012);
  const shoulderPivotX = (measured ? measured.joint('shoulder').x * params['body.shoulderWidth'] : shoulderHalfWidth) * build.shoulderSpan;
  const chestHalfWidth = h * 0.097 * params['body.chestWidth'] * (1 + muscle * 0.07 + fat * 0.035);
  const waistHalfWidth = h * 0.083 * params['body.waistWidth'] * (1 + fat * 0.18 - muscle * 0.03);
  const hipHalfWidth = h * 0.102 * params['body.hipWidth'] * (1 + fat * 0.09 + muscle * 0.02);

  const hipFront = h * 0.074 * (1 + fat * 0.18);
  const hipBack = h * 0.072 * (1 + fat * 0.22 + gluteP * 0.22);
  const waistFront = h * 0.068 * (1 + fat * 0.25 + bellyP * 0.28);
  const waistBack = h * 0.066 * (1 + fat * 0.12);
  const chestFront = h * 0.078 * params['body.chestDepth'] * (1.0108 + muscle * 0.1 + fat * 0.07);
  const chestBack = h * 0.074 * params['body.chestDepth'] * (1 + muscle * 0.06 + fat * 0.05);
  const shoulderFront = chestFront * 0.82;
  const shoulderBack = chestBack * 0.86;

  const torsoBottomY = hipY - h * 0.023;
  const torsoTopY = neckBaseY + h * (measured ? 0.004 : 0.008);

  let torsoRings: TorsoRing[] = [];
  const pushRing = (...args: Parameters<typeof torsoRing>): void => {
    torsoRings.push(torsoRing(...args));
  };
  pushRing(torsoBottomY, hipHalfWidth * 0.98, hipFront * 0.83, hipBack * 0.92, 0, 2.2, { glute: 0.3 });
  pushRing(hipY - h * 0.008, hipHalfWidth * 1.01, hipFront * 0.9, hipBack * 0.99, 0, 2.18, { glute: 0.9 });
  pushRing(hipY + h * 0.005, hipHalfWidth, hipFront, hipBack, 0, 2.15, { glute: 1 });
  pushRing(lerp(hipY, waistY, 0.42), lerp(hipHalfWidth, waistHalfWidth, 0.34), lerp(hipFront, waistFront, 0.34), lerp(hipBack, waistBack, 0.34), 0, 2.12, { glute: 0.45, belly: 0.22 });
  pushRing(lerp(hipY, waistY, 0.75), lerp(hipHalfWidth, waistHalfWidth, 0.72), lerp(hipFront, waistFront, 0.72), lerp(hipBack, waistBack, 0.72), 0.001, 2.1, { glute: 0.12, belly: 0.5 });
  pushRing(waistY, waistHalfWidth, waistFront, waistBack, 0.003, 2.1, { belly: 0.72 });
  pushRing(lerp(waistY, chestY, 0.28), lerp(waistHalfWidth, chestHalfWidth, 0.28), lerp(waistFront, chestFront, 0.28), lerp(waistBack, chestBack, 0.28), 0.002, 2.12, { belly: 0.4, lat: 0.3 });
  pushRing(lerp(waistY, chestY, 0.55), lerp(waistHalfWidth, chestHalfWidth, 0.7), lerp(waistFront, chestFront, 0.72), lerp(waistBack, chestBack, 0.75), 0, 2.15, { belly: 0.12, lat: 0.7 });
  pushRing(lerp(waistY, chestY, 0.85), chestHalfWidth * 0.99, chestFront * 0.97, chestBack, -0.001, 2.18, { pec: 0.72, lat: 0.8 });
  const bottomOfArmhole = torsoRings.length;
  pushRing(lerp(chestY, shoulderY, 0.1), chestHalfWidth, chestFront, chestBack, -0.002, 2.2, { pec: 1, lat: 0.7 });
  pushRing(lerp(chestY, shoulderY, 0.42), chestHalfWidth * 0.97, chestFront * 0.93, chestBack * 0.96, -0.002, 2.2, { pec: 0.45, lat: 0.4 });
  pushRing(lerp(chestY, shoulderY, 0.72), lerp(chestHalfWidth, shoulderHalfWidth * 0.82, 0.5), lerp(chestFront, shoulderFront, 0.55), lerp(chestBack, shoulderBack, 0.55), 0, 2.16, { pec: 0.15, lat: 0.2 });
  pushRing(shoulderY, lerp(shoulderHalfWidth * 0.82, shoulderHalfWidth * 0.7, params['body.shoulderSlope']), shoulderFront, shoulderBack, 0, 2.15, { trap: 0.6 });
  const topOfArmhole = torsoRings.length;
  pushRing(lerp(shoulderY, neckBaseY, 0.45), shoulderHalfWidth * (0.66 - 0.1 * params['body.shoulderSlope']), lerp(neckRadius * 1.5, neckRadius * 1.05, params['body.shoulderSlope']), lerp(neckRadius * 1.6, neckRadius * 1.1, params['body.shoulderSlope']), 0, 2.1, { trap: 1 });
  pushRing(neckBaseY, neckRadius * 1.3, neckRadius * 1.05, neckRadius * 1.12, 0, 2.05);
  pushRing(torsoTopY, neckRadius * 0.98, neckRadius * 0.94, neckRadius * 0.99, 0, 2.0);

  const sections = torsoRings.splice(0);
  const subdivisions = 3;
  const shaftSteps = measured ? 8 : subdivisions;
  const armholeRow = bottomOfArmhole * shaftSteps;
  const lastRow = armholeRow + (sections.length - 1 - bottomOfArmhole) * subdivisions;
  const torsoSectionAt = (row: number): TorsoRing => {
    const station = row < armholeRow ? row / shaftSteps : bottomOfArmhole + (row - armholeRow) / subdivisions;
    const i = Math.min(Math.floor(station), sections.length - 2), t = station - i;
    const a = sections[i], b = sections[i + 1];
    const prev = sections[Math.max(0, i - 1)], next = sections[Math.min(sections.length - 1, i + 2)];
    const field = (key: Exclude<keyof TorsoRing, 'outline'>) => sectionValue(prev[key], a[key], b[key], next[key], a.y - prev.y, b.y - a.y, next.y - b.y, t);
    const r = torsoRing(lerp(a.y, b.y, t), field('halfWidth'), field('frontDepth'), field('backDepth'), field('centerZ'), field('exponent'), {
      pec: field('pec') * (0.55 + muscle * 0.65), lat: field('lat'), trap: field('trap'),
      belly: field('belly') * (0.18 + 0.52 * fat + 0.62 * bellyP), glute: field('glute') * (0.38 + 0.70 * gluteP),
    });
    const base = measured ? measured.trunkSection(r, hipY, shoulderY, neckBaseY)
      : proceduralTrunk(r, h, (r.y - torsoBottomY) / (torsoTopY - torsoBottomY),
        1 - smoothstep(torsoBottomY, hipY + h * 0.045, r.y), params);
    return build.trunk(base, (r.y - hipY) / (shoulderY - hipY), h, shoulderY, shoulderPivotX);
  };
  const torsoCage = Array.from({ length: lastRow + 1 }, (_, row) => torsoSectionAt(row));
  const chestWall = torsoCage[armholeRow];
  const wallAt = (t: number) => {
    const ring = torsoCage.find(r => r.y >= hipY + t * (shoulderY - hipY))!;
    return ring.centerZ + ring.frontDepth;
  };
  const bust = new BustPlan(build.bustGain, { height: h, hipY, trunkLength: shoulderY - hipY,
    halfWidth: Math.min(chestWall.halfWidth, shoulderPivotX), centerZ: chestWall.centerZ,
    lowerWallZ: wallAt(0.49), upperWallZ: wallAt(0.98) });
  torsoRings = torsoCage.map(r => bust.section(build.pelvisSection(r, hipY, shoulderY - hipY, h)));

  // ── Skeleton positions ────────────────────────────────────────────────────
  const joints = new Map<BoneId, Vector3>();
  const parents = new Map<BoneId, BoneId | null>();
  const addJoint = (id: BoneId, parent: BoneId | null, x: number, y: number, z: number): Vector3 => {
    const point = new Vector3(x, y, z);
    joints.set(id, point);
    parents.set(id, parent);
    return point;
  };

  addJoint('root', null, 0, 0, 0);
  const rigHeight = (name: 'pelvis' | 'spine' | 'chest', fallback: number) => measured
    ? lerp(hipY, shoulderY, (measured.joint(name).y - measured.joint('hip').y) / (measured.joint('shoulder').y - measured.joint('hip').y)) : fallback;
  addJoint('hips', 'root', 0, rigHeight('pelvis', hipY), measured?.joint('pelvis').z ?? 0);
  addJoint('spine', 'hips', 0, rigHeight('spine', waistY), measured?.joint('spine').z ?? 0.003);
  addJoint('chest', 'spine', 0, rigHeight('chest', chestY), measured?.joint('chest').z ?? -0.002);
  addJoint('neck', 'chest', 0, neckBaseY, measured?.joint('neck').z ?? 0);
  const headBoneY = measured ? crownY - (h - measured.joint('head').y) * headSize * headHH : chinY + headHeight * 0.1;
  addJoint('head', 'neck', 0, headBoneY, measured?.joint('head').z ?? 0);

  const armAngle = 20 * DEG;
  const foreAngle = 18.5 * DEG;
  const upperLength = (measured ? measured.joint('shoulder').distanceTo(measured.joint('elbow')) : h * 0.166) * params['frame.armLength'];
  const foreLength = (measured ? measured.joint('elbow').distanceTo(measured.joint('wrist')) : h * 0.142) * params['frame.armLength'];
  const limbScale = 1 + muscle * 0.12 + fat * 0.08;

  const arms = {} as Record<Side, ArmSpec>;
  const hands = {} as Record<Side, HandSpec>;
  const legs = {} as Record<Side, LegSpec>;
  const feet = {} as Record<Side, FootSpec>;

  for (const side of SIDES) {
    const s = sideSign(side);
    const shoulder = new Vector3(
      (measured ? measured.joint('shoulder', side).x * params['body.shoulderWidth'] : s * shoulderHalfWidth) * build.shoulderSpan,
      shoulderY - h * 0.004 * (params['body.shoulderSlope'] - (measured ? 0.5 : 0)),
      measured?.joint('shoulder').z ?? 0.004,
    );
    const clavicle = measured?.joint('clavicle', side);
    addJoint(`clavicle.${side}`, 'chest', (clavicle ? clavicle.x * params['body.shoulderWidth'] : s * shoulderHalfWidth * 0.22) * build.shoulderSpan,
      clavicle ? shoulderY + clavicle.y - measured!.joint('shoulder').y : shoulderY - h * 0.006, clavicle?.z ?? 0);
    addJoint(`upperarm.${side}`, `clavicle.${side}`, shoulder.x, shoulder.y, shoulder.z);
    const upperDirection = (measured ? measured.joint('elbow', side).sub(measured.joint('shoulder', side)) : new Vector3(s * Math.sin(armAngle), -Math.cos(armAngle), 0.006)).normalize();
    const foreDirection = (measured ? measured.joint('wrist', side).sub(measured.joint('elbow', side)) : new Vector3(s * Math.sin(foreAngle), -Math.cos(foreAngle), 0.018)).normalize();
    const elbow = shoulder.clone().addScaledVector(upperDirection, upperLength);
    const wrist = elbow.clone().addScaledVector(foreDirection, foreLength);
    addJoint(`forearm.${side}`, `upperarm.${side}`, elbow.x, elbow.y, elbow.z);
    addJoint(`hand.${side}`, `forearm.${side}`, wrist.x, wrist.y, wrist.z);

    // Start the arm tube inside the ribcage so its end cap is never exposed
    // at the top of the deltoid. The tube emerges through the shoulder.
    const root = shoulder.clone().add(new Vector3(-s * h * 0.038, h * 0.002, -h * 0.004));
    const armRadiusBase = h * 0.0128 * params['body.armGirth'] * limbScale;
    const armStations: ArmStation[] = [
      // A small capped ring inside the ribcage removes the exposed end cap;
      // the deltoid grows out of the torso instead of sitting on it.
      { t: 0, radius: armRadiusBase * 0.3, outer: 0 },
      { t: 0.025, radius: armRadiusBase * 1.0, outer: 0.002 },
      { t: 0.07, radius: armRadiusBase * 2.08, outer: 0.008 },
      { t: 0.18, radius: armRadiusBase * 1.94, outer: 0.01 },
      { t: 0.34, radius: armRadiusBase * 1.78, outer: 0.006 },
      { t: 0.52, radius: armRadiusBase * 1.58, outer: 0.003 },
      { t: 0.72, radius: armRadiusBase * 1.42, outer: 0.001 },
      { t: 0.9, radius: armRadiusBase * 1.28, outer: 0 },
      { t: 1.0, radius: armRadiusBase * 1.31, outer: 0 },
      { t: 1.12, radius: armRadiusBase * 1.44, outer: 0 },
      { t: 1.32, radius: armRadiusBase * 1.38, outer: 0 },
      { t: 1.58, radius: armRadiusBase * 1.16, outer: 0 },
      { t: 1.82, radius: armRadiusBase * 0.94, outer: 0 },
      { t: 2.0, radius: armRadiusBase * 0.75, outer: 0 },
    ];
    const armBaseRadius = (t: number): number => {
      const clamped = clamp(t, 0, 2);
      for (let i = 1; i < armStations.length; i += 1) {
        const a = armStations[i - 1];
        const b = armStations[i];
        if (clamped <= b.t) {
          const k = (clamped - a.t) / (b.t - a.t);
          return lerp(a.radius, b.radius, smoothstep(0, 1, k));
        }
      }
      return armStations[armStations.length - 1].radius;
    };

    const radiusAt = (t: number, angle?: number) => {
      const base = measured ? (angle === undefined ? measured.meanRadius('arm', t) : measured.limbRadius('arm', t, angle)) : armBaseRadius(t);
      return base * build.limbGain('arm', t, angle ?? Math.PI / 2);
    };
    arms[side] = {
      side, shoulder, elbow, wrist, root, upperDirection, foreDirection,
      upperLength, foreLength, stations: armStations, radiusAt,
    };

    const hand = makeHandPlan(wrist, foreDirection, side, h, fat, recipe ?? hm08, !!measured, extremities);
    hands[side] = hand;
    for (const finger of [...hand.fingers, hand.thumb]) {
      const segments: FingerSegment[] = ['01', '02', '03'];
      segments.forEach((segment, i) => {
        const bone = fingerBone(finger.id, segment, side);
        const parent: BoneId = i === 0 ? `hand.${side}` : fingerBone(finger.id, segments[i - 1], side);
        addJoint(bone, parent, ...finger.bonePositions[i].toArray());
      });
    }

    // ── Legs ────────────────────────────────────────────────────────────────
    const hipJointX = (measured?.joint('hip').x ?? h * 0.052) * params['body.hipWidth'];
    const hip = new Vector3(s * hipJointX, hipY, measured?.joint('hip').z ?? 0.003);
    const knee = new Vector3(measured ? s * (hipJointX + (measured.joint('knee').x - measured.joint('hip').x) * params['frame.legLength']) : s * hipJointX * 0.92, kneeY, measured?.joint('knee').z ?? h * 0.006);
    const ankle = new Vector3(measured ? s * (hipJointX + (measured.joint('ankle').x - measured.joint('hip').x) * params['frame.legLength']) : s * hipJointX * 0.84, ankleY, measured?.joint('ankle').z ?? 0.002);
    addJoint(`thigh.${side}`, 'hips', hip.x, hip.y, hip.z);
    addJoint(`shin.${side}`, `thigh.${side}`, knee.x, knee.y, knee.z);
    addJoint(`foot.${side}`, `shin.${side}`, ankle.x, ankle.y, ankle.z);
    const ball = new Vector3(ankle.x, measured?.joint('ball').y ?? h * 0.028, measured?.joint('ball').z ?? h * 0.064);
    const toeTip = new Vector3(ankle.x, h * 0.018, measured ? measured.recipe.footMm.tipZ * measured.unit : h * 0.103);
    addJoint(`toe.${side}`, `foot.${side}`, ball.x, ball.y, ball.z);

    const thighDirection = knee.clone().sub(hip).normalize();
    const shinDirection = ankle.clone().sub(knee).normalize();
    const legScale = params['body.legGirth'] * (1 + fat * 0.12 + muscle * 0.06);
    const thighRadius = h * 0.037 * legScale;
    const calfRadius = h * 0.027 * legScale * (1 + muscle * 0.14);
    const legStations: LegStation[] = [
      { t: 0, radius: thighRadius * 1.42, front: 1.02, back: 1.06 },
      { t: 0.12, radius: thighRadius * 1.28, front: 1.02, back: 1.08 },
      { t: 0.3, radius: thighRadius * 1.14, front: 1.0, back: 1.0 },
      { t: 0.5, radius: thighRadius * 0.92, front: 0.95, back: 0.9 },
      { t: 0.72, radius: thighRadius * 0.76, front: 0.9, back: 0.88 },
      { t: 0.82, radius: thighRadius * 0.74, front: 1.03, back: 0.93 },
      { t: 0.9, radius: calfRadius * 1.02, front: 0.92, back: 1.05 },
      { t: 0.95, radius: calfRadius * 1.05, front: 1.04, back: 1.01 },
      { t: 1.0, radius: calfRadius * 1.04, front: 1.10, back: 0.98 },
      { t: 1.05, radius: calfRadius * 1.01, front: 1.05, back: 0.99 },
      { t: 1.10, radius: calfRadius * 1.03, front: 0.98, back: 1.12 },
      { t: 1.16, radius: calfRadius * 1.08, front: 0.92, back: 1.34 },
      { t: 1.27, radius: calfRadius * 1.11, front: 0.91, back: 1.34 },
      { t: 1.39, radius: calfRadius * 0.99, front: 0.9, back: 1.23 },
      { t: 1.58, radius: calfRadius * 0.68, front: 0.9, back: 0.92 },
      { t: 1.8, radius: calfRadius * 0.5, front: 0.95, back: 0.9 },
      { t: 2.0, radius: calfRadius * 0.52, front: 1.0, back: 0.9 },
    ];
    const legBaseRadius = (t: number): number => {
      const clamped = clamp(t, 0, 2);
      for (let i = 1; i < legStations.length; i += 1) {
        const a = legStations[i - 1];
        const b = legStations[i];
        if (clamped <= b.t) {
          const k = (clamped - a.t) / (b.t - a.t);
          return lerp(a.radius, b.radius, smoothstep(0, 1, k));
        }
      }
      return legStations[legStations.length - 1].radius;
    };

    const legRadiusAt = (t: number, angle?: number) => {
      const base = measured ? (angle === undefined ? measured.meanRadius('leg', t) : measured.limbRadius('leg', t, angle)) : legBaseRadius(t);
      return base * build.limbGain('leg', t, angle ?? Math.PI / 2);
    };
    legs[side] = {
      side,
      hip,
      knee,
      ankle,
      root: new Vector3(s * hipJointX * 1.02, hipY + h * 0.025, 0),
      thighDirection,
      shinDirection,
      thighLength: hip.distanceTo(knee),
      shinLength: knee.distanceTo(ankle),
      stations: legStations,
      radiusAt: legRadiusAt,
    };

    const footWidth = measured ? measured.recipe.footMm.width * measured.unit * (1 + (fat - 0.3) * 0.06) : h * 0.049 * (1 + fat * 0.06);
    const heelZ = measured ? measured.recipe.footMm.heelZ * measured.unit : -h * 0.037;
    const footScale = (toeTip.z - heelZ) / extremities.footLength;
    const toes = extremities.toes.map(toe => pathFromPoints(toe.path.map(([x, z, y]) => new Vector3(
      ankle.x + s * x * footWidth / extremities.footWidth, y * footScale, heelZ + (z - extremities.heel) * footScale,
    ))));
    feet[side] = {
      toes,
      side,
      ankle,
      ball,
      toeTip,
      heel: new Vector3(ankle.x, h * 0.006, heelZ),
      width: footWidth,
      heelWidth: footWidth * 0.68,
      soleY: 0,
      footHeight: h * 0.052,
      toeLength: h * 0.028,
    };
  }

  // ── Head ──────────────────────────────────────────────────────────────────
  const headHalfWidth = h * 0.0495 * headHW;
  const headHalfDepth = h * 0.0595 * headHD;
  const headRings: HeadRing[] = [];
  const ringProfile: Array<[number, number, number, number, number]> = [
    // t, width, front, back, exponent
    [0.0, 0.06, 0.04, 0.05, 2.1],
    [0.035, 0.38, 0.4, 0.46, 2.12],
    [0.09, 0.63, 0.62, 0.74, 2.15],
    [0.18, 0.82, 0.78, 0.9, 2.18],
    [0.28, 0.93, 0.9, 0.98, 2.2],
    [0.37, 0.99, 0.98, 1.0, 2.25],
    [0.45, 1.0, 0.97, 1.0, 2.3],
    [0.54, 0.965, 0.96, 0.99, 2.32],
    [0.62, 0.9, 0.93, 0.95, 2.3],
    [0.71, 0.89, 0.91, 0.82, 2.45],
    [0.8, 0.81, 0.87, 0.78, 2.52],
    [0.89, 0.73, 0.82, 0.70, 2.48],
    [0.96, 0.64, 0.78, 0.64, 2.35],
    [1.0, 0.55, 0.62, 0.62, 2.15],
  ];
  for (const [t, w, f, b, exponent] of ringProfile) {
    const jawBlend = smoothstep(0.52, 0.9, t);
    const jawScale = lerp(1, params['head.jawWidth'], jawBlend);
    const cheekBlend = Math.exp(-((t - 0.57) ** 2) / 0.012) * params['head.cheekbones'];
    const width = headHalfWidth * w * jawScale + headHalfWidth * cheekBlend * 0.06;
    const front = headHalfDepth * f * (1 + cheekBlend * 0.04)
      * (1 + smoothstep(0.85, 1, t) * (params['head.chin'] - 1) * 0.35)
      * (1 + smoothstep(0.2, 0.45, t) * (params['head.cheekbones'] - 0.45) * 0.02);
    const back = headHalfDepth * b;
    const centerZ = -h * 0.003;
    const ring = headRing(t, crownY, headHeight);
    ring.halfWidth = width;
    ring.frontDepth = front;
    ring.backDepth = back;
    ring.centerZ = centerZ + (params['head.chin'] - 1) * headHalfDepth * 0.18 * smoothstep(0.82, 1, t);
    ring.exponent = exponent;
    headRings.push(ring);
  }

  const headCenterY = chinY + headHeight * 0.52;
  const headCenter = new Vector3(0, headCenterY, measured?.headSection(0.48, crownY, headHeight).centerZ ?? 0);
  const headBoneOrigin = new Vector3(0, headBoneY, measured?.joint('head').z ?? 0);

  const headAt = (t: number): HeadRing => {
    if (measured) return measured.headSection(t, crownY, headHeight);
    const clamped = clamp(t, 0, 1);
    for (let i = 1; i < headRings.length; i += 1) {
      const a = headRings[i - 1];
      const b = headRings[i];
      if (clamped <= b.t) {
        const k = (clamped - a.t) / (b.t - a.t);
        const before = headRings[Math.max(0, i - 2)];
        const after = headRings[Math.min(headRings.length - 1, i + 1)];
        const field = (key: 'halfWidth' | 'frontDepth' | 'backDepth' | 'centerZ' | 'exponent') => {
          return sectionValue(before[key], a[key], b[key], after[key], a.t - before.t, b.t - a.t, after.t - b.t, k);
        };
        return {
          t: clamped,
          y: lerp(a.y, b.y, k),
          halfWidth: field('halfWidth'),
          frontDepth: field('frontDepth'),
          backDepth: field('backDepth'),
          centerZ: field('centerZ'),
          exponent: field('exponent'),
        };
      }
    }
    return headRings[headRings.length - 1];
  };

  const eyeT = measured?.eyeLevel ?? 0.452;
  const eyeY = crownY - eyeT * headHeight;
  const eyeXBase = (measured ? measured.joint('eye').x * headSize * headHW : headHalfWidth * 0.366) * params['head.eyeSpacing'];
  const eyeRadius = (measured ? measured.recipe.eyeRadiiMm[0] * measured.unit * headSize : h * 0.0072) * params['head.eyeSize'];
  const eyeTiltRad = params['head.eyeTilt'] * DEG;
  const noseTipT = (measured?.noseLevel ?? 0.631) + (params['head.noseLength'] - 1) * 0.14;
  const noseTipY = crownY - noseTipT * headHeight;
  const noseHalfWidth = headHalfWidth * 0.215 * params['head.noseWidth'];
  const mouthHalfWidth = headHalfWidth * 0.315 * params['head.mouthWidth'];
  const planes: FacePlanes = {
    height: headHeight, halfWidth: headHalfWidth, eyeX: eyeXBase, eyeLevel: eyeT, eyeRadius, eyeTilt: eyeTiltRad,
    noseLevel: noseTipT, noseHalfWidth, projection: headHeight * (0.077 + 0.07 * params['head.noseTip']),
    mouthHalfWidth, lipThickness: params['head.lipThickness'], brow: params['head.brow'], cheeks: params['head.cheekbones'],
  };
  const faceZAt = (t: number, x = 0): number => {
    if (measured) return measured.headDepth(t, x, true);
    const ring = headAt(t);
    const ratio = clamp(Math.abs(x) / ring.halfWidth, 0, 1);
    const base = ring.frontDepth * (1 - ratio ** ring.exponent) ** (1 / ring.exponent);
    return ring.centerZ + base + facialRelief(t, x, planes) * (1 - smoothstep(0.9, 1, ratio));
  };
  const eyeRow = headAt(eyeT);
  const eyeZBase = measured ? eyeRow.centerZ + (measured.joint('eye').z - eyeRow.centerZ) * headHD * headSize : faceZAt(eyeT, eyeXBase);
  const browRing = headAt(eyeT - 0.07);
  const noseTipZ = faceZAt(noseTipT);
  const noseBaseZ = faceZAt(noseTipT + 0.05);
  const mouthY = crownY - MOUTH_LEVEL * headHeight;
  const mouthZ = faceZAt(MOUTH_LEVEL);
  const chinZ = faceZAt(0.93);
  const jawRing = headAt(0.82);
  const earSize = params['head.earSize'];
  const donor = earWindow(hm08.earPatch), window = earWindow(recipe?.earPatch ?? hm08.earPatch);
  const earY = measured ? crownY - (measured.recipe.heightMm - window.y) * measured.unit * headSize * headHH
    : eyeY - headHeight * 0.075;
  const earX = headAt(0.5).halfWidth * 0.98;
  const depthScale = headSize * headHD;
  const earZ = measured ? window.z * measured.unit * depthScale : -h * 0.004;
  const earHeight = measured ? window.height * 0.68 * measured.unit * headSize * headHH * earSize : headHeight * 0.28 * earSize;
  const earWidth = measured ? window.width * 0.39 * measured.unit * depthScale * earSize : headHalfDepth * 0.38 * earSize;
  const chart = recipe ? recipe.auricleMm : hm08.auricleMm!;
  const reference = recipe ? window : donor;
  const scaleZ = earWidth / (0.39 * reference.width), scaleY = earHeight / (0.68 * reference.height);
  const auricle: AuriclePlan | undefined = chart && { rows: chart, width: earWidth / 0.39, height: earHeight / 0.68,
    centerY: earY, centerZ: earZ, rowCenterFactor: measured ? 1 - depthScale : 0,
    scale: [measured ? scaleZ * headHW / headHD : scaleY, scaleY, scaleZ] };
  const cheekY = headAt(0.57).y;
  const cheekX = headAt(0.57).halfWidth * 0.82;
  const cheekZ = faceZAt(0.57, cheekX);
  const head: HeadSpec = {
    center: headCenter,
    boneOrigin: headBoneOrigin,
    crownY,
    chinY,
    height: headHeight,
    halfWidth: measured ? headAt(0.30).halfWidth : headHalfWidth,
    halfDepth: measured ? headAt(0.30).frontDepth : headHalfDepth,
    rings: measured ? headRings.map(r => headAt(r.t)) : headRings,
    eyeY,
    eyeX: eyeXBase,
    eyeZ: eyeZBase,
    eyeRadius,
    eyeTilt: eyeTiltRad,
    browY: browRing.y + headHeight * 0.055,
    browZ: faceZAt(0.39, eyeXBase) - h * 0.001,
    noseBaseY: crownY - 0.56 * headHeight,
    noseTipY,
    noseTipZ,
    noseBaseZ,
    noseHalfWidth,
    mouthY,
    mouthZ,
    mouthHalfWidth,
    lipThickness: params['head.lipThickness'],
    chinZ,
    jawHalfWidth: jawRing.halfWidth,
    auricle, earY,
    earX,
    earZ,
    earHeight,
    earWidth,
    cheekY,
    cheekX,
    cheekZ,
    planes,
    sectionAt: headAt,
    faceZAt,
  };

  // ── Landmarks ─────────────────────────────────────────────────────────────
  const landmarks = new Map<LandmarkId, LandmarkAnchor>();
  const lm = (id: LandmarkId, bone: BoneId, offset: Vector3): void => {
    landmarks.set(id, { bone, offset });
  };
  lm('crown', 'head', new Vector3(0, crownY - headBoneY, 0));
  lm('head.center', 'head', new Vector3(0, headCenterY - headBoneY, 0));
  lm('head.L', 'head', new Vector3(headHalfWidth + h * 0.004, headCenterY - headBoneY, -h * 0.002));
  lm('head.R', 'head', new Vector3(-headHalfWidth - h * 0.004, headCenterY - headBoneY, -h * 0.002));
  lm('jaw.L', 'head', new Vector3(jawRing.halfWidth, jawRing.y - headBoneY, 0));
  lm('jaw.R', 'head', new Vector3(-jawRing.halfWidth, jawRing.y - headBoneY, 0));
  lm('eye.L', 'head', new Vector3(eyeXBase + eyeRadius * 0.9, eyeY - headBoneY, eyeZBase + eyeRadius * 0.5));
  lm('eye.R', 'head', new Vector3(-eyeXBase - eyeRadius * 0.9, eyeY - headBoneY, eyeZBase + eyeRadius * 0.5));
  lm('nose.tip', 'head', new Vector3(0, noseTipY - headBoneY, noseTipZ));
  lm('neck', 'neck', new Vector3(0, 0, h * 0.028));
  const chestRing = torsoRings.reduce((a, b) => Math.abs(a.y - chestY) < Math.abs(b.y - chestY) ? a : b);
  const sternum = chestRing.outline!(0);
  lm('chest.front', 'chest', new Vector3(sternum.x, chestRing.y + (sternum.y ?? 0), chestRing.centerZ + sternum.z).sub(joints.get('chest')!));
  lm('belly.front', 'spine', new Vector3(0, -h * 0.012, waistFront + h * 0.008));
  for (const side of SIDES) {
    const s = sideSign(side);
    const arm = arms[side];
    const leg = legs[side];
    const hand = hands[side];
    const suffix = side;
    lm(`shoulder.${suffix}` as LandmarkId, `upperarm.${side}`, new Vector3(s * h * 0.035, -h * 0.008, 0));
    lm(`waist.${suffix}` as LandmarkId, 'spine', new Vector3(s * torsoRings[5 * shaftSteps].halfWidth, 0, 0));
    lm(`hip.${suffix}` as LandmarkId, 'hips', new Vector3(s * torsoRings[2 * shaftSteps].halfWidth, 0, 0));
    lm(`bicep.${suffix}` as LandmarkId, `upperarm.${side}`, new Vector3(s * arm.radiusAt(0.2), -arm.upperLength * 0.42, 0));
    lm(`forearm.${suffix}` as LandmarkId, `forearm.${side}`, new Vector3(s * arm.radiusAt(1.3), -arm.foreLength * 0.42, 0));
    lm(`thigh.${suffix}` as LandmarkId, `thigh.${side}`, new Vector3(s * leg.radiusAt(0.3), -leg.thighLength * 0.5, 0));
    lm(`knee.${suffix}` as LandmarkId, `shin.${side}`, new Vector3(s * h * 0.03, 0, 0));
    lm(`wrist.${suffix}` as LandmarkId, `hand.${side}`, new Vector3(s * h * 0.019, 0, 0));
    lm(`hand.${suffix}` as LandmarkId, `hand.${side}`, hand.direction.clone().multiplyScalar(hand.palmLength + h * 0.03));
    lm(`calf.${suffix}` as LandmarkId, `shin.${side}`, new Vector3(s * leg.radiusAt(1.2), -leg.shinLength * 0.4, 0));
    lm(`ankle.${suffix}` as LandmarkId, `foot.${side}`, new Vector3(s * h * 0.018, 0, 0));
    lm(`heel.${suffix}` as LandmarkId, `foot.${side}`, new Vector3(0, 0, -h * 0.04));
    lm(`toe.${suffix}` as LandmarkId, `toe.${side}`, new Vector3(0, 0, h * 0.015));
  }

  const plan: Anatomy = {
    build, measured, extremities,
    params,
    height: h,
    crownY,
    chinY,
    headHeight,
    headBoneY,
    neckBaseY,
    neckLength,
    shoulderY,
    hipY,
    kneeY,
    ankleY,
    waistY,
    chestY,
    crotchY,
    torsoBottomY,
    torsoTopY,
    shoulderHalfWidth: shoulderHalfWidth * build.shoulderSpan,
    neckRadius,
    torsoCage, torsoSectionAt, torsoRings, bust,
    shoulderOpening: { bottom: bottomOfArmhole * shaftSteps, top: bottomOfArmhole * shaftSteps + (topOfArmhole - bottomOfArmhole) * subdivisions },
    arms,
    legs,
    hands,
    feet,
    head,
    joints,
    parents,
    landmarks,
  };
  if (measured) placeMeasuredHandles(plan, measured);
  return plan;
}
