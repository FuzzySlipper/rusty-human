# A measured human recipe

Open **Compare recipe** in the studio to orbit the original blockout, the reference and the generated figure together. **Edit and pose this recipe** opens the measured figure in the regular inspector. The direct preset is `measured-hm08`.

## Reference and recipe

The authoring reference is the MakeHuman HM08 base from the local ClothCraft asset directory. The OBJ identifies its skin, eyeballs and joint markers by group. It was normalized from skin bounds to a stature of 1,750 mm. The reference body has 13,380 vertices and 26,756 triangles. The bundled OBJ retains its original CC0 notice. [Pinned upstream OBJ](https://github.com/makehumancommunity/makehuman/blob/a8bc2d54ff0ac92e78ff71431b1023eda42bf482/makehuman/data/3dobjs/base.obj) · [Local reference](../authoring/references/hm08.obj) · [Asset license](../authoring/references/CC0.md)

The generated character uses the factory's own lofts, part topology and skin weights. Its inputs are a versioned JSON recipe and the normal shape parameters. The source OBJ is loaded by the authoring command and the comparison page. [Recipe data](../src/core/recipes/hm08.json) · [TypeScript format](../src/core/recipes/measured.ts)

| Recipe element | What it describes |
| --- | --- |
| Landmarks and digit chains | Rest joint placement, segment lengths, hand direction and finger bends |
| Skull sections | Symmetric radial contours. Lower planes rise from the chin toward the back of the skull to follow the underside of the jaw |
| Face and ear depth fields | Local front and side relief. Sampled eyelid openings seat the procedural eyeballs |
| Folded ear surface | Millimetre displacements along all three axes on a regular grid spanning the ear and its attachment |
| Trunk, shoulder and pelvis | Transverse sections, an upper shoulder surface and the measured midline arch between the thighs |
| Arm, leg and ankle sections | Contours around the local joint axes and horizontal sections of the instep and heel |
| Palms, feet and digits | Skin depth across each palm, oblique sections from heel to forefoot, and radial profiles along the five fingers and five toes |

Shape controls apply relative to the measured rest body. Height and quality remain independent of recipe storage resolution, and all builds share the existing 52-bone profile.

## Reproduce and edit

Run from the project directory with the installed dependencies.

```sh
pnpm recipe:measure --out /tmp/hm08.recipe.json
pnpm recipe:compare --recipe /tmp/hm08.recipe.json --json
pnpm inspect --recipe /tmp/hm08.recipe.json --pose wave
pnpm validate --preset measured-hm08
```

Edit a radius in the arm station at `t = 0.52` and run the comparison again to see the upper-arm error change. An application can also supply its edited recipe directly.

```ts
import { createHuman, readMeasuredRecipe } from './src/core';

const recipe = readMeasuredRecipe(JSON.parse(recipeText));
const human = createHuman({ recipe, surfaceMode: 'blockout' });
human.setPose('wave');
```

`pnpm recipe:measure` regenerates the built-in recipe. `--source FILE` accepts another OBJ using the HM08 skin and marker groups. A different topology or an image-to-mesh result needs its own mapping of skin and anatomical landmarks to the recipe. The sampling, construction and comparison code can then be reused. [HM08 adapter](../authoring/measure-hm08.ts) · [Regression tests](../test/measured-recipe.test.ts)

## Jaw and ear close-ups

The neck and skull share a rim. The factory rounds the skin and its bone weights over a band on either side, measured in metres along the surface. The band narrows toward the chin to preserve its outline. On **Heroic feminine** at high quality, the 95th-percentile angle between triangles meeting across this rim fell from 49° to 9° at rest. The images use the same studio lighting. [Before](../shots/head-details/before.png) · [After](../shots/head-details/jaw-and-ear.png) · [Profile](../shots/head-details/profile.png)

The optional `auricleMm` field records a folded patch of skin from the HM08 ear. The authoring tool unwraps the connected surface while holding its scalp border in place, then samples it as vectors in millimetres. The factory fits that patch to both sides of the skull and gives the branching inner fold and tragus a small relief accent. The same surface follows the ear-size slider and the head bone. Older supplied recipes retain their authored ear-depth field. [Rear view](../shots/head-details/rear.png) · [Ear measurements](../authoring/measure-auricle.ts) · [Cartilage landmarks illustrated by Hunter et al.](https://onlinelibrary.wiley.com/doi/10.1002/ajmg.a.32599)

## Fit and visual evidence

The comparison samples the actual generated triangles halfway between the fitted section levels and spokes. Head and trunk measurements use the same grounded stature and one forward translation per region, derived at the forehead and mid-trunk respectively. Arm and leg radii are compared in each figure's joint-local frame. The two mean errors use exactly the probes that hit both candidates. Misses are reported separately.

| Region | Shared probes | Original mean | Recipe mean | Misses, original / recipe |
| --- | ---: | ---: | ---: | ---: |
| Head | 2,724 | 16.05 mm | 2.57 mm | 264 / 224 |
| Trunk | 2,388 | 41.23 mm | 1.58 mm | 86 / 32 |
| Arm | 272 | 5.31 mm | 0.61 mm | 0 / 0 |
| Leg | 256 | 11.84 mm | 0.87 mm | 0 / 0 |
| Open hand | 384 | 2.41 mm | 0.62 mm | 0 / 0 |
| Bare foot | 384 | 5.53 mm | 0.66 mm | 0 / 0 |

The full-figure views show the change in stance, waist, limb taper and forward head placement. The head study preserves the donor's brow-to-nose profile, narrower jaw and ear placement. Eyelid and lip edges remain softer than the source. The arm and leg scores cover the shafts. Shoulder and hip transitions still need visual judgment.

| Framing | Front | Three-quarter | Profile |
| --- | --- | --- | --- |
| Full figure | [Front](../shots/measured/body-front.png) | [Three-quarter](../shots/measured/body-quarter.png) | [Profile](../shots/measured/body-side.png) |
| Head | [Front](../shots/measured/head-front.png) | [Three-quarter](../shots/measured/head-quarter.png) | [Profile](../shots/measured/head-side.png) |

The same measured preset runs the ordinary wave, seated and Three.js mixer checks. [Wave](../shots/measured/measured-wave.png) · [Seated](../shots/measured/measured-sit.png)

## Hands and feet

The open hand and bare foot are generated from the same HM08 measurements on both sides. Every finger grows from shared palm vertices, including the thumb at the side. The five toes grow from a shared forefoot and flex with the existing toe bone. Nail plates use faces of the skinned surface. Older recipes without an extremity chart inherit the built-in measurements.

The web construction follows the Hand Workshop's adaptation of the showcase's `buildHandShell`. This factory derives joint positions, skin sections and closed poses in the full body's wrist frame. It fits the endpoint to each build's own palm and folded fingers, then interpolates the regular joint rotations during posing. [Showcase construction reference](https://github.com/img2threejs/img2threejs-showcase/blob/d5402fb792b9a88788137342eabd101ddaf47a93/src/demos/low-poly-humanoid/createLowPolyHumanoidModel.ts#L3363-L3618) · [Measured digit sections](../authoring/measure-extremities.ts) · [Curl control](../src/core/rig/hand-curl.ts)

The hand and foot comparisons use 384 area-spaced triangle centres on each donor region. The score is their mean distance to the nearest generated triangle in the open pose. The hand aligns at the wrist. The foot aligns at the floor under the ankle. The fist check separately measures each finger's tip and distal pad against the posed palm, and the thumb against the folded index and middle fingers. A negative clearance means the sampled point is inside the opposing skin.

The WAM r05 transplant donor in asset-pipeline has separate left and right hand meshes and named thumb and index chains. The generated recipe keeps five independently articulated digits. The built-in HM08 adapter traces its supplied landmarks and fits the four long fingers' rotation centres along those paths using measured joint-to-tip proportions. The imported recipe records the resulting pivots explicitly. The thumb-side and knuckle-end views follow the supplied sculpting reference. [WAM transplant source](/home/agent/dev/asset-pipeline/tools/splat-scaffold/transplant_hands.py) · [Hamilton and Dunsmuir, 2002](https://doi.org/10.1054/jhsb.2002.0822) · [Anatomy for Sculptors hand forms](https://anatomy4sculptors.com/blog/hand-anatomy-for-artists/)

At full closure the factory measures the outer skin of the curled fingers to place the opposing thumb. A standard glTF morph preserves joint volume, gathers the first web and compresses adjacent pads. The open hand has zero corrective weight. The measured figure's finger contact samples fall within 0.6 mm of the palm. The closest sampled point on the distal thumb pad sits within 0.1 mm of the folded fingers. The crease and soft-tissue detail beside the thumb are still simplified at close range. [Thumb side](../shots/hands-feet/fist-radial.png) · [Knuckle end](../shots/hands-feet/fist-distal.png) · [Open-to-fist playback](../shots/hands-feet/hand-curl.webp)

The fist correction preserves transverse thickness where the thumb emerges from the web. On the high-density measured hand, the section at 52% of the thumb path measures 13.8 mm open and 13.4 mm closed. The previous fist narrowed to 5.4 mm there. The comparison uses the exported hands in the same camera and light. [Thumb before and after](../shots/hands-feet/thumb-pinch-comparison.jpg)

The foot surface now starts on the straight lower shin. Closed cross-sections pass continuously around the ankle bones, instep and heel. In the high-density measured figure the previous surface had 13 adjacent triangle pairs turned more than 90° at rest, 48 at −22° pitch and 43 at +22°. The rebuilt surface has zero in all three positions, with a maximum turn under 33°. [Grounded outer profile](../shots/hands-feet/ankle-outer.png) · [Grounded inner profile](../shots/hands-feet/ankle-inner.png)

[Open](../shots/hands-feet/open.png) · [Half closed](../shots/hands-feet/half.png) · [Fist](../shots/hands-feet/fist.png) · [Palm view of the fist](../shots/hands-feet/fist-palm.png) · [Foot](../shots/hands-feet/foot.png) · [Hand beside source](../shots/hands-feet/hand-reference.png) · [Foot beside source](../shots/hands-feet/foot-reference.png)
