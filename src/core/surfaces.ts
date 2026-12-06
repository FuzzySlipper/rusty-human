import { Group, Mesh, MeshStandardMaterial, SkinnedMesh } from 'three';
import type { Anatomy } from './anatomy';
import { makeMaterials, makePalette, type HumanMaterials, type Palette } from './palette';
import { buildFoot } from './mesh/feet';
import { buildHand } from './mesh/hands';
import { buildFace, buildHead, type FaceBuild } from './mesh/head';
import { buildOutfit } from './mesh/clothes';
import { buildHair } from './mesh/hair';
import { buildWig, type WigSurface } from './mesh/wig';
import { shapeEars } from './mesh/ears';
import { roundJaw } from './mesh/jaw';
import { buildNeck, buildTorso } from './mesh/torso';
import { buildMannequinSurfaces } from './mesh/mannequin';
import { connectRims, ringIndices, smoothSeam, type BodySeam } from './mesh/junctions';
import type { MeshBuilder } from './mesh/geometry';
import { fairSkin } from './mesh/skin-fairing';
import type { CapturedOutfit } from './capture';
import { IDENTITY_BIND_MATRIX, type BuiltSkeleton } from './rig/skeleton';

export type HumanQuality = 'low' | 'medium' | 'high';

/** Taubin sweeps over the joined trunk and neck (see `fairSkin`). The limb
 * tubes are coarse lofts without the ripple, and stay pinned at their rims. */
const SKIN_FAIRING = 30;
export type SurfaceMode = 'blockout' | 'styled' | 'mannequin' | 'stick';

const QUALITY = {
  low: { torso: 28, limbs: 14, head: 36, hands: 12, feet: 16 },
  medium: { torso: 36, limbs: 18, head: 44, hands: 15, feet: 20 },
  high: { torso: 44, limbs: 22, head: 52, hands: 18, feet: 24 },
} satisfies Record<HumanQuality, Record<'torso' | 'limbs' | 'head' | 'hands' | 'feet', number>>;

/** Keep the corrective on native Three.js skin and morph attributes. The
 * live factory can infer it from the bones even for an external bone clip. */
class HandSkin extends SkinnedMesh {
  readFistWeight?: () => number;
  override updateMatrixWorld(force?: boolean) {
    super.updateMatrixWorld(force);
    if (this.readFistWeight && this.morphTargetInfluences) this.morphTargetInfluences[0] = this.readFistWeight();
  }
}

export interface Surfaces {
  body: Group;
  headDetails: Group;
  face: FaceBuild;
  meshes: Record<string, Mesh>;
  materials: HumanMaterials;
  palette: Palette;
  seams: BodySeam[];
}

export function disposeSurfaces(s: Pick<Surfaces, 'body' | 'headDetails' | 'materials'>): void {
  for (const group of [s.body, s.headDetails]) {
    group.removeFromParent();
    group.traverse(object => { if (object instanceof Mesh) object.geometry.dispose(); });
  }
  s.materials.dispose();
}

/** Allocate a complete replacement before installing it on the live rig. */
export function buildSurfaces(
  anatomy: Anatomy, rig: BuiltSkeleton, quality: HumanQuality, mode: SurfaceMode,
  settings: { textures: boolean; seed: number; castShadow: boolean; receiveShadow: boolean }, wig?: WigSurface,
  outfit?: CapturedOutfit,
): Surfaces {
  if (mode === 'mannequin' || mode === 'stick') {
    return buildMannequinSurfaces(anatomy, rig, quality, mode, settings);
  }
  const blockout = mode === 'blockout';
  const profile = QUALITY[quality];
  const palette = makePalette(anatomy.params);
  const materials = makeMaterials(palette, settings.seed, settings.textures && !blockout);
  if (blockout) {
    materials.skin.color.set('#b5aba0');
    materials.nails.color.set('#c7bcb0');
    materials.nails.roughness = 0.63;
    materials.sclera.color.set('#b2a99d');
    materials.iris.color.set('#706b64');
    materials.pupil.color.set('#595650');
    materials.skinShadow.color.set('#988d83');
    for (const material of [materials.skin, materials.pupil, materials.iris, materials.sclera]) material.roughness = 0.87;
  }
  const body = new Group(), headDetails = new Group();
  body.name = 'body'; headDetails.name = 'head-details';
  headDetails.position.z = -anatomy.head.boneOrigin.z;
  const meshes: Record<string, Mesh> = {};
  const add = (name: string, builder: MeshBuilder, material: MeshStandardMaterial, part: string) => {
    const geometry = builder.toGeometry(), shading = builder.nailGroup ? [material, materials.nails] : material;
    const mesh = builder.fistOffsets ? new HandSkin(geometry, shading) : new SkinnedMesh(geometry, shading);
    if (mesh instanceof HandSkin) {
      const side = name === 'body.hand.L' ? 'L' : 'R';
      mesh.readFistWeight = () => rig.handControls[side].fistWeight;
    }
    mesh.name = name;
    mesh.userData.part = part;
    mesh.bind(rig.skeleton, IDENTITY_BIND_MATRIX);
    mesh.frustumCulled = false;
    body.add(mesh);
    meshes[name] = mesh;
    return mesh;
  };
  const index = rig.boneIndex;
  try {
    const armSides = anatomy.measured ? profile.limbs * 2 : profile.limbs;
    const trunk = buildTorso(anatomy, index, profile.torso, armSides, profile.limbs);
    const headSides = anatomy.measured ? Math.round(profile.head * 1.65) : profile.head;
    const head = buildHead(anatomy, index, headSides, palette, blockout);
    const neckSides = headSides * 2;
    const neck = buildNeck(anatomy, index, trunk.torso, profile.torso, head, neckSides);
    roundJaw(anatomy, neck, head, neckSides, index);
    shapeEars(head, anatomy, neckSides, index);
    const neckTop = neck.vertexCount - neckSides;
    const torsoTop = (anatomy.torsoRings.length - 1) * profile.torso;
    const bodyParts: Record<string, MeshBuilder> = { 'body.torso': trunk.torso, ...trunk.limbs, 'body.head': head, 'body.neck': neck };
    const seams = trunk.seams;
    const toes = { L: false, R: false };
    seams.push(connectRims('body.neck', neck, ringIndices(0, neckSides, 0, -1),
      'body.torso', trunk.torso, ringIndices(torsoTop, profile.torso, 0, -1)));
    seams.push(connectRims('body.neck', neck, ringIndices(neckTop, neckSides),
      'body.head', head, ringIndices(0, headSides * 2)));
    for (const side of ['L', 'R'] as const) {
      const handName = `body.hand.${side}` as const, footName = `body.foot.${side}` as const;
      const armName = `body.arm.${side}` as const, legName = `body.leg.${side}` as const;
      const wrist = { limb: bodyParts[armName], ring: ringIndices(bodyParts[armName].vertexCount - armSides, armSides) };
      const ankle = { limb: bodyParts[legName], ring: ringIndices(bodyParts[legName].vertexCount - profile.limbs, profile.limbs) };
      const hand = buildHand(anatomy, side, index, profile.hands, wrist);
      // A captured outfit that covers the feet was measured on one foot topology; wear it on the same.
      const capturedFoot = outfit?.parts[footName];
      const showToes = capturedFoot ? outfit!.toes : blockout || anatomy.params['outfit.shoes'] === 'barefoot';
      const foot = buildFoot(anatomy, side, index, profile.feet, ankle, showToes);
      toes[side] = showToes;
      bodyParts[handName] = hand.builder;
      bodyParts[footName] = foot.builder;
      seams.push(connectRims(handName, hand.builder, hand.rim, armName, wrist.limb, wrist.ring));
      seams.push(connectRims(footName, foot.builder, foot.rim, legName, ankle.limb, ankle.ring));
    }
    const torsoIndex = trunk.torso.removeUnusedVertices();
    for (const seam of seams) {
      if (seam.sourcePart === 'body.torso') seam.sourceIndices = seam.sourceIndices.map(i => torsoIndex[i]);
      if (seam.targetPart === 'body.torso') seam.targetIndices = seam.targetIndices.map(i => torsoIndex[i]);
    }
    const faired = ['body.torso', 'body.neck'];
    fairSkin(faired.map(name => bodyParts[name]),
      Object.keys(bodyParts).filter(name => !faired.includes(name)).map(name => bodyParts[name]), SKIN_FAIRING);
    for (const [name, builder] of Object.entries(bodyParts)) add(name, builder, materials.skin, name.slice(5));
    for (const side of ['L', 'R'] as const) meshes[`body.foot.${side}`].userData.toes = toes[side];
    for (const seam of seams) smoothSeam(meshes[seam.sourcePart].geometry, meshes[seam.targetPart].geometry, seam);
    const face = buildFace(anatomy, materials, blockout);
    headDetails.add(face.group);
    if (!blockout) {
      const hair = wig ? new Group().add(buildWig(anatomy,wig,materials.hair)) : buildHair(anatomy, materials);
      hair.name = 'hair';
      headDetails.add(hair);
      if (hair.children[0] instanceof Mesh) meshes.hair = hair.children[0];
      for (const part of buildOutfit(anatomy, index, Math.max(22, profile.torso - 8), meshes, trunk.cageIndexCount, outfit)) {
        add(part.name, part.builder, materials[part.material], part.part);
      }
    }
    for (const group of [body, headDetails]) group.traverse(object => {
      if (object instanceof Mesh) {
        object.castShadow = settings.castShadow;
        object.receiveShadow = settings.receiveShadow;
      }
    });
    return { body, headDetails, face, meshes, materials, palette, seams };
  } catch (error) {
    disposeSurfaces({ body, headDetails, materials });
    throw error;
  }
}
