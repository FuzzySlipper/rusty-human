import { Box3, Vector3 } from 'three';
import { join } from 'node:path';
import { measureDancerSilhouette, measureOuterThighs, measureWarriorSilhouette, type HeroicSubject } from '../src/core/heroic-profile';
import { connectedContours, sliceMesh, type Edge, type SurfaceMesh } from '../src/core/mesh/sections';
import { readBodyReference } from './body-reference';
import { measureWarriorRelief } from './warrior-relief';

const files = { warrior: 'warrior character 3d model.glb', dancer: 'dancer.glb' };
const up = new Vector3(0, 1, 0);
const round = (value: number) => Math.round(value * 10000) / 10000;

function ankleAxis(edges: Edge[]) {
  const legs = connectedContours(edges).map(loop => {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity, length = 0;
    for (const [a, b] of loop) {
      minX = Math.min(minX, a.x, b.x); maxX = Math.max(maxX, a.x, b.x);
      minZ = Math.min(minZ, a.y, b.y); maxZ = Math.max(maxZ, a.y, b.y);
      length += a.distanceTo(b);
    }
    return { center: new Vector3((minX + maxX) / 2, 0, (minZ + maxZ) / 2), length };
  }).sort((a, b) => b.length - a.length);
  if (legs.length < 2) throw new Error('Two ankle contours are needed to identify the toe-facing direction.');
  return { midpoint: legs[0].center.clone().lerp(legs[1].center, 0.5), across: legs[0].center.clone().sub(legs[1].center).normalize() };
}

/** Orient the model from ankle spacing and the longer end of the soles. */
export function footFrame(surface: SurfaceMesh) {
  const bounds = new Box3().setFromPoints(surface.points), floor = bounds.min.y, height = bounds.max.y - floor;
  const ankles = ankleAxis(sliceMesh(surface, new Vector3(0, floor + 0.097 * height, 0)));
  const forward = ankles.across.clone().cross(up).normalize();
  const soles = [0.014, 0.020, 0.026].map(t => sliceMesh(surface, new Vector3(0, floor + t * height, 0)));
  const reaches = [0, 0];
  for (const section of soles) {
    const depths = section.flat().map(p => (p.x - ankles.midpoint.x) * forward.x + (p.y - ankles.midpoint.z) * forward.z);
    reaches[0] += Math.max(...depths); reaches[1] -= Math.min(...depths);
  }
  if (reaches[1] > reaches[0]) { forward.negate(); reaches.reverse(); }
  return { origin: new Vector3(ankles.midpoint.x, floor, ankles.midpoint.z), across: up.clone().cross(forward),
    forward, height, toeVsHeel: round(reaches[0] / reaches[1]) };
}

async function registerReference(directory: string, subject: HeroicSubject) {
  const { surface, bones } = await readBodyReference(join(directory, files[subject]));
  const { origin, across, forward, height, toeVsHeel } = footFrame(surface);
  const align = (p: Vector3) => {
    const q = p.clone().sub(origin);
    p.set(q.dot(across), q.y, q.dot(forward));
  };
  surface.points.forEach(align);
  bones.forEach(align);
  return { surface, height, bones, forward: forward.toArray().map(round), toeVsHeel };
}

/** Fit the centres of the exposed upper arms, above the bracers and below
 * the axilla. Averaging sides removes a small stance asymmetry. */
function visibleArmAngle(surface: SurfaceMesh, height: number) {
  const stations = Array.from({ length: 13 }, (_, i) => {
    const y = height * (0.625 + i * 0.0045);
    const arms = connectedContours(sliceMesh(surface, new Vector3(0, y, 0))).flatMap(loop => {
      const xs = loop.flat().map(p => p.x), lo = Math.min(...xs), hi = Math.max(...xs);
      return hi - lo > height * 0.035 && lo * hi > 0 ? [Math.abs(lo + hi) / 2] : [];
    });
    return arms.length === 2 ? { y, x: (arms[0] + arms[1]) / 2 } : undefined;
  }).filter(row => row !== undefined);
  if (stations.length < 2) throw new Error('No pair of bare upper arms for registering the warrior shoulder measurement.');
  const meanY = stations.reduce((s, r) => s + r.y, 0) / stations.length;
  const slope = stations.reduce((s, r) => s + (r.y - meanY) * r.x, 0) / stations.reduce((s, r) => s + (r.y - meanY) ** 2, 0);
  return Math.atan(-slope) * 180 / Math.PI;
}
function armAngle(shoulder: Vector3, elbow: Vector3) {
  return Math.atan2(Math.abs(elbow.x - shoulder.x), shoulder.y - elbow.y) * 180 / Math.PI;
}

export async function measureHeroicExamples(directory: string) {
  const warrior = await registerReference(directory, 'warrior');
  // No rig: the marked transverse plane crosses both bare deltoids. The
  // visible belt ends below 0.63 of the source's ground-to-helmet bounds.
  const h = warrior.height;
  const cap = h * 0.785;
  const w = measureWarriorSilhouette(warrior.surface, { floor: 0, shoulder: cap, waistBand: [0.638 * h, 0.672 * h] });
  const dancer = await registerReference(directory, 'dancer');
  const joint = (name: string) => {
    const p = dancer.bones.get('mixamorig' + name);
    if (!p) throw new Error('Missing dancer joint for torso registration: ' + name);
    return p;
  };
  const legs = ['Left', 'Right'].map(side => ({ hip: joint(side + 'UpLeg'), knee: joint(side + 'Leg') }));
  const hip = (legs[0].hip.y + legs[1].hip.y) / 2, shoulder = (joint('LeftArm').y + joint('RightArm').y) / 2;
  const d = measureDancerSilhouette(dancer.surface, { floor: 0, hip, shoulder, legs, waistBand: [hip + 0.27 * (shoulder - hip), hip + 0.42 * (shoulder - hip)] });
  return {
    warrior: { armAngleDegrees: round(visibleArmAngle(warrior.surface, h)), forward: warrior.forward,
      toeVsHeel: warrior.toeVsHeel, ratios: w.ratios,
      frontRelief: measureWarriorRelief(warrior.surface, w.waistY, cap, w.waistWidth, w.shoulderWidth, w.waistCenterX) },
    dancer: { armAngleDegrees: round(armAngle(joint('LeftArm'), joint('LeftForeArm'))), forward: dancer.forward,
      toeVsHeel: dancer.toeVsHeel, ratios: d.ratios, outerThigh: measureOuterThighs(dancer.surface, legs) },
  };
}

/** Keep one row per anterior station so a recipe edit has a legible diff. */
export function formatHeroicExamples(recipe: Awaited<ReturnType<typeof measureHeroicExamples>>) {
  return JSON.stringify(recipe, null, 2).replace(/\[\s*[-\d.]+(?:,\s*[-\d.]+)*\s*\]/g, row => row.replace(/\s/g, '')) + '\n';
}
