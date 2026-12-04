import { Box2, Vector2, Vector3 } from 'three';
import { digitAxes, digitStation, dorsalOfDigit, pathFromPoints } from '../src/core/digits';
import { FINGERS, type FingerId } from '../src/core/rig/bones';
import { PALM_STATIONS, type DigitBand, type DigitProfile, type ExtremityRecipe, type SkinBand } from '../src/core/recipes/extremities';
import { connectedContours, depthAtX, radiusAlong, sliceMesh, type Edge } from './cross-sections';
import type { ReferenceMesh, SurfaceMesh } from './reference-mesh';

const mm = (n: number) => Math.round(n * 100) / 100;
const rad = Math.PI / 180;

/** HM08's digit helpers trace the finger, but give its proximal and distal
 * links nearly equal lengths. Place the flexion pivots on that trace using
 * Hamilton & Dunsmuir's radiographic joint-to-tip proportions. */
export function fingerLandmarks(source: ReferenceMesh, name: FingerId) {
  const digit = FINGERS.indexOf(name) + 1;
  const raw = [1,2,3,4].map(i => {
    const key = `joint-l-finger-${digit}-${i}`, p = source.markers.get(key);
    if (!p) throw new Error('Missing finger landmark ' + key);
    return p;
  });
  if (name === 'thumb') return raw;
  const path = pathFromPoints(raw), ratio = name === 'pinky' ? 1 : 1.3;
  return [raw[0], digitStation(path, 0.5).center, digitStation(path, 0.5 + 0.5 * ratio / (1 + ratio)).center, raw[3]];
}

function nearestLoop(edges: Edge[], maxSpan = Infinity) {
  let winner: { loop: Edge[]; box: Box2; distance: number } | undefined;
  for (const loop of connectedContours(edges)) {
    const box = new Box2().setFromPoints(loop.flat());
    const size = box.getSize(new Vector2());
    if (Math.max(size.x, size.y) > maxSpan) continue;
    const distance = box.getCenter(new Vector2()).length();
    if (!winner || distance < winner.distance) winner = { loop, box, distance };
  }
  return winner;
}

function skinBand(mesh: SurfaceMesh, pivot: Vector3, tangent: Vector3, across: Vector3, back: Vector3,
  at: number, along: number, height: number, tilt: number, minAcross = -Infinity, closed = false): SkinBand {
  const cut = nearestLoop(sliceMesh(mesh, pivot, tangent, across, back));
  if (!cut) throw new Error('Missing skin contour at extremity station ' + at);
  const min = Math.max(minAcross, cut.box.min.x), max = cut.box.max.x;
  // Just inside each sidewall leaves two distinct corners for the shared web.
  const margin = (max - min) * 0.015;
  const lo = min + margin, hi = max - margin;
  const dorsal: number[] = [], pad: number[] = [];
  for (let i = 0; i <= 16; i++) {
    const hit = depthAtX(cut.loop, lo + (hi - lo) * i / 16);
    if (!hit) throw new Error(`Extremity section ${at} has no surface at column ${i}`);
    dorsal.push(mm(hit[0])); pad.push(mm(hit[1]));
  }
  const band: SkinBand = { at, along: mm(along), height: mm(height), tilt, min: mm(lo), max: mm(hi), dorsal, pad };
  if (closed) {
    const x = (min + max) / 2, [top, bottom] = depthAtX(cut.loop, x)!;
    const z = (top + bottom) / 2, origin = new Vector2(x, z);
    const centered: Edge[] = cut.loop.map(([a,b]) => [a.clone().sub(origin), b.clone().sub(origin)]);
    const spokeCount = 64;
    const radii = Array.from({ length: spokeCount }, (_, j) => radiusAlong(centered, 2 * Math.PI * j / spokeCount));
    // A missed ray leaves an open contour; the two measured sheets still
    // provide a complete cross-section for that station.
    if (radii.every((r): r is number => r !== undefined && r > 0)) band.outline = { x: mm(x), z: mm(z), radii: radii.map(mm) };
  }
  return band;
}

function digitProfile(mesh: SurfaceMesh, points: Vector3[], back: Vector3, largest: number): DigitProfile {
  const path = pathFromPoints(points);
  const bands: DigitBand[] = [];
  for (const t of [0.20, 0.30, 0.40, 0.48, 0.57, 0.66, 0.74, 0.82, 0.89, 0.94, 0.975]) {
    const { center, tangent } = digitStation(path, t);
    const axes = digitAxes(tangent, back, 'L');
    const cut = nearestLoop(sliceMesh(mesh, center, tangent, axes.across, axes.dorsal), largest);
    // Proximal digits merge with the palm/sole. The shared web supplies that
    // part of the surface; do not measure the whole hand as one finger.
    if (!cut || cut.distance > largest * 0.55) continue;
    const origin = cut.box.getCenter(new Vector2());
    for (const e of cut.loop) for (const p of e) p.sub(origin);
    const samples = Array.from({ length: 12 }, (_, i) => radiusAlong(cut.loop, Math.PI / 2 - 2 * Math.PI * i / 12));
    if (samples.some(v => v === undefined)) continue;
    bands.push({ t, x: mm(origin.x), z: mm(origin.y), radii: samples.map(v => mm(v!)) });
  }
  if (bands.length < 2) throw new Error('Fewer than two isolated digit sections at ' + points[0].toArray().join(', '));
  return { length: mm(path.segmentLengths.reduce((a, b) => a + b)), bands };
}

export function measureExtremities(source: ReferenceMesh): ExtremityRecipe {
  const marker = (name: string) => source.markers.get('joint-l-' + name)!;
  const wrist = marker('hand'), middle = marker('finger-3-1');
  const along = middle.clone().sub(wrist).normalize();
  const radial = marker('finger-2-1').clone().sub(marker('finger-5-1'));
  const knuckleSpan = radial.addScaledVector(along, -radial.dot(along)).length();
  radial.normalize();
  const palmar = along.clone().cross(radial).normalize(), across = radial.clone().negate(), back = palmar.clone().negate();
  const palmLength = wrist.distanceTo(middle);
  const palm = PALM_STATIONS.map(t =>
    skinBand(source, wrist.clone().addScaledVector(along, t * palmLength), along, across, back, t, t * palmLength, 0, 90,
      -knuckleSpan * (0.49 + 0.19 * Math.sin(Math.PI * t))));
  const fingers = Object.fromEntries(FINGERS.map(id => {
    const points = fingerLandmarks(source, id);
    return [id, digitProfile(source, points, dorsalOfDigit(palmar, radial, id === 'thumb'), id === 'thumb' ? 32 : 26)];
  })) as Record<FingerId, DigitProfile>;
  const ankle = marker('ankle');
  const feet = source.points.filter(p => p.x > 0 && p.y < ankle.y);
  const heel = Math.min(...feet.map(p => p.z)) - ankle.z;
  const footLength = Math.max(...feet.map(p => p.z)) - ankle.z - heel;
  const footWidth = Math.max(...feet.map(p => p.x)) - Math.min(...feet.map(p => p.x));
  const footAcross = new Vector3(1, 0, 0), up = new Vector3(0, 1, 0);
  const pivotY = ankle.y * 0.87, pivotZ = (marker('foot-1').z - ankle.z) * 0.89;
  const foreY = marker('toe-2-1').y;
  // The oblique sections turn from the vertical shin into the horizontal
  // forefoot around a pivot in the air above the instep.
  const angles = [0, 9, 20, 32, 45, 58, 70, 81, 90, 90, 90];
  const foot = [1.40, 1.25, 1.10, 0.98].map((factor, i) => {
    const y = ankle.y * factor;
    return skinBand(source, new Vector3(ankle.x, y, ankle.z), new Vector3(0,-1,0), footAcross,
      new Vector3(0,0,1), i * 0.04, 0, y, 0, -Infinity, true);
  }).concat(Array.from({ length: 21 }, (_, j) => {
    const i = j / 2, deg = (angles[Math.floor(i)] + angles[Math.ceil(i)]) / 2;
    const theta = deg * rad, sin = Math.sin(theta), cos = Math.cos(theta);
    const radius = pivotZ * (1 - sin) + (pivotY - foreY) * sin;
    const y = pivotY - radius * sin, z = pivotZ - radius * cos + Math.max(0, i - 8) * footLength * 0.041;
    return skinBand(source, new Vector3(ankle.x, y, ankle.z + z), new Vector3(0, -cos, sin), footAcross,
      new Vector3(0, sin, cos), 0.16 + i * 0.084, z, y, deg, -Infinity, true);
  }));
  const toes = [1, 2, 3, 4, 5].map(i => {
    const points = (i === 1 ? [1, 2, 3] : [1, 2, 3, 4]).map(j => marker(`toe-${i}-${j}`));
    if (points.length === 3) points.splice(2, 0, points[1].clone().lerp(points[2], 0.5));
    return { path: points.map(p => [mm(p.x - ankle.x), mm(p.z - ankle.z), mm(p.y)] as [number, number, number]),
      profile: digitProfile(source, points, up, i === 1 ? 38 : 26) };
  });
  return { palmLength: mm(palmLength), knuckleSpan: mm(knuckleSpan), palm, fingers, footLength: mm(footLength),
    footWidth: mm(footWidth), ankleHeight: mm(ankle.y), heel: mm(heel), foot, toes };
}
