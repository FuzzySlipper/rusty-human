import * as THREE from 'three';
import { SkeletonHelper } from 'three';
import { boneLabel, type BoneId, type HumanModel } from '../core';

interface JointMarker {
  bone: BoneId;
  mesh: THREE.Mesh;
}

export class RigOverlay {
  readonly group = new THREE.Group();
  private markers: JointMarker[] = [];
  private helper: SkeletonHelper | null = null;
  private human: HumanModel | null = null;
  private selected: BoneId | null = null;
  private detail: BoneId | null = null;
  private visible = false;
  private readonly geometry: THREE.SphereGeometry;
  private readonly material: THREE.MeshBasicMaterial;
  private readonly selectedMaterial: THREE.MeshBasicMaterial;

  constructor(private readonly scene: THREE.Scene) {
    this.group.name = 'rig-overlay';
    this.group.visible = false;
    this.scene.add(this.group);
    this.geometry = new THREE.SphereGeometry(1, 12, 8);
    this.material = new THREE.MeshBasicMaterial({
      color: 0x7fc8b7,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
      depthWrite: false,
    });
    this.selectedMaterial = new THREE.MeshBasicMaterial({
      color: 0xe6b078,
      transparent: true,
      opacity: 1,
      depthTest: false,
      depthWrite: false,
    });
  }

  setHuman(human: HumanModel): void {
    this.human = human;
    for (const marker of this.markers) this.group.remove(marker.mesh);
    this.markers = [];
    const height = human.params['frame.height'];
    for (const id of human.skeleton.bones.keys()) {
      const label = boneLabel(id);
      const radius = label.group === 'hand' ? height * 0.0055 : height * 0.0105;
      const mesh = new THREE.Mesh(this.geometry, this.material);
      mesh.scale.setScalar(radius);
      mesh.name = `joint.${id}`;
      mesh.userData.bone = id;
      mesh.renderOrder = 20;
      this.group.add(mesh);
      this.markers.push({ bone: id, mesh });
    }
    this.frameRig();
    this.update();
  }

  setDetail(bone: BoneId | null): void {
    if (bone === this.detail) return;
    this.detail = bone;
    this.frameRig();
    this.update();
  }

  private frameRig() {
    if (!this.human) return;
    this.disposeHelper();
    const root = this.detail ? this.human.skeleton.bones.get(this.detail)! : this.human.root;
    const members = new Set<string>();
    root.traverse(node => { if (node instanceof THREE.Bone) members.add(node.name); });
    for (const marker of this.markers) {
      if (this.detail && members.has(marker.bone)) marker.mesh.layers.enable(1);
      else marker.mesh.layers.disable(1);
    }
    this.helper = new SkeletonHelper(root);
    this.helper.layers.set(this.detail ? 1 : 0);
    (this.helper.material as THREE.LineBasicMaterial).depthTest = false;
    (this.helper.material as THREE.LineBasicMaterial).transparent = true;
    (this.helper.material as THREE.LineBasicMaterial).opacity = 0.28;
    this.helper.renderOrder = 19;
    this.scene.add(this.helper);
    this.setVisible(this.visible);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.group.visible = visible;
    if (this.helper) this.helper.visible = visible;
  }

  get isVisible(): boolean {
    return this.visible;
  }

  setSelected(bone: BoneId | null): void {
    this.selected = bone;
    if (this.visible) this.update();
  }

  update(): void {
    if (!this.visible || !this.human) return;
    this.human.root.updateMatrixWorld(true);
    for (const marker of this.markers) {
      const bone = this.human.skeleton.bones.get(marker.bone);
      if (!bone) continue;
      bone.getWorldPosition(marker.mesh.position);
      const base = marker.bone === this.selected ? 1.55 : 1;
      const group = boneLabel(marker.bone).group;
      const height = this.human.params['frame.height'];
      const radius = (group === 'hand' ? height * 0.0055 : height * 0.0105) * base * (this.detail ? 0.32 : 1);
      marker.mesh.scale.setScalar(radius);
      marker.mesh.material = marker.bone === this.selected ? this.selectedMaterial : this.material;
    }
  }

  pick(raycaster: THREE.Raycaster): BoneId | null {
    if (!this.visible) return null;
    const hits = raycaster.intersectObjects(this.group.children, false);
    if (!hits.length) return null;
    return (hits[0].object.userData.bone as BoneId | undefined) ?? null;
  }

  private disposeHelper(): void {
    if (!this.helper) return;
    this.scene.remove(this.helper);
    this.helper.geometry.dispose();
    (this.helper.material as THREE.Material).dispose();
    this.helper = null;
  }

  dispose(): void {
    this.disposeHelper();
    this.scene.remove(this.group);
    this.geometry.dispose();
    this.material.dispose();
    this.selectedMaterial.dispose();
  }
}
