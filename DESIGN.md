# Parametric Human Modeler — Initial Design

The implemented blockout includes a 52-bone skeleton, measured hand and foot recipes and one continuous open-to-fist control per hand. Each hand also exports independently at the wrist with its curl clip and corrective skin shape. The full v1 profile below remains proposed. [Working rig and posing API](README.md#pose-a-hand)
**Scope:** A TypeScript/Three.js parametric human generator with a production-minded rig, minimal posing tools, and a clean path to a later motion studio.

## 1. Decision

Rigging belongs in the initial effort.

For this project, the rig is not an animation feature bolted onto a finished mesh. It is part of the body plan. Proportions, joint placement, surface construction, and skin weights must be derived from the same measurements so that changing a human does not silently break its ability to move.

The initial project should therefore deliver:

1. A deterministic, code-only parametric human.
2. A stable, documented humanoid skeleton.
3. Skin weights generated alongside the geometry.
4. A small semantic posing API and pose validation tools.
5. Browser and Node/CLI inspection tools built on the same headless core.
6. Compatibility with `THREE.Skeleton`, `THREE.SkinnedMesh`, `THREE.AnimationMixer`, and `THREE.AnimationClip`.

It should **not** attempt to deliver a motion studio yet. A timeline, curve editor, IK system, retargeter, clip library, and animation authoring workflow are separate efforts.

The important boundary is:

> Build the contracts that make motion reliable now; build the tools that make motion convenient later.

## 2. References and what to take from them

### img2threejs

[img2threejs](https://github.com/img2threejs/img2threejs) is useful for its character proportion system, facial landmarks, layer decomposition, runtime hierarchy, sockets, and validation discipline.

Its upstream reconstruction pipeline is not a runtime dependency for this project. In particular, this modeler must not require Python, Blender, image analysis, or an offline mesh-generation step.

The most relevant ideas are:

- Head-unit and ratio-based proportions.
- Named anatomical landmarks rather than unexplained vertex offsets.
- Separation of core body, appendages, internal features, rigid attachments, surface markings, and collision proxies.
- Named parts and attachment sockets.
- Explicit rig and geometry validation.

### img2threejs showcase

The [showcase](https://github.com/img2threejs/img2threejs-showcase) is useful primarily for runtime organization: named parts, region metadata, skeletons, material ownership, sockets, ticks, and disposal.

Its more elaborate characters are generally character-specific measured surfaces. They are not a ready-made universal parametric human and their mesh payloads are not the starting point for this library.

#### Visual quality reference

Use Lee Sin to judge silhouette clarity, anatomical planes and joined parts in motion. At the pinned revision, its viewer uses measured rig data and embeds character-specific mesh and texture buffers. This factory derives its surface from editable anatomical sections. Both sides of a joint rim receive the same rest positions and skin weights during construction. Their separation can be measured directly in a posed model. [Lee Sin viewer](https://img2threejs.io/#/demo/leesin) · [Pinned model assembly](https://github.com/img2threejs/img2threejs-showcase/blob/d5402fb792b9a88788137342eabd101ddaf47a93/src/demos/leesin/createLeesinModel.ts) · [Upstream seam measurements](https://github.com/img2threejs/img2threejs-showcase/blob/d5402fb792b9a88788137342eabd101ddaf47a93/src/demos/leesin/weldSeamSkinning.ts)

The first measured example uses a MakeHuman reference as an authoring input. The reusable recipe contains anatomical landmarks, section contours and local surface measurements. The shipped generator constructs its geometry from this recipe at the selected density. The reference OBJ belongs to the measurement and visual comparison tools. [Worked example](docs/measured-recipe.md)

### Mesh2Motion

[Mesh2Motion](https://github.com/Mesh2Motion/mesh2motion-app) demonstrates several useful architectural lessons:

- A skeleton type is a durable contract shared by models, animations, UI, and export.
- Skeleton fitting, skinning, animation preview, and export are separate concerns.
- Rest transforms and bone mappings must be explicit.
- A small set of test animations exposes rig defects much earlier than visual inspection alone.
- Animation data should remain usable independently of the model that happened to be loaded.

This project differs in one major way: it does not need to infer a skeleton or skin weights for an arbitrary imported mesh. It generates the body and rig together. That removes the least reliable part of the image-to-mesh/auto-rig workflow.

## 3. Goals

### 3.1 Primary goals

- **TypeScript authoring.** Use strict TypeScript for the generator, studio, CLI and tests. Publish JavaScript ES modules for callers. Geometry generation and diagnostics belong to the shared headless core.
- **Embeddable:** a small library API that can be imported into another Three.js application.
- **Parametric:** useful, documented controls for proportions, build, anatomy, pose, appearance, and tessellation.
- **Deterministic:** identical parameters and seeds produce identical output.
- **Rigged from construction:** stable bones and generated skin weights, not post-process auto-skinning.
- **Motion-compatible:** ordinary Three.js animation tools can drive the result.
- **Inspectable:** parts, joints, sockets, parameters, and validation results are accessible.
- **Higher-poly low-fi:** geometry carries the form; simple materials and restrained shading carry the style.
- **Browser and CLI parity:** both interfaces call the same core modules.

### 3.2 Non-goals for the initial effort

- Importing and auto-rigging arbitrary meshes.
- Reconstructing a person from an image.
- Photorealistic anatomy or materials.
- Normal-map baking, photogrammetry, or loading a finished body mesh as the generated character.
- A timeline, dope sheet, curve editor, or full pose-authoring application.
- IK, motion retargeting, animation blending UI, or a clip library.
- Cloth, hair, muscle, jiggle, or physics simulation.
- Facial capture, lip sync, or a complete facial rig.
- A general-purpose scene editor.
- A Blender round-trip workflow.

Simple test clips and joint controls are allowed because they validate the rig. They are test infrastructure, not the beginning of a hidden motion-studio implementation.

## 4. Architectural boundaries

The core must be headless. It must not read the DOM, query browser globals, create UI, or assume a renderer exists.

```text
src/core/
  index.ts                Public library entry point
  params.ts, presets.ts   Parameter definitions, validation and variation
  anatomy.ts              Measurements, landmarks and anatomical sections
  face-surface.ts         Facial planes shared by the skin and eye builders
  rig/                    Bone vocabulary, rest fitting and skin influences
  mesh/                   Surface construction and joint rims
  surfaces.ts             Bind named body surfaces and attachments
  pose.ts                 Pose evaluation and capture
  human.ts                Public runtime and update ownership
  inspection.ts           Current geometry, rig and seam measurements
  validation.ts           Repeatable pose and Three.js clip checks
src/studio/               Browser inspector
cli/phm.ts                Headless commands using the public core
test/                     TypeScript regression tests
```

The public package entry point is the compatibility boundary. Internal modules may be reorganized without changing the documented API.

### Dependency direction

```text
parameters → anatomy → rig → geometry → skinning → human runtime
                                  ↘ validation ↙

browser demo ─┐
              ├→ public core
Node CLI ─────┘
```

The browser demo and CLI must not contain separate anatomy, skinning, or rig logic.

## 5. The central data flow

```text
HumanParameters
    ↓ validate and resolve
AnatomyPlan
    ├─ joint landmarks
    ├─ section dimensions
    ├─ surface landmarks
    └─ attachment frames
    ↓
RigDefinition + rest transforms
    ↓
BufferGeometry + skinIndex + skinWeight
    ↓
THREE.SkinnedMesh + THREE.Skeleton + named runtime metadata
```

There are two deliberately separate operations:

### Shape build

Changes dimensions, vertex positions, and possibly skin weights. It preserves the skeleton profile and, where practical, body-core topology.

Examples:

- Height.
- Shoulder width.
- Arm and leg length.
- Head shape.
- Muscle or body-fat distribution.
- Hand size.
- Tessellation profile.

### Pose update

Changes joint transforms only. It must not rebuild geometry or recalculate the bind pose.

Examples:
- Elbow flexion.
- Knee flexion.
- Head rotation.
- Finger curl.
- Root placement.

Keeping these paths separate prevents a parameter edit from destroying an active animation and makes the runtime behavior predictable.

## 6. Parameter contract

Parameters are data, not a collection of undocumented constructor arguments.

```js
{
  format: 'parametric-human',
  version: 1,
  seed: 1234,
  body: {
    height: 1.78,
    headUnits: 7.5,
    mass: 0.5,
    muscularity: 0.4,
    bodyFat: 0.35
  },
  proportions: {
    shoulderWidth: 0.40,
    hipWidth: 0.34,
    torsoLength: 0.52,
    upperArmLength: 0.31,
    forearmLength: 0.27,
    thighLength: 0.43,
    shinLength: 0.42
  },
  appearance: {
    skinColor: '#b97b62',
    flatShading: false
  },
  quality: 'high'
}
```

The exact defaults remain to be tuned visually. The structure is the important part.

### 6.1 Parameter metadata

Every public parameter must have a machine-readable definition:

```js
{
  path: 'proportions.shoulderWidth',
  label: 'Shoulder width',
  type: 'number',
  units: 'm',
  defaultValue: 0.40,
  min: 0.28,
  max: 0.58,
  step: 0.005,
  group: 'Proportions',
  description: 'Distance across the shoulder landmarks.',
  affects: ['clavicles', 'upper arms', 'torso sections'],
  update: 'geometry'
}
```

This metadata drives:

- Browser controls.
- Generated parameter documentation.
- Validation.
- Preset serialization.
- CLI inspection.
- Tests that ensure every public handle has a real effect.

### 6.2 Rules

- Public distances use metres.
- Public angles use degrees; quaternions or radians may be used internally.
- Left and right are explicit. Character left is `+X`.
- Ratios and absolute dimensions must not fight each other. The anatomy resolver owns that conversion.
- Presets are partial parameter documents merged over defaults.
- Unknown parameter paths are errors, not silently ignored values.
- Values outside hard safety limits are rejected with a useful message. Soft artistic ranges may warn rather than fail.
- Every parameter must state whether it causes a geometry rebuild, pose update, material update, or topology change.
- Randomization accepts a seed and an explicit include/exclude list so callers can randomize build without changing height, style, or other locked traits.

## 7. Rig design

### 7.1 Coordinate and rest-pose conventions

- Units: metres.
- Up: `+Y`.
- Character forward: `+Z`.
- Character left: `+X`.
- Ground plane: `Y = 0` in the neutral standing pose.
- Public rest pose: a mild A-pose with palms facing forward and feet approximately hip-width apart.
- The rest/bind pose is immutable data. Posing is applied over it; it is never baked destructively into the rest definition.

The mild A-pose gives the shoulders and inner elbows more useful deformation space than a perfectly horizontal T-pose. Export or retargeting adapters may convert to another rest convention later, using the recorded rest transforms rather than guessing from bone names.

### 7.2 Bone roles

The rig has three distinct concepts that must not be conflated:

1. **Deform bones:** the stable `THREE.Bone` hierarchy bound to the skin.
2. **Semantic controls:** friendly operations such as `leftElbowFlexion`, implemented as rotations over the rest pose.
3. **Sockets:** named `THREE.Object3D` attachment frames for objects, cameras, or effects.

IK targets, pole vectors, animation-control splines, and other manipulator objects are not required in the deform skeleton.

### 7.3 Baseline hierarchy

The blockout exposes `parahuman-blockout-v1`. Its bone vocabulary lives in `src/core/rig/bones.ts` and `deriveAnatomy` places its joints. The intended full v1 hierarchy follows.

```text
root                              non-deforming scene/motion transform
└── pelvis
    ├── spine_01
    │   └── spine_02
    │       └── spine_03
    │           ├── neck
    │           │   └── head
    │           │       ├── jaw
    │           │       ├── eye_l
    │           │       └── eye_r
    │           ├── clavicle_l
    │           │   └── upper_arm_l
    │           │       └── lower_arm_l
    │           │           └── hand_l
    │           │               ├── thumb_01_l → thumb_02_l → thumb_03_l
    │           │               ├── index_01_l → index_02_l → index_03_l
    │           │               ├── middle_01_l → middle_02_l → middle_03_l
    │           │               ├── ring_01_l → ring_02_l → ring_03_l
    │           │               └── little_01_l → little_02_l → little_03_l
    │           └── clavicle_r
    │               └── … mirrored right-arm hierarchy
    ├── thigh_l
    │   └── shin_l
    │       └── foot_l
    │           └── toe_l
    └── thigh_r
        └── … mirrored right-leg hierarchy
```

Version 1 includes one procedural twist bone for each upper arm, forearm, and thigh. These are part of the stable deform profile from the outset, so adding twist support later does not change the skeleton. Animation clips address the primary joints; twist bones derive their transforms procedurally. They must not become extra tracks that every clip has to author.

The exact bone count is less important than these invariants:

- Names are stable, unique, and ASCII.
- Parent order and bone order are stable within a rig profile.
- Left/right mirroring is tested.
- Every bone has a documented purpose and rest transform.
- Sockets do not change the deform hierarchy.
- Optional visual features do not add required animation tracks.

### 7.4 Rig profiles

The skeleton has a versioned identifier, for example:

```text
humanoid-core-v1
```

Changing body shape does not create a new rig profile. Adding, removing, renaming, or reparenting bones does.

A generated human records its rig profile in metadata. Motion tools can reject an incompatible asset instead of producing a plausible but broken pose.

### 7.5 Joint metadata

Each articulated joint records:

- Stable bone name.
- Parent and children.
- Rest position and orientation.
- Primary flexion/rotation axes where applicable.
- Optional semantic limits for UI guidance.
- Whether it is a primary animation joint or procedural.
- Relevant sockets and anatomical landmarks.

Limits are authoring aids, not a reason to make ordinary `AnimationMixer` playback fail. A validation tool may warn about extreme poses while still allowing them.

## 8. Skinning and deformation

Skin weights are generated from the same anatomical sections that create the surface.

### 8.1 Core rules

- Maximum four influences per vertex.
- Weights are finite, non-negative, and normalized.
- Rigid attachments use one influence with weight `1`.
- Core body vertices use at most two or three influences where practical, leaving room for future corrective data.
- Left and right limbs must not receive weights from the opposite side merely because they are close in the rest pose.
- Torso and pelvis weights are based on anatomical height and section ownership.
- Joint-loop vertices use explicit blend bands rather than generic nearest-bone assignment.
- Fingers use their own local chains, with no cross-finger weighting unless deliberately designed.
- Eyes and jaw are rigid or tightly controlled; eyelids must not inherit broad jaw motion.

### 8.2 Build invariants

For a fixed tessellation profile:

- Body parameter changes should preserve body-core vertex count, index topology, and skinning attribute layout where practical.
- Shape parameters primarily move existing vertices.
- Bone count, names, and order never change.
- Quality changes may select a different topology, but not a different rig profile.
- Attachments may add or remove their own meshes without changing body animation tracks.

This makes shape interpolation, future morph targets, and motion reuse much easier.

### 8.3 Deformation validation

A small fixed pose suite is part of the initial test suite:

- Arms raised forward and sideways.
- Elbows flexed near 90 degrees.
- Forearms twisted.
- Hands open, fists, and fingers spread.
- Hips and knees flexed.
- Ankles and toes flexed.
- Spine bend and twist.
- Neck/head turn.
- Jaw open and eyes looking left/right.
- Combined poses that bring limbs near the torso.

Checks include:

- No NaN or infinite positions/normals.
- No unexpected bounding-box collapse.
- No zero-weight or over-influenced vertices.
- No stationary vertices in a region whose bone moved.
- No obvious cross-body weighting.
- No detached rigid attachments.
- Reasonable joint-volume behavior, reviewed visually in the browser lab.

Automated checks catch structural failures. They do not claim to prove attractive deformation; the browser pose suite remains necessary.

## 9. Geometry strategy

The body is constructed from explicit parametric surfaces, not an opaque voxel remesh.

### 9.1 Shared anatomical plan

`AnatomyPlan` resolves all major measurements before any mesh is created:

- Ground, pelvis, waist, chest, shoulder, neck, and crown heights.
- Spine and limb joint centres.
- Shoulder and hip spans.
- Section widths and depths.
- Hand and foot frames.
- Facial landmark frames.
- Socket transforms.

Geometry and rig both consume this plan. Neither is allowed to maintain a competing set of measurements.

### 9.2 Surface construction

The preferred primitives are:

- Elliptical or superellipse cross-section rings.
- Lofted torso and limb sections.
- Explicit joint loops.
- Shaped head sections and facial feature surfaces.
- Small local lofts for hands, fingers, feet, ears, eyelids, and similar forms.
- Simple indexed `BufferGeometry` output.

This approach provides clear handles: a section has a centre, width, depth, rotation, ring resolution, and optional shape coefficients. It also avoids the disconnected look of a body made from unrelated scaled spheres.

An SDF or remeshing path may be explored later for optional organic blending, but it should not be required for version 1. Remeshing would make fixed topology, predictable handles, and generated skin weights harder without solving the core product problem.

### 9.3 Visual target

“Higher-poly low-fi” means:

- Enough rings and sides to avoid visibly faceted silhouettes at normal viewing distances.
- Extra loops where bending needs them.
- Geometry used for major facial planes and forms rather than normal-map detail.
- Simple `MeshStandardMaterial`-class materials, flat or smooth shading, and optional vertex colours.
- No required image textures.
- No normal-map baking.
- Style controls kept separate from anatomical correctness.

Quality presets may change tessellation, but must be explicit about their triangle and vertex counts. They must not secretly switch to a different character or rig.

### 9.4 Runtime organization

Meshes and groups should expose:

- Stable part IDs.
- Anatomical region.
- Material region.
- Rig profile.
- Triangle/vertex counts.
- Attachment or socket ownership.
- Disposal responsibility.

Material grouping may merge geometry for efficiency, but selection and inspection must still be able to resolve a hit back to a documented body part. If groups are used for this, their index ranges must be recorded.

## 10. Initial public runtime API

The final spelling can evolve during implementation, but the responsibilities should remain approximately:

```js
import { createHuman } from 'parametric-human';

const human = createHuman({
  body: { height: 1.82, mass: 0.6 },
  proportions: { shoulderWidth: 0.44 },
  seed: 42
});

scene.add(human.root);

// Shape and appearance
human.setParams({ body: { mass: 0.65 } });
human.setParam('proportions.shoulderWidth', 0.46);
human.getParams();
human.randomize({ seed: 100, amount: 0.2, exclude: ['body.height'] });

// Pose
human.setPose({ leftElbowFlexion: 80, rightKneeFlexion: 20 });
human.getPose();
human.resetPose();

// Standard Three.js animation
const mixer = new THREE.AnimationMixer(human.root);
mixer.clipAction(testClip).play();

// Inspection
human.parts;
human.joints;
human.sockets;
human.skeleton;
human.rigProfile;
human.getDiagnostics();

// Serialization and cleanup
const saved = human.serialize();
human.dispose();
```

### API requirements

- `root` is a `THREE.Group` and contains the visible model and skeleton.
- `skeleton` is a real `THREE.Skeleton`.
- All visible deformable body surfaces use `THREE.SkinnedMesh`.
- `setParams` is transactional: validate the complete patch before rebuilding.
- Shape updates preserve the current semantic pose where possible.
- A failed update leaves the previous valid human intact.
- Serialization contains parameter data, not a mesh dump.
- Disposal releases geometries, materials, and listeners owned by the instance.
- No singleton scene, renderer, camera, or global animation loop is required.

## 11. Motion foundation without a motion studio

### 11.1 What version 1 provides

- Stable named skeleton.
- Standard Three.js skinning.
- Rest and current pose access.
- Semantic controls for major joints.
- Pose JSON serialization.
- Programmatic local bone transforms for advanced callers.
- `AnimationMixer` compatibility.
- A small set of generated test clips.
- Browser validation poses and joint sliders.
- CLI rig/pose checks.
- Documented root-motion and attachment conventions.

### 11.2 What version 1 does not provide

- Animation timeline or curve editing.
- IK solvers.
- External skeleton retargeting.
- Animation clip management.
- Blend trees or state machines.
- Onion skinning or motion trails.
- Motion capture import.
- A polished animation export workflow.

### 11.3 Cross-human motion compatibility

All humans using `humanoid-core-v1` share bone names and hierarchy, so rotational clips can target them without per-person bone mapping.

Two qualifications must remain explicit:

- A clip that translates the pelvis or root may need scale adjustment for different leg lengths and hip heights.
- A clip authored against another rest pose requires an adapter based on rest transforms. Bone-name matching alone is not sufficient.

Those are future motion-layer concerns, but the required metadata is recorded now.

### 11.4 Root motion

- `root` is the non-deforming scene/motion transform.
- `pelvis` is the top deform bone.
- Gameplay or clip root motion must not be confused with moving the entire `human.root` in the scene.
- The motion layer will later define whether a clip stores root motion, pelvis motion, or both. Version 1 reserves the distinction and tests that ordinary local bone animation works.

## 12. Browser laboratory

The initial browser application is a development and validation tool, not a motion studio.

### Include

- Parameter inspector generated from parameter metadata.
- Presets and seeded randomization.
- Reset and before/after parameter comparison.
- Wireframe, skeleton, joint-axis, bounds, and socket overlays.
- Skin-weight visualization for a selected bone.
- Major-joint sliders.
- Built-in rig validation poses.
- Parameter and pose JSON import/export.
- Vertex/triangle counts and validation diagnostics.
- A button to play a tiny generated test clip through `AnimationMixer`.

### Exclude

- Timeline and keyframe editing.
- Clip library management.
- IK manipulation.
- Retargeting workflow.
- General scene composition.
- A large UI framework unless the demo demonstrates a real need for one.

The demo is also the visual acceptance environment for parameter changes and deformation quality.

## 13. Node/CLI tools

The CLI uses the same headless core. It must not launch a browser just to construct or validate a human.

Illustrative commands:

```text
phm inspect --params human.json
phm validate --params human.json
phm check-rig --params human.json
phm check-pose --params human.json --pose pose.json
phm export --params human.json --out resolved-human.json
```

### Initial responsibilities

- Validate parameter documents with path-specific errors.
- Print resolved anatomy and rig metadata.
- Report mesh, vertex, triangle, material, and bone counts.
- Check skin-weight invariants.
- Run the standard pose suite and report structural failures.
- Verify deterministic output for repeated builds with the same input.
- Emit machine-readable JSON for CI and agent workflows.

Rendering, video generation, and batch motion authoring are not initial CLI requirements.

## 14. Serialization and interchange

### Initial native formats

- **Human document:** versioned parameter JSON.
- **Pose document:** rig profile plus named local joint rotations and optional root transform.
- **Resolved export:** parameters plus resolved metadata for inspection, not an opaque mesh dump.

A pose must record the rig profile it targets. Applying it to another profile must fail clearly.

### Three.js

`THREE.AnimationClip` is the preferred future clip interchange inside the JavaScript ecosystem. Track names must resolve against the stable bone hierarchy and survive a save/load round trip.

### glTF/GLB

GLB is the preferred later delivery/interchange target because it supports skinned meshes, skeletons, and animation and matches the general direction of Mesh2Motion.

An early export/reimport test is worthwhile even if polished export UI is deferred. It should verify:

- Bone hierarchy and names.
- Bind pose.
- Skin weights.
- Rest appearance.
- A simple test animation.
- Attachment socket preservation where the format permits it.

This is a compatibility test, not a commitment to build a full export product in version 1.

## 15. Validation strategy

### 15.1 Structural tests

- Parameter defaults and schema are complete.
- Every documented parameter is consumed.
- Every consumed parameter is documented.
- Rig profile has no duplicate or missing bones.
- Mirrored joints have expected symmetry within tolerance.
- Rest joint positions agree with anatomical landmarks.
- Skin attributes exist and have matching counts.
- Weights satisfy count, finiteness, and normalization rules.
- Geometry has no unexpected NaN values or degenerate indices.
- Serialization round-trips without changing resolved output.

### 15.2 Variation tests

Build a matrix covering:

- Minimum, default, and maximum height.
- Narrow/wide shoulders and hips.
- Short/long torsos and limbs.
- Low/high mass and muscularity.
- Small/large hands and feet.
- Different head proportions.
- Every tessellation profile.
- A large seeded population.

Each case checks construction, rig invariants, bounds, weight validity, and deterministic repeated builds.

### 15.3 Motion smoke test

A tiny generated `AnimationClip` must be able to:

1. Load through the normal Three.js animation path.
2. Drive named bones without custom per-frame posing code.
3. Play on at least two substantially different human parameter sets.
4. Produce finite deformation.
5. Survive pose reset and replay.

This proves the animation contract without implementing a motion studio.

### 15.4 Resource tests

- Repeated shape updates do not leak GPU resources when disposed correctly.
- Replacing a human releases superseded geometry.
- Multiple human instances do not share mutable bone or material state accidentally.
- Core construction works in Node without a DOM.

## 16. Delivery sequence

### Phase 0 — Design contract

- This document.
- Coordinate, naming, and scope decisions.
- Initial parameter and rig-profile schemas.

### Phase 1 — Skeleton and blockout

- Headless parameter resolution.
- Stable skeleton and rest pose.
- Simple section-based body blockout.
- Skeleton and landmark overlays.
- CLI inspection and structural validation.

**Exit condition:** different body parameters move the same skeleton and blockout coherently.

### Phase 2 — Shaped geometry and skinning

- Torso, limbs, head, hands, and feet surfaces.
- Generated four-influence skinning.
- Semantic pose controls.
- Standard test pose suite.
- Basic materials and quality profiles.

**Exit condition:** the validation poses work on a range of bodies and the generated `AnimationClip` smoke test passes.

### Phase 3 — Usable laboratory

- Schema-driven browser inspector.
- Presets, seeded variation, JSON import/export.
- Weight and rig diagnostics.
- CLI pose checks and deterministic builds.
- Initial embedding documentation.

**Exit condition:** another project can import the library and construct, pose, inspect, serialize, and dispose of a human without using the demo.

### Phase 4 — Hardening

- Parameter-extreme testing.
- Deformation review and topology adjustments.
- Export/reimport compatibility test.
- Resource and multi-instance tests.
- API cleanup and versioned documentation.

The later motion-studio effort begins only after this foundation is stable.

## 17. Initial definition of done

The initial effort is complete when:

- A caller can create a human using only JavaScript and a parameter object.
- No Python, Blender, network asset, mesh file, or image texture is required.
- The human has a documented stable skeleton and real `THREE.Skeleton`.
- Body surfaces are skinned with valid generated weights.
- Major body, hand, finger, foot, jaw, and eye controls are exposed.
- Shape edits and pose edits follow separate, predictable paths.
- Multiple substantially different humans share the same rig profile.
- A standard `THREE.AnimationClip` can animate those humans through `AnimationMixer`.
- The browser lab can inspect parameters, bones, weights, sockets, and validation poses.
- The Node CLI can validate parameters, inspect a build, and run rig/pose checks.
- Seeded generation is deterministic.
- Parameter, rig, and pose formats are versioned.
- Disposal and multiple-instance behavior are tested.
- The public API and parameter handles are documented.

## 18. Principal risks and mitigations

| Risk | Mitigation |
|---|---|
| Shoulders, hips, or knees collapse during ordinary poses | Explicit joint loops and blend bands; fixed deformation pose suite from the first rigged blockout. |
| Parameter handles produce disconnected anatomy | One shared `AnatomyPlan`; geometry and rig consume the same landmarks. |
| Shape edits break active motion | Separate build and pose paths; preserve pose across transactional rebuilds. |
| Every new feature changes the skeleton | Versioned rig profile; stable core hierarchy; sockets and attachments instead of ad hoc bones. |
| Automatic skinning produces cross-body or cross-finger weights | Generate weights analytically from body sections; enforce side and region ownership. |
| Quality settings alter animation compatibility | Quality may change topology but never bone names, hierarchy, or required tracks. |
| The demo becomes an undocumented second implementation | Browser and CLI both call the public headless core; no anatomy or skinning logic in UI code. |
| The initial effort turns into a motion studio | Treat test clips and joint sliders as validation only; defer timeline, IK, retargeting, and clip management. |
| High parameter counts become unusable | Grouped metadata, sensible defaults, presets, seeded variation, locking/excluding parameters, and generated documentation. |
| A generic remesher makes handles and topology unpredictable | Prefer explicit section-based surfaces for version 1. |

## 19. Decisions to preserve

Unless a later design revision explicitly changes them, these are the foundation decisions:

1. Author the modeler and its normal tooling in strict TypeScript. Ship JavaScript ES modules. Route repeatable validation and inspection through typed core APIs used by both Node and the studio.
2. No runtime or build dependency on Blender, Python, or the img2threejs reconstruction pipeline.
3. A stable, versioned humanoid rig is part of the core data model.
4. Geometry and skin weights are generated together from one anatomical plan.
5. Shape construction and pose evaluation are separate operations.
6. All generated body variants share a rig profile; shape parameters do not alter skeleton topology.
7. Standard Three.js skinning and animation objects are the compatibility baseline.
8. Browser and CLI tools share the same headless implementation.
9. The initial browser tool is a rig/parameter laboratory, not a motion studio.
10. Motion authoring features must build on these contracts rather than bypass them.
