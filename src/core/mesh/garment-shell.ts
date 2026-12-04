import { Vector3, type BufferGeometry, type Mesh } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId } from '../rig/bones';
import type { GarmentPart } from './clothes';
import { MeshBuilder, smoothstep } from './geometry';

/** Cut a fitted shell on the actual bind surface. Duplicate skin rims
 * already share positions, normals and weights, so the pieces meet in motion. */
function cutShell(geometry: BufferGeometry, boneIndex: ReadonlyMap<BoneId, number>, bones: BoneId[],
  distance: (i: number) => number, ease: number, indexLimit = geometry.index!.count) {
  const pos = geometry.getAttribute('position'), normal = geometry.getAttribute('normal'), uv = geometry.getAttribute('uv');
  const joints = geometry.getAttribute('skinIndex'), weights = geometry.getAttribute('skinWeight'), faces = geometry.index!;
  const builder = new MeshBuilder(boneIndex), cache = new Map<number, number>();
  const signed = Float64Array.from({ length: pos.count }, (_, i) => distance(i));
  const p = new Vector3(), n = new Vector3(), other = new Vector3();
  builder.shadingNormals = [];
  const vertex = (a: number, b = a) => {
    const key = Math.min(a, b) * pos.count + Math.max(a, b);
    const found = cache.get(key);
    if (found !== undefined) return found;
    const t = a === b ? 0 : signed[a] / (signed[a] - signed[b]);
    n.fromBufferAttribute(normal, a).lerp(other.fromBufferAttribute(normal, b), t).normalize();
    p.fromBufferAttribute(pos, a).lerp(other.fromBufferAttribute(pos, b), t);
    const fold = Math.sin(26 * p.y + 18 * p.x) * Math.cos(21 * p.z);
    p.addScaledVector(n, ease * (1 + 0.07 * fold));
    const skin = [a, b].flatMap((i, end) => [0, 1, 2, 3].map(k => ({
      bone: bones[joints.getComponent(i, k)], weight: weights.getComponent(i, k) * (end ? t : 1 - t),
    })));
    const edge = a === b ? signed[a] : 0;
    const shade = 0.985 + 0.008 * fold - 0.045 * (1 - smoothstep(0, 0.008, edge));
    const id = builder.vertex(p.x, p.y, p.z, uv.getX(a) + t * (uv.getX(b) - uv.getX(a)),
      uv.getY(a) + t * (uv.getY(b) - uv.getY(a)), [shade, shade, shade], skin);
    builder.shadingNormals!.push(n.x, n.y, n.z);
    cache.set(key, id);
    return id;
  };
  for (let i = 0; i < indexLimit; i += 3) {
    const polygon: number[] = [];
    for (let j = 0; j < 3; j++) {
      const a = faces.getX(i + j), b = faces.getX(i + (j + 1) % 3);
      if (signed[a] >= 0) polygon.push(vertex(a));
      if (signed[a] * signed[b] < 0) polygon.push(vertex(a, b));
    }
    for (let j = 1; j < polygon.length - 1; j++) builder.triangle(polygon[0], polygon[j], polygon[j + 1]);
  }
  return builder;
}

export function buildFittedGarments(anatomy: Anatomy, boneIndex: ReadonlyMap<BoneId, number>,
  skin: Record<string, Mesh>, cageIndexCount: number): GarmentPart[] {
  const parts: GarmentPart[] = [], { params, height: h, hipY, waistY, neckBaseY } = anatomy;
  const top = params['outfit.top'], bottom = params['outfit.bottom'], loose = 1 - params['outfit.fit'];
  const shirtEase = h * (0.007 + 0.010 * loose), pantEase = h * (0.003 + 0.006 * loose);
  const bones: BoneId[] = [];
  for (const [id, i] of boneIndex) bones[i] = id;
  const torso = skin['body.torso'].geometry, pos = torso.getAttribute('position');
  const add = (part: string, material: 'top' | 'bottom', builder: MeshBuilder) =>
    parts.push({ name: 'outfit.' + part, part, material, builder });
  if (top !== 'none') {
    const tank = top === 'tank', collar = neckBaseY - h * (tank ? 0.023 : 0.001);
    const hem = hipY + h * 0.006;
    add('top', 'top', cutShell(torso, boneIndex, bones, i => {
      const y = pos.getY(i);
      const scoop = h * (tank ? 0.038 : 0.011) * Math.max(0, Math.min(1, pos.getZ(i) / (h * 0.060)));
      return Math.min(y - hem, collar - scoop - y);
    }, shirtEase, tank ? cageIndexCount : undefined));
  }
  if (bottom !== 'none') {
    add('bottom', 'bottom', cutShell(torso, boneIndex, bones, i => waistY + h * 0.012 - pos.getY(i), pantEase));
  }

  for (const side of ['L', 'R'] as const) {
    for (const region of ['arm', 'leg'] as const) {
      const arm = region === 'arm';
      if (arm ? top === 'none' || top === 'tank' : bottom === 'none') continue;
      const geom = skin[`body.${region}.${side}`].geometry, positions = geom.getAttribute('position');
      const { sides, rings } = geom.userData.tubeGrid as { sides: number; rings: number };
      const start = arm ? anatomy.arms[side].shoulder : anatomy.legs[side].hip;
      const joint = arm ? anatomy.arms[side].elbow : anatomy.legs[side].knee;
      const end = arm ? anatomy.arms[side].wrist : anatomy.legs[side].ankle;
      const upper = joint.clone().sub(start);
      const lower = end.clone().sub(joint);
      const short = arm ? top === 'tee' : bottom === 'shorts';
      const length = short ? upper.length() * (arm ? 0.56 : 0.82) : lower.length() * (arm ? 0.91 : 0.94);
      const axis = (short ? upper : lower).normalize(), origin = short ? start : joint;
      const center = new Vector3(), point = new Vector3();
      const cuts = Array.from({ length: rings }, (_, r) => {
        center.set(0, 0, 0);
        for (let j = 0; j < sides; j++) center.add(point.fromBufferAttribute(positions, r * sides + j));
        return length - center.divideScalar(sides).sub(origin).dot(axis);
      });
      add((arm ? 'sleeve.' : 'pant.') + side, arm ? 'top' : 'bottom',
        cutShell(geom, boneIndex, bones, i => cuts[Math.floor(i / sides)], arm ? shirtEase : pantEase));
    }
  }
  return parts;
}
