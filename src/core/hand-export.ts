import { Bone, Group, Matrix3, Matrix4, Quaternion, QuaternionKeyframeTrack, Skeleton, SkinnedMesh, Vector3 } from 'three';
import { exportGLB } from './export';
import type { HumanModel } from './human';
import { handBones, type BoneId, type Side } from './rig/bones';

/** Rebase the fitted skin, joint rest frames and clip together. The wrist
 * is the attachment origin, +Y runs toward the fingers and +Z faces the
 * palm. The existing open wrist rim is suitable for a cuff or skin join. */
export async function exportHandGLB(human: HumanModel, side: Side) {
  human.root.updateWorldMatrix(true, false); human.root.updateMatrixWorld(true);
  const hand = human.anatomy.hands[side], source = human.meshes[`body.hand.${side}`] as SkinnedMesh;
  const basis = new Matrix4().makeBasis(hand.direction.clone().cross(hand.palmNormal), hand.direction, hand.palmNormal).setPosition(hand.wrist);
  const toLocal = basis.clone().invert(), rotation = new Matrix3().setFromMatrix4(toLocal);
  const toRig = new Quaternion().setFromRotationMatrix(basis), toAsset = toRig.clone().invert();
  const rebase = (q: Quaternion) => toAsset.clone().multiply(q).multiply(toRig);
  const geometry = source.geometry.clone().applyMatrix4(toLocal), v = new Vector3();
  // Relative morph deltas are directions. Translating them by the wrist
  // would move the entire hand when the clip reaches its closed key.
  for (const attr of [...geometry.morphAttributes.position, ...geometry.morphAttributes.normal]) {
    for (let i = 0; i < attr.count; i++) {
      v.fromBufferAttribute(attr, i).applyMatrix3(rotation);
      attr.setXYZ(i, v.x, v.y, v.z);
    }
  }
  const wristId: BoneId = `hand.${side}`, ids: BoneId[] = [wristId, ...handBones(side)];
  const localIndices = new Map(ids.map((id, i) => [id, i]));
  const indices = geometry.getAttribute('skinIndex'), weights = geometry.getAttribute('skinWeight');
  for (let i = 0; i < indices.count; i++) {
    const jointWeights = new Map<number, number>();
    for (let j = 0; j < 4; j++) {
      const w = weights.getComponent(i, j);
      if (!w) continue;
      const name = source.skeleton.bones[indices.getComponent(i, j)].name as BoneId;
      const index = localIndices.get(name) ?? 0;
      jointWeights.set(index, (jointWeights.get(index) ?? 0) + w);
    }
    const slots = [...jointWeights].sort((a,b) => b[1] - a[1]);
    for (let j = 0; j < 4; j++) {
      indices.setComponent(i, j, slots[j]?.[0] ?? 0); weights.setComponent(i, j, slots[j]?.[1] ?? 0);
    }
  }
  geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const group = new Group(), bones = ids.map(id => { const bone = new Bone(); bone.name = id; return bone; });
  group.name = 'Parahuman hand ' + side;
  group.add(bones[0]);
  for (let i = 1; i < ids.length; i++) {
    const id = ids[i], parent = human.anatomy.parents.get(id)!;
    bones[i].position.copy(human.anatomy.joints.get(id)!).sub(human.anatomy.joints.get(parent)!).applyMatrix3(rotation);
    bones[localIndices.get(parent)!].add(bones[i]);
  }
  const mesh = new SkinnedMesh(geometry, source.material);
  mesh.name = source.name;
  group.add(mesh); group.updateMatrixWorld(true);
  const skeleton = new Skeleton(bones);
  mesh.bind(skeleton);
  for (let i = 1; i < ids.length; i++) bones[i].quaternion.copy(rebase(human.skeleton.bones.get(ids[i])!.quaternion));
  mesh.morphTargetInfluences![0] = source.morphTargetInfluences![0];
  const clip = human.getHandCurlClip(side);
  for (const track of clip.tracks) if (track instanceof QuaternionKeyframeTrack) {
    for (let i = 0; i < track.values.length; i += 4) {
      rebase(new Quaternion().fromArray(track.values, i)).toArray(track.values, i);
    }
  }
  group.updateMatrixWorld(true);
  try { return await exportGLB(group, { animations: [clip] }); }
  finally { geometry.dispose(); skeleton.dispose(); }
}
