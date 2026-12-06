/**
 * Parahuman — a code-first parametric human library for Three.js.
 *
 *   import { createHuman, PRESETS, PARAMS } from 'parahuman';
 *   const human = createHuman({ params: PRESETS[1].params });
 *   scene.add(human.root);
 *   human.set('body.shoulderWidth', 1.1);
 */
export { createHuman, BLOCKOUT_RIG_PROFILE, MPFB_RIG_PROFILE } from './human';
export * from './kernel';
export { readMeasuredRecipe } from './recipes/measured';
export type { MeasuredRecipe } from './recipes/measured';
export type { HumanModel, HumanOptions, HumanQuality, SurfaceMode, LandmarkInfo } from './human';
export { deriveAnatomy } from './anatomy';
export type {
  Anatomy, ArmSpec, FingerSpec, FootSpec, HandSpec, HeadSpec, LandmarkAnchor, LegSpec,
  TorsoRing,
} from './anatomy';
export {
  PARAMS, PARAM_BY_ID, PARAM_GROUPS, DEFAULT_PARAMS, createDefaultParams, mergeParams,
  coerceParam, clampParams, paramsInGroup, parameterIssues, resolveParams, MATERIAL_ONLY_PARAMS,
} from './params';
export type {
  HumanParams, ParamId, ParamValue, ParamDef, ParamGroupId, RangeParam, ColorParam, EnumParam,
  HairStyle, HairPart, HairBangs, TopStyle, CloakStyle, ArmorStyle, BeltStyle, BottomStyle, ShoeStyle, FacialHair, LandmarkId, HandleSpec,
} from './params';
export {
  PRESETS,
  PRESET_BY_ID,
  PRESET_CATEGORIES,
  PRESET_CATALOG_SCHEMA,
  presetParams,
  randomParams,
  diffFromDefaults,
  normalizePresetId,
  inferPresetCategory,
  inferPresetTags,
  summarizePresetNotes,
  compactPresetParams,
  validatePresetDraft,
  upsertPresetInCatalog,
  deletePresetFromCatalog,
  serializePresetCatalog,
} from './presets';
export type {
  HumanPreset,
  PresetCategory,
  PresetCatalogDocument,
  PresetDraft,
  PresetValidationResult,
  RandomizedHuman,
} from './presets';
export { POSE_PRESETS, POSE_BY_ID, applyPose, poseToSpec, resetPose, capturePose } from './pose';
export { PORTRAIT_STANCE, type PortraitStance } from './rig/portrait';
export { readWigSurface, type WigSurface } from './mesh/wig';
export { captureOutfit, registerRaw, readCapturedOutfit, TriangleGrid, CAPTURE_PARTS } from './capture';
export type { CapturedOutfit, CapturedPart, CapturePart, CaptureOptions, CaptureReport, RawMesh, RegistrationReport } from './capture';
export type { PoseName, PoseSpec, CapturedPose, PosePreset, BoneRotation } from './pose';
export { FINGERS, SIDES, FINGER_SEGMENTS, boneLabel, handBones } from './rig/bones';
export type { BoneId, Side, FingerId, FingerBoneId, FingerSegment } from './rig/bones';
export { makePalette, tintRatio } from './palette';
export { exportGLB } from './export';
export {
  exportVdtmProfile,
  mapSourceBoneToVdtmRuntime,
  VDTM_RUNTIME_BONES,
  VDTM_RUNTIME_PARENTS,
  VDTM_RUNTIME_BONE_INDEX,
  VDTM_GARMENT_IDS,
} from './vdtm-export';
export type {
  VdtmRuntimeBone,
  VdtmGarmentName,
  VdtmGarmentId,
  VdtmClothPieceType,
  VdtmClothPiece,
  VdtmPartRange,
  VdtmExportStats,
  VdtmSourceBuild,
  VdtmMetadata,
  VdtmExportOptions,
  VdtmExportResult,
} from './vdtm-export';
export { inspectHuman, seatedSupport } from './inspection';
export { inspectHand } from './hand-inspection';
export { compareHeroicBuild, type HeroicComparison } from './heroic-inspection';
export type { HeroicSubject } from './heroic-profile';
export { inspectBodyBuild } from './build-inspection';
export { inspectAnkle } from './ankle-inspection';
export { inspectFistSilhouette } from './hand-silhouette';
export type { Diagnostic } from './inspection';
export {
  validateBlockout,
  validateMpfbHuman,
  elbowTestClip,
  BLOCKOUT_PRESETS,
  BLOCKOUT_POSES,
  MPFB_VALIDATE_POSES,
} from './validation';
