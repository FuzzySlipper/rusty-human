import { Vector3 } from 'three';
import { limbFrame } from './recipes/measured';
import { warriorPanelWidth } from './recipes/heroic';
import { centralContour, connectedContours, depthAtX, radiusAlong, sliceMesh, type Edge, type SurfaceMesh } from './mesh/sections';

export type HeroicSubject = 'warrior' | 'dancer';
export interface TrunkFrame {
  floor: number;
  shoulder: number;
  waistBand: [number, number];
}
export interface LegAxis { hip: Vector3; knee: Vector3 }
export interface DancerFrame extends TrunkFrame { hip: number; legs: LegAxis[] }

const round = (v: number) => Math.round(v * 10000) / 10000;
const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
function median(values: number[]) {
  values.sort((a, b) => a - b);
  return (values[Math.floor((values.length - 1) / 2)] + values[Math.floor(values.length / 2)]) / 2;
}

function bounds(edges: Edge[]) {
  let left = Infinity, right = -Infinity;
  for (const edge of edges) for (const point of edge) {
    left = Math.min(left, point.x);
    right = Math.max(right, point.x);
  }
  return { left, right, width: right - left, mid: (right + left) / 2 };
}

/** Source and generated meshes use the same Y-up, toes-forward frame in mm.
 * Only the waist interval is searched. Outside it a belt or the ribcage
 * could silently become the reference waist. */
function torsoStudy(mesh: SurfaceMesh, frame: TrunkFrame) {
  const sample = (y: number) => sliceMesh(mesh, new Vector3(0, y, 0));
  const trunk = (y: number) => {
    const edges = centralContour(sample(y));
    return { y, edges, ...bounds(edges) };
  };
  const [low, high] = frame.waistBand;
  const candidates = Array.from({ length: 21 }, (_, i) => trunk(low + (high - low) * i / 20));
  const waist = candidates.filter(r => r.width > 0).sort((a, b) => a.width - b.width)[0];
  if (!waist) throw new Error('No central torso contour inside the registered waist band.');
  const at = (y: number) => {
    const section = trunk(y);
    if (section.width <= 0) throw new Error('Missing central torso section at ' + y.toFixed(1) + ' mm.');
    return section;
  };
  return { sample, at, waist, rise: frame.shoulder - waist.y };
}

export function measureWarriorSilhouette(mesh: SurfaceMesh, frame: TrunkFrame) {
  const { at, waist, rise } = torsoStudy(mesh, frame);
  const support = frame.shoulder - frame.floor;
  const caps = [-0.008, 0, 0.008].map(offset => at(frame.shoulder + offset * support).width);
  const shoulder = median(caps);
  const prominence = (v: number, across: number) => {
    const row = at(waist.y + v * rise);
    const x = warriorPanelWidth(waist.width, shoulder, v) * across;
    const left = depthAtX(row.edges, row.mid - x), right = depthAtX(row.edges, row.mid + x);
    const center = depthAtX(row.edges, row.mid);
    if (!left || !right || !center) throw new Error('Missing anterior skin at the paired warrior muscle probes.');
    return ((left[0] + right[0]) / 2 - center[0]) / waist.width;
  };
  return {
    waistY: waist.y, waistCenterX: waist.mid, waistWidth: waist.width, shoulderWidth: shoulder,
    ratios: {
      shoulderPerSupport: round(shoulder / support), waistPerSupport: round(waist.width / support),
      shoulderToWaist: round(shoulder / waist.width),
      pecReliefPerWaist: round(mean([0.62, 0.72, 0.82].map(v => prominence(v, 0.55)))),
      abReliefPerWaist: round(mean([0.04, 0.18, 0.32].map(v => prominence(v, 0.32)))),
    },
  };
}

export function measureDancerSilhouette(mesh: SurfaceMesh, frame: DancerFrame) {
  const { sample, at, waist, rise } = torsoStudy(mesh, frame);
  const gap = frame.shoulder - frame.hip;
  const bust = [0.35, 0.39, 0.43, 0.47].map(v => at(waist.y + rise * v));
  const hips = [-0.14, -0.10, -0.06, -0.02, 0.02].map(v => at(frame.hip + gap * v));
  const bilateral = (row: typeof waist, fraction: number, front: boolean) => {
    const x = fraction * row.width / 2;
    const l = depthAtX(row.edges, row.mid - x), r = depthAtX(row.edges, row.mid + x);
    if (!l || !r) throw new Error('Missing paired torso skin at ' + row.y.toFixed(1) + ' mm.');
    return (l[front ? 0 : 1] + r[front ? 0 : 1]) / 2;
  };
  // Off-centre rays avoid the hanging front/back panels. For the thighs,
  // follow the contour enclosing the femur, which also excludes the hands.
  const bustLead = mean(bust.map(r => bilateral(r, 0.52, true))) - bilateral(waist, 0.52, true);
  const seatLead = bilateral(waist, 0.70, false) - Math.min(...hips.map(r => bilateral(r, 0.70, false)));
  const thighs = frame.legs.flatMap(({ hip, knee }) => [0.36, 0.42, 0.48].map(t => {
    const axis = hip.clone().lerp(knee, t);
    const leg = connectedContours(sample(axis.y)).find(loop => {
      const z = depthAtX(loop, axis.x);
      return z && z[0] >= axis.z && z[1] <= axis.z;
    });
    if (!leg) throw new Error('No skin surrounding the upper-thigh axis at ' + axis.y.toFixed(1) + ' mm.');
    const range = bounds(leg);
    return (axis.x > 0 ? range.right - axis.x : axis.x - range.left) / hip.distanceTo(knee);
  }));
  return { ratios: {
    bustToWaist: round(median(bust.map(r => r.width)) / waist.width),
    hipToWaist: round(Math.max(...hips.map(r => r.width)) / waist.width),
    bustLeadPerWaist: round(bustLead / waist.width), seatLeadPerWaist: round(seatLead / waist.width),
    waistLevel: round((waist.y - frame.hip) / gap), outerThighPerFemur: round(mean(thighs)),
  } };
}


/** Only the exposed lateral half of each thigh is observed. Each radius is
 * measured perpendicular to the femur and normalized by its length. */
export function measureOuterThighs(mesh: SurfaceMesh, legs: LegAxis[]) {
  const angles = [30, 60, 90, 120, 150];
  const stations = [0.34, 0.42, 0.50, 0.58, 0.66, 0.74, 0.82, 0.90];
  const rows = stations.map(t => {
    const both = legs.map(({ hip, knee }) => {
      const axis = knee.clone().sub(hip), length = axis.length();
      axis.normalize();
      const { u, v } = limbFrame(axis), sign = hip.x > 0 ? 1 : -1;
      const contour = sliceMesh(mesh, hip.clone().lerp(knee, t), axis, u, v);
      return angles.map(degrees => {
        const radius = radiusAlong(contour, sign * degrees * Math.PI / 180);
        if (radius === undefined) throw new Error('Missing outer-thigh surface at femur station ' + t);
        return radius / length;
      });
    });
    return angles.map((_, i) => round(mean(both.map(row => row[i]))));
  });
  return { angles, stations, rows };
}
