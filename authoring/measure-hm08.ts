import { Box3, Vector3 } from 'three';
import { FINGERS } from '../src/core/rig/bones';
import { limbAxis, type BodySection, type SkullSection, type FeaturePatch, type LidColumn, type LimbSection, type Marker, type MeasuredRecipe, type XYZ } from '../src/core/recipes/measured';
import { measureAuricle } from './measure-auricle';
import { smoothstep } from '../src/core/mesh/geometry';
import { centralContour, depthAtX, frontSampler, radiusAlong, sliceMesh } from './cross-sections';
import type { ReferenceMesh, SurfaceMesh } from './reference-mesh';
import { fingerLandmarks, measureExtremities } from './measure-extremities';

export const HM08_SOURCE = 'https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/3dobjs/base.obj';

const jointGroups: Record<Marker, string> = {
  pelvis: 'pelvis', spine: 'spine-2', chest: 'spine-1', neck: 'neck', head: 'head', chin: 'jaw',
  eye: 'l-eye', clavicle: 'l-clavicle', shoulder: 'l-shoulder', elbow: 'l-elbow', wrist: 'l-hand',
  knuckle: 'l-finger-3-1', hip: 'l-upper-leg', knee: 'l-knee', ankle: 'l-ankle', ball: 'l-foot-1', toe: 'l-foot-2',
};
const mm = (n: number) => Math.round(n * 10) / 10;

export function measureSection(mesh: SurfaceMesh, y: number, columns: number, maxWidth = Infinity, centerX = 0): BodySection {
  const edges = centralContour(sliceMesh(mesh, new Vector3(centerX, y, 0)));
  if (!edges.length) throw new Error(`No central skin contour at ${y.toFixed(1)} mm; check orientation and the skin group.`);
  const points = edges.flat();
  const rightX = Math.max(...points.map(p => p.x)), leftX = Math.min(...points.map(p => p.x));
  const axis = centerX ? (rightX + leftX) / 2 : 0;
  const width = Math.min(maxWidth, (rightX - leftX) / 2);
  const front: number[] = [], back: number[] = [];
  for (let i = 0; i < columns; i++) {
    const x = width * Math.sin(Math.PI * i / (2 * (columns - 1))) * 0.99998;
    const left = depthAtX(edges, axis + x), right = depthAtX(edges, axis - x);
    const hits = [left, right].filter((v): v is [number, number] => !!v);
    if (!hits.length) throw new Error(`No skin intersection at x=${x.toFixed(1)}, y=${y.toFixed(1)} mm.`);
    front.push(mm(hits.reduce((s, v) => s + v[0], 0) / hits.length));
    back.push(mm(hits.reduce((s, v) => s + v[1], 0) / hits.length));
  }
  // The last angular sample closes the left and right edges of the loft.
  const end = front.length - 1;
  front[end] = back[end] = mm((front[end] + back[end]) / 2);
  return { y: mm(y), halfWidth: mm(width), ...(centerX ? { offsetX: mm(axis) } : {}), front, back };
}

function limb(mesh: SurfaceMesh, a: Vector3, b: Vector3, c: Vector3, stations: number[]): LimbSection[] {
  return stations.map(t => {
    const { origin, tangent, u, v } = limbAxis(a, b, c, t);
    const section = sliceMesh(mesh, origin, tangent, u, v);
    const radii = Array.from({ length: 16 }, (_, i) => {
      const radius = radiusAlong(section, i * Math.PI / 8);
      if (radius === undefined) throw new Error(`Open limb section at station ${t}, spoke ${i}; check joint markers against the skin.`);
      return mm(radius);
    });
    return { t, radii };
  });
}

function skull(mesh: ReferenceMesh, y: number, chin: Vector3): SkullSection {
  const t = (mesh.heightMm - y) / (mesh.heightMm - chin.y);
  // Oblique lower sections follow the jaw up to the occiput. A level cut
  // through the underside instead includes two outlines: chin and throat.
  const tilt = 0.30 * smoothstep(0.30, 1, t) * (1 - smoothstep(1, 1.11, t));
  const cut = sliceMesh(mesh, new Vector3(0, y, chin.z), new Vector3(0, 1, tilt));
  // Lips can separate at a station. The full exterior, including both lip
  // islands and the eyeballs, keeps the chart origin out of the mouth cavity.
  const contour = cut.concat(sliceMesh(mesh.eyes, new Vector3(0, y, chin.z), new Vector3(0, 1, tilt)));
  const depth = contour.flat().map(p => p.y);
  const center = (Math.max(...depth) + Math.min(...depth)) / 2;
  for (const edge of contour) for (const p of edge) p.y -= center;
  const radii = Array.from({ length: 65 }, (_, i) => {
    const a = Math.PI * i / 64;
    const hits = [radiusAlong(contour, a, 'outer'), radiusAlong(contour, -a, 'outer')].filter((v): v is number => v !== undefined);
    if (!hits.length) throw new Error(`No skull radius on row ${y.toFixed(1)}, spoke ${i}`);
    return mm(hits.reduce((sum, v) => sum + v, 0) / hits.length);
  });
  return { y: mm(y), tilt: Math.round(tilt * 10000) / 10000, centerZ: mm(center + chin.z), radii };
}

function measuredFeatures(source: ReferenceMesh, chin: Vector3, eye: Vector3, radii: XYZ) {
  const span = source.heightMm - chin.y;
  const makePatch = (u0: number, u1: number, v0: number, v1: number, cols: number, rows: number,
    sample: (u: number, v: number) => number | undefined): FeaturePatch => {
    const du = (u1 - u0) / (cols - 1), dv = (v1 - v0) / (rows - 1);
    const depths = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => {
      const z = sample(u0 + c * du, v0 + r * dv);
      return z === undefined ? null : mm(z);
    }));
    return { uMin: u0, vMin: v0, du, dv, rows: depths };
  };
  const xEnd = mm(eye.x * 1.98), y0 = mm(chin.y - span * 0.026), y1 = mm(eye.y + span * 0.13);
  const skin = frontSampler(source, 0, xEnd, y0 - 4, y1 + 4), globe = frontSampler(source.eyes, 0, xEnd, y0, y1);
  const facePatch = makePatch(0, xEnd, y0, y1, 37, 89, (x, y) => {
    let z = skin(x, y);
    if (z === undefined) return;
    const globeZ = globe(x, y);
    if (globeZ !== undefined) z = Math.max(z, globeZ);
    if (y > chin.y + 0.10 * span && y < chin.y + 0.28 * span && x < eye.x) {
      // A closed resting lip seam is shallower than the oral cavity visible
      // through a sub-millimetre opening in the reference.
      z = Math.max(z, Math.min(skin(x, y + 2.2) ?? z, skin(x, y - 2.2) ?? z) - 2.0);
    }
    return z;
  });
  const eyelidMm: LidColumn[] = [];
  for (let i = -13; i <= 13; i++) {
    const x = eye.x + radii[0] * i / 13, exposed: number[] = [];
    for (let j = -50; j <= 50; j++) {
      const y = eye.y + radii[1] * j / 50, z = globe(x, y);
      if (z !== undefined && z > (skin(x, y) ?? -Infinity)) exposed.push(y);
    }
    if (exposed.length) eyelidMm.push({ x: mm(x), lower: mm(exposed[0]), upper: mm(exposed[exposed.length - 1]) });
  }
  const sideMesh = { faces: source.faces, points: source.points.map(p => new Vector3(p.z, p.y, p.x)) };
  const z0 = mm(chin.z - 0.66 * span), z1 = mm(chin.z - 0.30 * span);
  const lo = mm(eye.y - span * 0.27), hi = mm(eye.y + span * 0.082);
  const earPatch = makePatch(z0, z1, lo, hi, 33, 35, frontSampler(sideMesh, z0, z1, lo, hi));
  const shoulder = source.markers.get('joint-l-shoulder')!;
  const topMesh = { faces: source.faces, points: source.points.map(p => new Vector3(p.x, p.z, p.y)) };
  const sx0 = mm(shoulder.x * 0.59), sx1 = mm(shoulder.x * 1.53);
  const sz0 = mm(shoulder.z - span * 0.32), sz1 = mm(shoulder.z + span * 0.32);
  const shoulderPatch = makePatch(sx0, sx1, sz0, sz1, 17, 17, frontSampler(topMesh, sx0, sx1, sz0, sz1));
  return { facePatch, earPatch, auricleMm: measureAuricle(source, earPatch), shoulderPatch, eyelidMm };
}

export function measureHm08(source: ReferenceMesh): MeasuredRecipe {
  const marker = (id: Marker) => {
    const group = 'joint-' + jointGroups[id], p = source.markers.get(group);
    if (!p) throw new Error(`Missing ${group}; this landmark locates the ${id} section.`);
    return p;
  };
  const landmarksMm = Object.fromEntries((Object.keys(jointGroups) as Marker[])
    .map(id => [id, marker(id).toArray().map(mm)])) as Record<Marker, XYZ>;
  const crown = source.heightMm, chin = marker('chin').y, eyes = marker('eye').y;
  const height = crown - chin;
  // Dense levels around the eyelids, nose and lip seam, fewer at the cranium.
  const levels = [chin - height * 0.10, chin - height * 0.06, chin - height * 0.03];
  for (let y = chin; y <= eyes + height * 0.14; y += height / 74) levels.push(y);
  for (const t of [0.71, 0.76, 0.81, 0.86, 0.90, 0.94, 0.967, 0.986, 0.997, 0.9998]) levels.push(chin + height * t);
  const head = levels.sort((a, b) => a - b).map(y => skull(source, y, marker('chin')));
  const hip = marker('hip').y, shoulder = marker('shoulder').y, neck = marker('neck').y;
  const midline = frontSampler(source, 0, 0, marker('knee').y, hip);
  let crotchMm = hip;
  for (let y = Math.ceil(marker('knee').y); y < hip; y += 0.5) if (midline(0, y) !== undefined) { crotchMm = y; break; }
  const pelvisPlane = hip - crown * 0.023;
  const ends = depthAtX(centralContour(sliceMesh(source, new Vector3(0, pelvisPlane, 0))), 0)!;
  const underside = { faces: source.faces, points: source.points.map(p => new Vector3(p.x, p.z, -p.y)) };
  const floorSample = frontSampler(underside, 0, 0, ends[1], ends[0]);
  const pelvisArchMm = Array.from({ length: 21 }, (_, i) => {
    const z = ends[0] + (ends[1] - ends[0]) * i / 20;
    return mm(Math.min(pelvisPlane, -(floorSample(0, z) ?? -pelvisPlane)));
  });
  const trunkLevels = [-0.18, -0.15, -0.125, -0.11, -0.08, -0.05, -0.025, ...Array.from({length: 49}, (_, i) => i / 48)]
    .map(t => hip + t * (shoulder - hip));
  for (const t of [0.20, 0.40, 0.60, 0.78, 1, 1.14]) trunkLevels.push(shoulder + t * (neck - shoulder));
  const trunk = trunkLevels.map(y => {
    // At the axilla one horizontal contour also encloses the arm. Its medial
    // region describes the trunk; the separate arm chart owns the deltoid.
    const t = Math.max(0, Math.min(1, (y - shoulder) / (neck - shoulder)));
    const width = Math.abs(marker('shoulder').x) * (1 - 0.60 * t * t);
    return measureSection(source, y, 21, y > hip + 0.79 * (shoulder - hip) ? width : Infinity);
  });
  // The proximal upper-arm slice must be below the axillary junction. Above
  // station 0.25 an inward ray can legitimately exit the opposite shoulder.
  const stations = [0.25, 0.32, 0.42, 0.52, 0.63, 0.75, 0.86, 0.94, 1, 1.07, 1.16, 1.28, 1.41, 1.55, 1.70, 1.82, 1.92, 2];
  const fingerJointsMm = Object.fromEntries(FINGERS.map(name =>
    [name, fingerLandmarks(source, name).map(p => p.toArray().map(mm))])) as MeasuredRecipe['fingerJointsMm'];
  const eyeBounds = new Box3().setFromPoints(source.eyes.points.filter(p => p.x > 0));
  const eyeRadiiMm = eyeBounds.getSize(new Vector3()).multiplyScalar(0.5).toArray().map(mm) as XYZ;
  const features = measuredFeatures(source, marker('chin'), marker('eye'), eyeRadiiMm);
  const foot = new Box3().setFromPoints(source.points.filter(p => p.x > 0 && p.y < marker('ankle').y));
  const footMm = { width: mm(foot.max.x - foot.min.x), heelZ: mm(foot.min.z), tipZ: mm(foot.max.z) };
  const ankle = marker('ankle');
  const ankleSections = [0.24, 0.34, 0.44, 0.54, 0.64, 0.74, 0.84, 0.94].map(t => measureSection(source, t * ankle.y, 13, Infinity, ankle.x));
  return { format: 'parahuman-sections/1', id: 'hm08', heightMm: crown, source: HM08_SOURCE, landmarksMm, fingerJointsMm, eyeRadiiMm, ...features, footMm, crotchMm, pelvisArchMm, head, trunk, ankleSections,
    extremities: measureExtremities(source),
    arm: limb(source, marker('shoulder'), marker('elbow'), marker('wrist'), stations),
    leg: limb(source, marker('hip'), marker('knee'), marker('ankle'), stations.filter(t => t >= 0.32)),
  };
}
