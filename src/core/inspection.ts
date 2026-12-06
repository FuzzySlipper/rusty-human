import { Bone, Box3, Matrix4, Mesh, SkinnedMesh, Vector3, type BufferGeometry } from 'three';
import type { HumanModel } from './human';
import { getSkinnedVertex8 } from './kernel/builder';

export interface Diagnostic {
  check: 'geometry' | 'weights' | 'winding' | 'seam' | 'rig' | 'pose' | 'clip' | 'hand';
  part: string;
  message: string;
}

type Point = [number, number, number];

function inwardTubeFaces(geometry: BufferGeometry): number {
  const grid = geometry.userData.tubeGrid as { rings: number; sides: number } | undefined;
  if (!grid || !geometry.index) return 0;
  const { rings, sides } = grid;
  const position = geometry.getAttribute('position');
  const p = new Vector3(), a = new Vector3(), b = new Vector3(), c = new Vector3(), radial = new Vector3();
  const centers = Array.from({ length: rings }, (_, r) => {
    const center = new Vector3();
    for (let i = 0; i < sides; i++) center.add(p.fromBufferAttribute(position, r * sides + i));
    return center.divideScalar(sides);
  });
  let inward = 0;
  for (let i = 0; i < (rings - 1) * sides * 6; i += 3) {
    const ia = geometry.index.getX(i), ib = geometry.index.getX(i + 1), ic = geometry.index.getX(i + 2);
    a.fromBufferAttribute(position, ia); b.fromBufferAttribute(position, ib); c.fromBufferAttribute(position, ic);
    radial.copy(a).add(b).add(c).sub(centers[Math.floor(ia / sides)])
      .sub(centers[Math.floor(ib / sides)]).sub(centers[Math.floor(ic / sides)]);
    if (b.sub(a).cross(c.sub(a)).dot(radial) <= 0) inward++;
  }
  return inward;
}

/** Sample the current skin in human-root space. Safe on a posed instance in
 * a transformed scene, and entirely independent of a renderer. */
export function inspectHuman(human: HumanModel) {
  human.root.updateWorldMatrix(true, false);
  human.root.updateMatrixWorld(true);
  const rootInverse = human.root.matrixWorld.clone().invert();
  const worldToModel = new Matrix4(), point = new Vector3();
  const bounds = new Box3();
  const issues: Diagnostic[] = [];
  const unusableSkin = new Set<Mesh>();
  const parts: { name: string; vertices: number; triangles: number; skinned: boolean; bounds: { min: Point; max: Point } }[] = [];
  const totals = { meshes: 0, vertices: 0, triangles: 0, skinnedVertices: 0, bones: human.skeleton.skeleton.bones.length };
  human.root.traverse(object => {
    if (!(object instanceof Mesh)) return;
    const g = object.geometry;
    const positions = g.getAttribute('position'), normals = g.getAttribute('normal');
    const vertices = positions.count, triangles = (g.index?.count ?? vertices) / 3;
    const skinned = object instanceof SkinnedMesh;
    const partBounds = new Box3();
    totals.meshes++; totals.vertices += vertices; totals.triangles += triangles;
    const weights = g.getAttribute('skinWeight'), indices = g.getAttribute('skinIndex');
    const weights1 = g.getAttribute('WEIGHTS_1'), indices1 = g.getAttribute('JOINTS_1');
    const hasSkin = skinned && weights?.count === vertices && indices?.count === vertices
      && weights.itemSize === 4 && indices.itemSize === 4;
    const hasSkin8 = hasSkin && weights1?.count === vertices && indices1?.count === vertices
      && weights1.itemSize === 4 && indices1.itemSize === 4;
    let invalidWeights = skinned && !hasSkin ? vertices : 0;
    let invalidVertices = 0;
    worldToModel.multiplyMatrices(rootInverse, object.matrixWorld);
    for (let i = 0; i < vertices; i++) {
      if (hasSkin) {
        let sum = 0, bad = false;
        for (let j = 0; j < 4; j++) {
          const w = weights.getComponent(i, j), bone = indices.getComponent(i, j);
          sum += w;
          if (!Number.isFinite(w) || w < 0 || !Number.isInteger(bone) || bone < 0 || bone >= totals.bones) bad = true;
        }
        if (hasSkin8) {
          for (let j = 0; j < 4; j++) {
            const w = weights1.getComponent(i, j), bone = indices1.getComponent(i, j);
            sum += w;
            if (!Number.isFinite(w) || w < 0 || !Number.isInteger(bone) || bone < 0 || bone >= totals.bones) bad = true;
          }
        }
        if (bad || Math.abs(sum - 1) > 0.0005) { invalidWeights++; continue; }
      } else if (skinned) continue;
      (hasSkin8 && object instanceof SkinnedMesh ? getSkinnedVertex8(object, i, point) : object.getVertexPosition(i, point))
        .applyMatrix4(worldToModel);
      if (!Number.isFinite(point.x + point.y + point.z) || !normals
        || !Number.isFinite(normals.getX(i) + normals.getY(i) + normals.getZ(i))) invalidVertices++;
      else partBounds.expandByPoint(point);
    }
    bounds.union(partBounds);
    parts.push({ name: object.name, vertices, triangles, skinned, bounds: { min: partBounds.min.toArray(), max: partBounds.max.toArray() } });
    if (skinned) totals.skinnedVertices += vertices;
    if (invalidVertices) issues.push({ check: 'geometry', part: object.name, message: `${invalidVertices} non-finite vertices or normals` });
    if (invalidWeights) {
      unusableSkin.add(object);
      issues.push({ check: 'weights', part: object.name, message: `${invalidWeights} vertices have invalid skin data` });
    }
    const inward = inwardTubeFaces(g);
    if (inward) issues.push({ check: 'winding', part: object.name, message: `${inward} inward or collapsed bind faces` });
  });
  const seams = human.seams.map(seam => {
    const source = human.meshes[seam.sourcePart], target = human.meshes[seam.targetPart];
    const part = seam.sourcePart + ' / ' + seam.targetPart;
    const a = new Vector3(), b = new Vector3();
    if (unusableSkin.has(source) || unusableSkin.has(target)) return { part, pairs: 0, maxGapMetres: null };
    let maxGapMetres = 0;
    seam.sourceIndices.forEach((v, i) => {
      source.getVertexPosition(v, a);
      target.getVertexPosition(seam.targetIndices[i], b);
      maxGapMetres = Math.max(maxGapMetres, a.distanceTo(b));
    });
    if (!(maxGapMetres < 0.00001)) issues.push({ check: 'seam', part, message: `joint rim gap ${maxGapMetres} m` });
    return { part, pairs: seam.sourceIndices.length, maxGapMetres };
  });
  const joints = [...human.skeleton.bones].map(([name, bone]) => {
    const parent = bone.parent instanceof Bone ? bone.parent.name : null;
    const index = human.skeleton.boneIndex.get(name)!;
    const liveMismatch = human.skeleton.mpfbRig
      ? human.skeleton.skeleton.bones[index] !== bone
      : parent !== human.anatomy.parents.get(name) || bone.name !== name || human.skeleton.skeleton.bones[index] !== bone;
    if (liveMismatch) {
      issues.push({ check: 'rig', part: name, message: 'live name, parent or skin index differs from the rig definition' });
    }
    return { name, nativeName: bone.name, parent, index, rest: human.anatomy.joints.get(name)!.toArray() as Point,
      current: bone.getWorldPosition(point).applyMatrix4(rootInverse).toArray() as Point };
  });
  return {
    rigProfile: human.rigProfile, surfaceMode: human.surfaceMode, quality: human.quality, heightMetres: human.anatomy.height,
    basis: human.skeleton.mpfbRig ? 'mpfb' : human.anatomy.measured?.recipe.id ?? 'procedural',
    totals, bounds: { min: bounds.min.toArray() as Point, max: bounds.max.toArray() as Point },
    parts, joints, sockets: Object.keys(human.sockets), seams, issues,
    ...(human.editLine ? { editLine: human.editLine } : {}),
  };
}

/** The studio's seat guide meets the lowest posed pelvis vertex over the
 * seat footprint. Coordinates are in metres in the generator's model frame. */
export function seatedSupport(human: HumanModel) {
  human.root.updateMatrixWorld(true);
  const hip = human.root.worldToLocal(human.skeleton.bones.get('hips')!.getWorldPosition(new Vector3()));
  const h = human.anatomy.height;
  const torso = human.meshes['body.torso'] ?? human.meshes['body.skin'], p = new Vector3();
  const use8 = Boolean(human.skeleton.mpfbRig && torso instanceof SkinnedMesh);
  const width = h * 0.29, depth = h * 0.23;
  let seatY = Infinity;
  for (let i = 0; i < torso.geometry.getAttribute('position').count; i++) {
    if (use8) getSkinnedVertex8(torso as SkinnedMesh, i, p);
    else torso.getVertexPosition(i, p);
    if (Math.abs(p.x - hip.x) < width / 2 && Math.abs(p.z - hip.z) < depth / 2 && p.y > hip.y - h * 0.22) {
      seatY = Math.min(p.y, seatY);
    }
  }
  return { x: hip.x, z: hip.z, height: seatY, width, depth };
}
