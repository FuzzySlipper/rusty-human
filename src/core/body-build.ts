import type { TorsoRing } from './anatomy';
import { heroicReferences, warriorFrontRelief, warriorPanelWidth } from './recipes/heroic';
import { NEUTRAL_BUST_VOLUME, type HumanParams } from './params';
import { gaussian, smoothstep, superellipse } from './mesh/geometry';

/** Shared mass displacement used by skin and by every garment shell. */
function torsoDriverOffset(
  angle: number,
  ring: { pec?: number; glute?: number; belly?: number; lat?: number },
  height: number,
  fat: number,
): { x: number; z: number } {
  const h = height;
  const side = Math.sign(Math.sin(angle));
  angle = Math.acos(Math.cos(angle));
  const pec = ring.pec ?? 0;
  const glute = ring.glute ?? 0;
  const belly = ring.belly ?? 0;
  const lat = ring.lat ?? 0;
  const front = Math.max(0, Math.cos(angle));
  let dx = 0;
  let dz = 0;

  if (pec > 0.001) {
    const lobe = gaussian(angle, 0.7) + gaussian(angle - 0.62, 0.33);
    const mass = lobe * pec * front;
    dz += mass * h * 0.0085;
    dz -= pec * h * 0.0075 * gaussian(angle, 0.14);
    dx += Math.sin(angle) * pec * h * 0.0025 * front;
  }
  if (belly > 0.001) {
    const mass = (gaussian(angle, 0.62) + gaussian(angle, 0.2) * 0.35) * belly;
    dz += mass * h * 0.012;
    if (fat > 0.5) dz += mass * (fat - 0.5) * h * 0.01;
  }
  if (glute > 0.001) {
    const mass = gaussian(angle - (Math.PI - 0.55), 0.36)
      + gaussian(angle - (Math.PI + 0.55), 0.36);
    dz -= mass * glute * h * 0.0135;
    dz += glute * h * 0.0035 * gaussian(angle - Math.PI, 0.12);
  }
  if (lat > 0.001) {
    dx += Math.sin(angle) * lat * h * 0.006 * gaussian(angle - Math.PI / 2, 0.55);
  }
  return { x: side * dx, z: dz };
}

/** Base procedural cage and localized relief. Clothes, handles and skin
 * consume the resulting section after the build controls have shaped it. */
export function proceduralTrunk(ring: TorsoRing, h: number, t: number, lowPelvis: number, params: HumanParams): TorsoRing {
  const fat = params['body.fat'];
  const shallowChest = (1 - smoothstep(0, NEUTRAL_BUST_VOLUME, params['body.chestShape']))
    * gaussian(t - 0.67, 0.12) * smoothstep(0.42, 0.54, t);
  return { ...ring, outline: angle => {
    const base = superellipse(angle, ring.halfWidth, ring.frontDepth, ring.backDepth, ring.exponent);
    const offset = torsoDriverOffset(angle, ring, h, fat);
    const back = Math.max(0, -Math.cos(angle)), front = Math.max(0, Math.cos(angle)), x = Math.abs(Math.sin(angle));
    const lumbar = Math.exp(-((t - 0.4) ** 2) / 0.008);
    const relief = 0.48 + params['body.muscle'] * (1 - fat);
    const abdomen = gaussian(t - 0.46, 0.14) * (gaussian(x - 0.30, 0.23) - 0.4 * gaussian(x, 0.095));
    const ribArch = gaussian(t - (0.48 + 0.13 * (1 - x)), 0.042) * gaussian(x - 0.45, 0.32);
    return { x: base.x + offset.x, y: -h * lowPelvis * (0.024 * front * front + 0.012 * back * back),
      z: base.z + offset.z - back * lumbar * (0.002 + fat * 0.004) * h + h * relief * front * (0.0065 * abdomen - 0.0048 * ribArch)
        - h * 0.007 * shallowChest * front * gaussian(x - 0.5, 0.28) };
  } };
}

/** Shape amounts are independent. The ordinary Muscle control also recruits
 * the local muscle bellies above its neutral value. */
export class BodyBuild {
  readonly muscle: number;
  readonly curves: number;
  private readonly bustVolume: number;
  readonly bustGain: number;
  readonly shoulderSpan: number;
  readonly heroic: number;
  private readonly definition: number;
  private readonly wideRibs: number;

  constructor(params: HumanParams) {
    this.heroic = params['body.heroicMuscle'];
    this.definition = this.heroic ** 2 * (1 - 0.60 * Math.max(0, params['body.fat'] - 0.30));
    this.muscle = this.heroic + 0.36 * Math.max(0, (params['body.muscle'] - 0.42) / 0.58);
    this.curves = params['body.hourglass'];
    this.bustVolume = params['body.chestShape'];
    const fullness = Math.max(0, (this.bustVolume - NEUTRAL_BUST_VOLUME) / (1 - NEUTRAL_BUST_VOLUME));
    this.bustGain = fullness * fullness * (2 - fullness);
    this.wideRibs = smoothstep(1, 1.12, params['body.chestWidth']);
    this.shoulderSpan = 1 + 0.16 * this.muscle - 0.050 * this.heroic ** 2 * (1 - this.curves) - 0.025 * this.curves * Math.max(0, 1 - this.muscle);
  }

  /** Multipliers in an arm or leg cross section. The angle is measured from
   * the front toward the outside on either limb. Tapers end before wrist/ankle. */
  limbGain(region: 'arm' | 'leg', t: number, angle: number) {
    const outer = Math.sin(angle), front = Math.cos(angle);
    if (region === 'arm') {
      const cap = gaussian(t - 0.16, 0.18) * (0.16 + 0.29 * (outer + 1) / 2);
      const biceps = gaussian(t - 0.53, 0.19) * (0.14 + 0.40 * Math.max(0, front));
      const triceps = gaussian(t - 0.45, 0.23) * (0.05 + 0.32 * Math.max(0, -front));
      const forearm = gaussian(t - 1.27, 0.20) * (0.14 + 0.08 * (outer + 1) / 2);
      // The deltoid inserts above the biceps belly. A shallow taper between
      // them keeps the upper arm readable at the upper end of the slider.
      const heads = gaussian(t - 0.18, 0.12) * (0.08 + 0.11 * Math.max(0, outer))
        - gaussian(t - 0.35, 0.105) * (0.095 + 0.12 * Math.max(0, outer))
        + gaussian(t - 0.57, 0.14) * 0.09 * Math.max(0, front);
      const axilla = 0.24 * gaussian(t - 0.23, 0.155) * smoothstep(0, 0.84, -outer);
      return 1 + this.definition * (heads - axilla) + this.muscle * (cap + biceps + triceps + forearm) * (1 - smoothstep(1.6, 1.9, t));
    }
    const thigh = smoothstep(0.20, 0.52, t) * gaussian(t - 0.48, 0.26), calf = gaussian(t - 1.31, 0.17);
    return 1 + this.muscle * (thigh * (0.13 + 0.12 * Math.max(0, front)) + calf * 0.14) * (1 - smoothstep(1.55, 1.8, t));
  }

  /** One spatial deformation spans the pelvis, glutes and outer thighs after
   * their sockets are joined. It fades out before the knee and upper ribcage. */
  pelvis(t: number) {
    const fade = smoothstep(-0.85, -0.64, t) * (1 - smoothstep(0.38, 0.60, t));
    const seat = gaussian(t + 0.12, t < -0.12 ? 0.36 : 0.20) * fade * this.curves;
    // Keep the dancer's lateral upper thigh independent of the longer
    // posterior glute curve. A single radius overfills the femur section.
    const hip = gaussian(t + 0.12, t < -0.12 ? 0.22 : 0.20) * fade * this.curves;
    const muscle = gaussian(t + 0.04, t < -0.04 ? 0.35 : 0.20) * fade * this.muscle;
    return { width: 1 + 0.218 * hip - 0.028 * muscle, front: 1 + 0.025 * seat + 0.012 * muscle,
      back: 1 + 0.155 * seat + 0.08 * muscle };
  }

  pelvisPoint(x: number, y: number, z: number, hipY: number, span: number, height: number) {
    const shape = this.pelvis((y - hipY) / span), anchor = height * 0.018;
    return { x: x * shape.width, z: anchor + (z - anchor) * (z > anchor ? shape.front : shape.back) };
  }

  pelvisSection(ring: TorsoRing, hipY: number, span: number, h: number): TorsoRing {
    const outline = (angle: number) => {
      const p = ring.outline!(angle);
      const shaped = this.pelvisPoint(p.x, ring.y + (p.y ?? 0), ring.centerZ + p.z, hipY, span, h);
      return { ...p, x: shaped.x, z: shaped.z - ring.centerZ };
    };
    return { ...ring, halfWidth: outline(Math.PI / 2).x, frontDepth: outline(0).z, backDepth: -outline(Math.PI).z, outline };
  }

  /** t runs from the hip joint to the shoulder joint. Width changes follow
   * the ribcage and pelvis. Paired anterior volumes blend into the sternum. */
  trunk(ring: TorsoRing, t: number, h: number, shoulderY: number, shoulderX: number): TorsoRing {
    const m = this.muscle, c = this.curves;
    const collar = 1 - smoothstep(0.99, 1.13, t);
    const waist = gaussian(t - 0.40, 0.16);
    const chest = gaussian(t - 0.84, 0.22) * collar;
    const lowerWaist = gaussian(t - 0.306, 0.123);
    const lowerRibs = gaussian(t - 0.63, 0.155) * (1 - smoothstep(0.70, 0.81, t));
    const obliques = gaussian(t - 0.42, 0.205) * (1 - smoothstep(0.65, 0.825, t));
    const width = 1 + m * (0.25 * chest - 0.045 * waist) + this.heroic * 0.105 * obliques
      + c * (0.09 * chest / (1 + 2 * m) - 0.143 * lowerWaist + 0.145 * lowerRibs / (1 + m));
    const source = heroicReferences.warrior.ratios;
    const refWaist = shoulderY * source.waistPerSupport, v = (t - 0.43) / 0.57;
    const panel = warriorPanelWidth(refWaist, shoulderY * source.shoulderPerSupport, v);
    const baseBust = c * smoothstep(0, NEUTRAL_BUST_VOLUME, this.bustVolume) * (1 - this.bustGain);
    // A wide ribcage has to taper underneath its shoulder joint on both
    // sides of the armhole, including when chest width and muscle are stacked.
    const armhole = smoothstep(0.57, 0.76, t) * (1 - smoothstep(0.99, 1.14, t));
    const clearance = this.wideRibs * armhole * Math.max(0, ring.halfWidth * width - shoulderX * 0.83);
    const outline = (angle: number) => {
      const base = ring.outline!(angle);
      const x = Math.sin(angle), cos = Math.cos(angle), front = Math.max(0, cos);
      const depth = 1 + m * (0.09 * chest - 0.04 * waist) + 0.055 * this.heroic * obliques - c * 0.075 * lowerWaist;
      const paired = (center: number, spread: number) => gaussian(x - center, spread) + gaussian(x + center, spread);
      const lateral = Math.abs(x);
      const lowerPole = 0.643 + 0.045 * lateral - 0.145 * gaussian(lateral - 0.54, 0.31);
      const bust = paired(0.575, 0.30) * gaussian(t - (0.658 + 0.048 * lateral), 0.15)
        * smoothstep(lowerPole - 0.031, lowerPole + 0.109, t);
      const pecBase = gaussian(t - (0.80 + 0.07 * x * x), 0.145);
      const insertion = 0.725 + 0.09 * lateral - 0.065 * gaussian(lateral - 0.42, 0.28);
      const pecShelf = smoothstep(insertion - 0.065, insertion + 0.070, t) * (1 - smoothstep(0.83, 1.07, t));
      const pec = paired(0.47, 0.34) * (pecBase + this.heroic * (pecShelf - pecBase));
      const detail = this.definition && front > 0 ? refWaist * this.definition * warriorFrontRelief(Math.abs(base.x * width) / panel, v)
        * smoothstep(0.08, 0.65, front) : 0;
      const flank = h * c * 0.010 * gaussian(t - 0.40, 0.19) * Math.max(0, -cos);
      const sternum = gaussian(x, 0.15) * gaussian(t - 0.68, 0.12);
      const clavicle = gaussian(t - (0.99 + 0.052 * lateral), 0.029) * gaussian(lateral - 0.48, 0.30);
      const z = base.z * depth - flank + detail + h * front * (bust * 0.035 * baseBust
        + 0.026 * m * pec - baseBust * 0.010 * sternum + 0.004 * this.definition * clavicle);
      const lateralBust = h * 0.011 * baseBust * x ** 3 * smoothstep(-0.55, 0.22, cos) * gaussian(t - 0.655, 0.105)
        * (1 - smoothstep(0.675, 0.84, t));
      const fullness = baseBust * bust * front;
      return { x: base.x * width + lateralBust + h * 0.029 * fullness * x
          - x * Math.sqrt(lateral) * clearance,
        y: (base.y ?? 0) - h * 0.009 * fullness, z };
    };
    return { ...ring, halfWidth: ring.halfWidth * width - clearance, frontDepth: outline(0).z, backDepth: -outline(Math.PI).z, outline };
  }
}
