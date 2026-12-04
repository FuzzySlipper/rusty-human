import { Vector3 } from 'three';
import { earBed } from './auricle';
import type { Anatomy, HeadRing, TorsoRing } from '../anatomy';
import { NEUTRAL_BUST_VOLUME, type HumanParams, type LandmarkId } from '../params';
import type { Side } from '../rig/bones';
import { gaussian, smoothstep } from '../mesh/geometry';
import { interpolate, lidHeights, limbAxis, limbRadii, patchDepth, radialAt, sectionAt, sectionDepth, skullRadius, skullSection, type SkullSection, type Marker, type MeasuredRecipe, type XYZ } from './measured';

/** Resolve a measured rest body into model metres. Shape edits are relative
 * to the donor at the public default settings. */
export class MeasuredBasis {
  readonly unit: number;
  readonly eyeLevel: number;
  readonly noseLevel: number;
  readonly earBed: ReturnType<typeof earBed>;
  private readonly headRows = new Map<number, SkullSection>();

  constructor(readonly recipe: MeasuredRecipe, readonly params: HumanParams) {
    this.unit = params['frame.height'] / recipe.heightMm;
    this.earBed = recipe.auricleMm ? earBed(recipe.earPatch) : recipe.earPatch;
    const chin = recipe.landmarksMm.chin[1];
    const span = recipe.heightMm - chin;
    this.eyeLevel = (recipe.heightMm - recipe.landmarksMm.eye[1]) / span;
    const lowerFace = recipe.head.filter(row => row.y > chin && row.y < recipe.landmarksMm.eye[1]);
    const tip = lowerFace.reduce((a, b) => a.centerZ + a.radii[0] > b.centerZ + b.radii[0] ? a : b);
    this.noseLevel = (recipe.heightMm - tip.y) / span;
  }

  fromMm(value: XYZ, side: Side = 'L'): Vector3 {
    return new Vector3(value[0] * (side === 'L' ? 1 : -1), value[1], value[2]).multiplyScalar(this.unit);
  }

  joint(id: Marker, side?: Side): Vector3 { return this.fromMm(this.recipe.landmarksMm[id], side); }

  limbScale(region: 'arm' | 'leg') {
    return this.unit * this.params[region === 'arm' ? 'body.armGirth' : 'body.legGirth']
      * (1 + (this.params['body.fat'] - 0.3) * 0.14 + (this.params['body.muscle'] - 0.42) * 0.14);
  }

  meanRadius(region: 'arm' | 'leg', t: number) {
    const radii = limbRadii(this.recipe[region], t);
    return this.limbScale(region) * radii.reduce((sum, r) => sum + r, 0) / radii.length;
  }

  limbRadius(region: 'arm' | 'leg', t: number, angle: number) {
    return this.limbScale(region) * radialAt(limbRadii(this.recipe[region], t), angle);
  }

  private headRow(t: number): SkullSection {
    let row = this.headRows.get(t);
    if (!row) {
      const height = this.recipe.heightMm;
      row = skullSection(this.recipe.head, height - t * (height - this.recipe.landmarksMm.chin[1]));
      if (this.headRows.size >= 256) this.headRows.clear();
      this.headRows.set(t, row);
    }
    return row;
  }

  private skullPoint(t: number, angle: number) {
    const p = this.params, row = this.headRow(t);
    const a = Math.acos(Math.max(-1, Math.min(1, Math.cos(angle))));
    const shell = skullRadius(row.radii, a), sin = Math.sin(a), cos = Math.cos(a);
    const anchor = this.recipe.landmarksMm.chin[2];
    const face = this.recipe.facePatch, ear = this.earBed;
    const frontBand = smoothstep(0.32, 0.55, cos) * smoothstep(0.22, 0.35, t) * (1 - smoothstep(0.87, 0.95, t));
    const sideBand = smoothstep(0.72, 0.88, sin);
    let radius = shell;
    // Intersect the finer depth fields along this same angular ray. Moving
    // one coordinate alone shears the grid where two charts meet.
    for (let iteration = 0; iteration < 5; iteration++) {
      const x = radius * sin, z = row.centerZ + radius * cos, y = row.y + row.tilt * (anchor - z);
      let adjustment = 0, weight = 0;
      if (frontBand > 0) {
        let depth = patchDepth(face, x, y);
        if (depth !== undefined) {
          const [cx, cy, cz] = this.recipe.landmarksMm.eye, [rx, ry, rz] = this.recipe.eyeRadiiMm;
          const sphere = 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2;
          const lid = sphere > 0 ? lidHeights(this.recipe.eyelidMm, x) : undefined;
          if (lid) {
            const globe = cz + rz * Math.sqrt(sphere), inside = Math.min(y - lid[0], lid[1] - y);
            depth = interpolate(Math.max(depth, globe + 0.48), globe - 0.85, smoothstep(-0.7, 0.8, inside));
          }
          const edge = face.uMin + (face.rows[0].length - 1) * face.du;
          const top = face.vMin + (face.rows.length - 1) * face.dv;
          const w = frontBand * smoothstep(0, 12, Math.min(edge - x, y - face.vMin, top - y));
          adjustment += (depth - z) * cos * w; weight += w;
        }
      }
      if (sideBand > 0) {
        const cz = ear.uMin + (ear.rows[0].length - 1) * ear.du / 2;
        const cy = ear.vMin + (ear.rows.length - 1) * ear.dv / 2;
        // Older supplied recipes own a projected depth field. Keep their
        // authored relief and size control when no folded chart was supplied.
        const size = this.recipe.auricleMm ? 1 : p['head.earSize'];
        const u = cz + (z - cz) / size, v = cy + (y - cy) / size;
        const depth = patchDepth(ear, u, v);
        if (depth !== undefined) {
          const w = sideBand * smoothstep(0, 10, Math.min(u - ear.uMin, 2 * cz - ear.uMin - u, v - ear.vMin, 2 * cy - ear.vMin - v));
          adjustment += (depth - x) * sin * w; weight += w;
        }
      }
      if (!weight) break;
      radius += Math.max(-12, Math.min(12, adjustment + (shell - radius) * (1 - Math.min(1, weight))));
    }
    const xMm = radius * sin, zMm = row.centerZ + radius * cos;
    const eyeX = this.recipe.landmarksMm.eye[0];
    const eye = gaussian(t - this.eyeLevel, 0.052) * gaussian(xMm - eyeX, 15);
    const nose = gaussian(t - this.noseLevel, 0.075) * gaussian(xMm, 13);
    const mouth = gaussian(t - 0.805, 0.055) * gaussian(xMm, 26);
    const front = smoothstep(0.05, 0.65, Math.cos(a));
    const headScale = this.unit * p['frame.headSize'];
    const width = p['head.width'] * (1 + smoothstep(0.56, 0.92, t) * (p['head.jawWidth'] - 1));
    const x = xMm + front * (eye * (eyeX * (p['head.eyeSpacing'] - 1) + (xMm - eyeX) * (p['head.eyeSize'] - 1))
      + xMm * (nose * (p['head.noseWidth'] - 1) + mouth * (p['head.mouthWidth'] - 1)));
    const rise = row.tilt * (anchor - zMm);
    const y = rise + front * (-(p['head.noseLength'] - 1) * 29 * nose
      + (p['head.lipThickness'] - 1) * (0.805 - t) * 185 * mouth
      + eye * (Math.tan(p['head.eyeTilt'] * Math.PI / 180) * (xMm - eyeX) + (p['head.eyeSize'] - 1) * (this.eyeLevel - t) * 200));
    const relief = nose * (p['head.noseTip'] - 0.5) * 16
      + gaussian(t - this.eyeLevel + 0.06, 0.035) * gaussian(xMm - eyeX, 18) * (p['head.brow'] - 0.4) * 11
      + gaussian(t - 0.56, 0.07) * gaussian(xMm - eyeX * 1.33, 18) * (p['head.cheekbones'] - 0.45) * 13
      + gaussian(t - 0.94, 0.06) * gaussian(xMm, 23) * (p['head.chin'] - 1) * 22;
    return { x: Math.sign(Math.sin(angle)) * x * width * headScale,
      y: y * headScale * p['head.height'], z: row.centerZ * this.unit + ((zMm - row.centerZ) * p['head.depth'] + relief * front) * headScale };
  }

  headDepth(t: number, x: number, front: boolean): number {
    let lo = 0, hi = Math.PI / 2;
    for (let i = 0; i < 12; i++) {
      const mid = (lo + hi) / 2;
      if (this.skullPoint(t, front ? mid : Math.PI - mid).x < Math.abs(x)) lo = mid; else hi = mid;
    }
    return this.skullPoint(t, front ? (lo + hi) / 2 : Math.PI - (lo + hi) / 2).z;
  }

  headSection(t: number, crown: number, height: number): HeadRing {
    const centerZ = this.headRow(t).centerZ * this.unit;
    const front = this.skullPoint(t, 0), back = this.skullPoint(t, Math.PI);
    return { t, y: crown - t * height, halfWidth: this.skullPoint(t, Math.PI / 2).x,
      frontDepth: front.z - centerZ, backDepth: centerZ - back.z, centerZ, exponent: 2,
      outline: angle => {
        const p = this.skullPoint(t, angle);
        return { x: p.x, y: p.y, z: p.z - centerZ };
      },
    };
  }

  trunkSection(ring: TorsoRing, hip: number, shoulder: number, neck: number): TorsoRing {
    const { landmarksMm } = this.recipe;
    const t = (ring.y - hip) / (shoulder - hip);
    const collar = Math.max(0, (ring.y - shoulder) / (neck - shoulder));
    const y = collar > 0 ? interpolate(landmarksMm.shoulder[1], landmarksMm.neck[1], collar)
      : interpolate(landmarksMm.hip[1], landmarksMm.shoulder[1], t);
    const row = sectionAt(this.recipe.trunk, y);
    const p = this.params;
    const fat = p['body.fat'] - 0.3, muscle = p['body.muscle'] - 0.42;
    const hipScale = p['body.hipWidth'] * (1 + fat * 0.10);
    const waistScale = p['body.waistWidth'] * (1 + fat * 0.21);
    const chestScale = p['body.chestWidth'] * (1 + muscle * 0.09 + fat * 0.07);
    const shaft = interpolate(hipScale, waistScale, smoothstep(0, 0.38, t));
    let widthScale = interpolate(shaft, chestScale, smoothstep(0.38, 0.78, t));
    widthScale = interpolate(widthScale, p['body.shoulderWidth'], smoothstep(0.8, 1, t));
    widthScale = interpolate(widthScale, p['body.neckGirth'], smoothstep(0, 1, collar));
    // Substantial chest edits build on the rib wall. Fade the donor's
    // original breast prominence into the new pectoral or bust contour.
    const bust = p['body.chestShape'];
    const sculpt = Math.min(1, p['body.heroicMuscle'] + p['body.hourglass']
      + (bust < NEUTRAL_BUST_VOLUME ? 1 - smoothstep(0, NEUTRAL_BUST_VOLUME, bust) : smoothstep(NEUTRAL_BUST_VOLUME, 0.85, bust)));
    const chestBand = sculpt * smoothstep(0.54, 0.68, t) * (1 - smoothstep(0.82, 1.0, t));
    const wallLow = chestBand > 0 ? sectionAt(this.recipe.trunk, interpolate(landmarksMm.hip[1], landmarksMm.shoulder[1], 0.55)) : undefined;
    const wallHigh = chestBand > 0 ? sectionAt(this.recipe.trunk, interpolate(landmarksMm.hip[1], landmarksMm.shoulder[1], 0.97)) : undefined;
    // The source abruptly reaches shoulder breadth where its arm joins the
    // torso. Continue the anterior rib width smoothly through that interval.
    const breastBed = smoothstep(NEUTRAL_BUST_VOLUME, 0.75, bust) * smoothstep(0.55, 0.69, t) * (1 - smoothstep(0.9, 0.99, t));
    const wallWidth = wallLow && wallHigh ? interpolate(wallLow.halfWidth, wallHigh.halfWidth, smoothstep(0.55, 0.97, t)) : row.halfWidth;
    const middle = (row.front[0] + row.back[0]) / 2;
    const frontScale = 1 + fat * 0.13 + (p['body.belly'] - 0.2) * 0.23 * gaussian(t - 0.37, 0.22)
      + (p['body.chestDepth'] - 1) * gaussian(t - 0.76, 0.22);
    const backScale = 1 + fat * 0.1 + (p['body.glutes'] - 0.45) * 0.20 * gaussian(t, 0.24);
    const halfWidth = row.halfWidth * this.unit * widthScale;
    return { ...ring, halfWidth, centerZ: middle * this.unit, exponent: 2,
      frontDepth: (row.front[0] - middle) * this.unit * frontScale, backDepth: (middle - row.back[0]) * this.unit * backScale,
      outline: angle => {
        const sin = Math.sin(angle), front = Math.cos(angle) >= 0;
        let depth = sectionDepth(row, sin, front);
        if (front && wallLow && wallHigh) {
          const wall = interpolate(sectionDepth(wallLow, sin, true), sectionDepth(wallHigh, sin, true), (t - 0.55) / 0.42);
          depth = interpolate(depth, wall, chestBand * smoothstep(0, 0.55, Math.cos(angle)));
        }
        const width = front && breastBed > 0
          ? interpolate(row.halfWidth, wallWidth, breastBed * smoothstep(0, 0.47, Math.cos(angle))) * this.unit * widthScale : halfWidth;
        return { x: width * sin, z: (depth - middle) * this.unit * (front ? frontScale : backScale) };
      },
    };
  }
}

/** The inspector follows the same sculpted surfaces as the generator. Convert
 * each rest-space sample to an offset on its existing named attachment bone. */
export function placeMeasuredHandles(plan: Anatomy, basis: MeasuredBasis) {
  const place = (id: LandmarkId, world: Vector3) => {
    const anchor = plan.landmarks.get(id)!;
    anchor.offset.copy(world).sub(plan.joints.get(anchor.bone)!);
  };
  const ringPoint = (ring: TorsoRing | HeadRing, angle: number) => {
    const p = ring.outline!(angle);
    return new Vector3(p.x, ring.y + (p.y ?? 0), ring.centerZ + p.z);
  };
  const trunkAt = (y: number) => plan.torsoRings.reduce((a, b) => Math.abs(a.y - y) < Math.abs(b.y - y) ? a : b);
  place('head.center', plan.head.center);
  place('crown', new Vector3(0, plan.crownY, plan.head.sectionAt(0).centerZ));
  place('nose.tip', ringPoint(plan.head.sectionAt(basis.noseLevel + (plan.params['head.noseLength'] - 1) * 0.14), 0));
  place('belly.front', ringPoint(trunkAt(plan.waistY), 0));
  for (const side of ['L', 'R'] as const) {
    const sign = side === 'L' ? 1 : -1, angle = sign * Math.PI / 2;
    const arm = plan.arms[side], leg = plan.legs[side];
    place(`head.${side}`, ringPoint(plan.head.sectionAt(0.36), angle));
    place(`jaw.${side}`, ringPoint(plan.head.sectionAt(0.83), angle));
    place(`eye.${side}`, new Vector3(sign * plan.head.eyeX, plan.head.eyeY, plan.head.eyeZ + plan.head.eyeRadius));
    place(`hip.${side}`, ringPoint(trunkAt(plan.hipY), angle));
    place(`waist.${side}`, ringPoint(trunkAt(plan.waistY), angle));
    for (const [label, region, t] of [['bicep','arm',0.43], ['forearm','arm',1.38], ['thigh','leg',0.40], ['calf','leg',1.34]] as const) {
      const axis = region === 'arm' ? limbAxis(arm.shoulder, arm.elbow, arm.wrist, t) : limbAxis(leg.hip, leg.knee, leg.ankle, t);
      const radius = (region === 'arm' ? arm : leg).radiusAt(t, Math.PI / 2);
      const point = axis.origin.addScaledVector(axis.u, radius * sign);
      if (region === 'leg') {
        const shaped = plan.build.pelvisPoint(point.x, point.y, point.z, plan.hipY, plan.shoulderY - plan.hipY, plan.height);
        point.x = shaped.x; point.z = shaped.z;
      }
      place(`${label}.${side}`, point);
    }
    place(`heel.${side}`, plan.feet[side].heel);
    place(`toe.${side}`, plan.feet[side].toeTip);
  }
}
