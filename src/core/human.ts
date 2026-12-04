import { Group, Mesh, Object3D, Vector3, type AnimationClip } from 'three';
import { deriveAnatomy, type Anatomy } from './anatomy';
import type { FaceBuild } from './mesh/head';
import type { BodySeam } from './mesh/junctions';
import { makePalette, type Palette, type HumanMaterials } from './palette';
import {
  createDefaultParams, MATERIAL_ONLY_PARAMS, resolveParams, type HumanParams, type LandmarkId, type ParamId,
} from './params';
import type { BoneId, Side } from './rig/bones';
import { buildSkeleton, refitSkeleton, type BuiltSkeleton } from './rig/skeleton';
import { applyPose, capturePose, groundSoles, resetPose, type CapturedPose, type PoseName, type PoseSpec } from './pose';
import { buildSurfaces, disposeSurfaces, type HumanQuality, type SurfaceMode } from './surfaces';
import { exportGLB } from './export';
import { exportHandGLB } from './hand-export';
import { readMeasuredRecipe, type MeasuredRecipe } from './recipes/measured';

export type { HumanQuality, SurfaceMode } from './surfaces';
export const BLOCKOUT_RIG_PROFILE = 'parahuman-blockout-v1' as const;

export interface HumanOptions {
  /** Optional author-supplied reference sections. Built-in bases also round-trip in params. */
  recipe?: MeasuredRecipe;
  params?: Partial<HumanParams>;
  quality?: HumanQuality;
  surfaceMode?: SurfaceMode;
  /** Procedural albedo tiles. Set false for the cleanest, flattest lowfi look. */
  textures?: boolean;
  seed?: number;
  castShadow?: boolean;
  receiveShadow?: boolean;
}

export interface LandmarkInfo {
  id: LandmarkId;
  bone: BoneId;
  label: string;
}

export interface HumanModel {
  readonly root: Group;
  readonly params: HumanParams;
  readonly skeleton: BuiltSkeleton;
  readonly materials: HumanMaterials;
  readonly palette: Palette;
  readonly anatomy: Anatomy;
  readonly meshes: Readonly<Record<string, Mesh>>;
  readonly face: FaceBuild;
  readonly sockets: Readonly<Record<string, Object3D>>;
  readonly landmarks: readonly LandmarkInfo[];
  readonly quality: HumanQuality;
  readonly surfaceMode: SurfaceMode;
  readonly rigProfile: typeof BLOCKOUT_RIG_PROFILE;
  readonly seams: readonly BodySeam[];
  setSurfaceMode(mode: SurfaceMode): void;
  set<K extends ParamId>(id: K, value: HumanParams[K]): void;
  update(patch: Partial<HumanParams>): void;
  setQuality(quality: HumanQuality): void;
  setPose(name: PoseName | PoseSpec): void;
  setBoneRotation(bone: BoneId, eulerDegrees: [number, number, number]): void;
  getBoneRotation(bone: BoneId): [number, number, number];
  setHandCurl(side: Side, value: number): void;
  getHandCurl(side: Side): number | null;
  getHandCurlClip(side: Side): AnimationClip;
  getPose(): CapturedPose;
  resetPose(): void;
  exportGLB(): Promise<ArrayBuffer>;
  exportHandGLB(side: Side): Promise<ArrayBuffer>;
  getLandmarkWorld(id: LandmarkId, target?: Vector3): Vector3;
  serialize(): HumanParams;
  dispose(): void;
}

export function createHuman(options: HumanOptions = {}): HumanModel {
  const settings = {
    seed: options.seed ?? 1, textures: options.textures ?? true,
    castShadow: options.castShadow ?? true, receiveShadow: options.receiveShadow ?? true,
  };
  let quality = options.quality ?? 'high';
  let mode = options.surfaceMode ?? 'styled';
  const customRecipe = options.recipe && readMeasuredRecipe(options.recipe);
  const defaults = createDefaultParams();
  if (customRecipe) defaults['frame.height'] = customRecipe.heightMm / 1000;
  let params = resolveParams(defaults, options.params ?? {});
  let anatomy = deriveAnatomy(params, customRecipe);
  const skeleton = buildSkeleton(anatomy);
  const root = new Group();
  root.name = 'Parahuman';
  root.userData.rigProfile = BLOCKOUT_RIG_PROFILE;
  root.add(skeleton.rootBone);
  const head = skeleton.bones.get('head')!;
  const sockets: Record<string, Object3D> = {};
  const addSocket = (id: string, bone: BoneId, x: number, y: number, z: number) => {
    const socket = new Object3D();
    socket.name = 'socket.' + id;
    socket.position.set(x, y, z);
    skeleton.bones.get(bone)!.add(socket);
    sockets[id] = socket;
  };
  for (const side of ['L', 'R'] as const) addSocket('hand.' + side, `hand.${side}`, side === 'L' ? 0.02 : -0.02, 0.03, 0.03);
  addSocket('head', 'head', 0, 0.08, 0.01);
  addSocket('chest', 'chest', 0, 0.03, 0.05);
  const landmarks = [...anatomy.landmarks].map(([id, anchor]) => ({ id, bone: anchor.bone, label: id.replace(/\./g, ' ') }));
  let surfaces = buildSurfaces(anatomy, skeleton, quality, mode, settings);
  let disposed = false;
  let seated = false;
  function attach() {
    root.add(surfaces.body);
    head.add(surfaces.headDetails);
    root.updateMatrixWorld(true);
    for (const side of ['L', 'R'] as const) {
      skeleton.handControls[side].fitContacts(surfaces.meshes[`body.hand.${side}`], skeleton.bones.get(`hand.${side}`)!);
    }
  }
  attach();

  function rebuild(nextParams: HumanParams, nextQuality: HumanQuality, nextMode: SurfaceMode) {
    const nextPlan = nextParams === params ? anatomy : deriveAnatomy(nextParams, customRecipe);
    const replacement = buildSurfaces(nextPlan, skeleton, nextQuality, nextMode, settings);
    if (nextPlan !== anatomy) refitSkeleton(skeleton, anatomy, nextPlan);
    disposeSurfaces(surfaces);
    surfaces = replacement;
    params = nextParams;
    anatomy = nextPlan;
    quality = nextQuality;
    mode = nextMode;
    attach();
    if (seated) groundSoles(root, skeleton);
  }

  const api: HumanModel = {
    root, skeleton, sockets, landmarks, rigProfile: BLOCKOUT_RIG_PROFILE,
    get params() { return { ...params }; },
    get materials() { return surfaces.materials; },
    get palette() { return surfaces.palette; },
    get anatomy() { return anatomy; },
    get meshes() { return surfaces.meshes; },
    get face() { return surfaces.face; },
    get seams() { return surfaces.seams; },
    get quality() { return quality; },
    get surfaceMode() { return mode; },
    set(id, value) { api.update({ [id]: value } as Partial<HumanParams>); },
    update(patch) {
      const next = resolveParams(params, patch);
      const changed = (Object.keys(patch) as ParamId[]).filter(id => params[id] !== next[id]);
      if (!changed.length) return;
      if (changed.every(id => MATERIAL_ONLY_PARAMS.has(id))) {
        params = next;
        anatomy.params = next;
        const palette = makePalette(params);
        surfaces.palette = palette;
        if (mode === 'styled') {
          const m = surfaces.materials;
          m.iris.color.copy(palette.eye);
          m.top.color.copy(palette.top); m.bottom.color.copy(palette.bottom);
          m.shoe.color.copy(palette.shoe); m.accent.color.copy(palette.accent); m.sole.color.copy(palette.accent);
        }
      } else rebuild(next, quality, mode);
    },
    setQuality(next) { if (next !== quality) rebuild(params, next, mode); },
    setSurfaceMode(next) { if (next !== mode) rebuild(params, quality, next); },
    setPose(pose) { applyPose(root, skeleton, pose); seated = pose === 'sit'; },
    setHandCurl(side, value) { skeleton.handControls[side].set(value); root.updateMatrixWorld(true); },
    getHandCurl(side) { return skeleton.handControls[side].value; },
    getHandCurlClip(side) { return skeleton.handControls[side].toClip(); },
    setBoneRotation(bone, rotation) { setBoneEuler(skeleton, bone, rotation); seated = false; root.updateMatrixWorld(true); },
    getBoneRotation(bone) { return getBoneEuler(skeleton, bone); },
    getPose() { return capturePose(skeleton); },
    resetPose() { seated = false; resetPose(skeleton); root.updateMatrixWorld(true); },
    exportGLB() { return exportGLB(root, { animations: [api.getHandCurlClip('L'), api.getHandCurlClip('R')] }); },
    exportHandGLB(side) { return exportHandGLB(api, side); },
    getLandmarkWorld(id, target = new Vector3()) {
      const anchor = anatomy.landmarks.get(id);
      if (!anchor) throw new Error(`unknown landmark ${id}`);
      return skeleton.bones.get(anchor.bone)!.localToWorld(target.copy(anchor.offset));
    },
    serialize() { return { ...params }; },
    dispose() {
      if (disposed) return;
      disposed = true;
      disposeSurfaces(surfaces);
      skeleton.skeleton.dispose();
      root.removeFromParent();
    },
  };
  return api;
}

function setBoneEuler(skeleton: BuiltSkeleton, boneId: BoneId, eulerDegrees: [number, number, number]): void {
  const bone = skeleton.bones.get(boneId);
  if (!bone) throw new Error(`unknown bone ${boneId}`);
  bone.rotation.set(
    (eulerDegrees[0] * Math.PI) / 180,
    (eulerDegrees[1] * Math.PI) / 180,
    (eulerDegrees[2] * Math.PI) / 180,
  );
  bone.updateMatrixWorld(true);
}

function getBoneEuler(skeleton: BuiltSkeleton, boneId: BoneId): [number, number, number] {
  const bone = skeleton.bones.get(boneId);
  if (!bone) throw new Error(`unknown bone ${boneId}`);
  const rad = 180 / Math.PI;
  return [bone.rotation.x * rad, bone.rotation.y * rad, bone.rotation.z * rad];
}
