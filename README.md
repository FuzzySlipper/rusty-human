# Parahuman

A strict TypeScript factory for editable, rigged Three.js humans. The studio opens on a bare clay figure. Choose **Surface → Styled** to compare the same build with its hair, clothing and materials. The public library defaults to the styled model.

**Measured HM08** rebuilds a 1.75 m MakeHuman reference from editable anatomical measurements. Use **Compare recipe** for synchronized source, recipe and original-blockout views, or select **Measured HM08** from the body presets. [Worked recipe and captured comparison](docs/measured-recipe.md)

**Mara Fen study** follows a new character from the initial painting through an automatic front fit, guided repaint, painted orbit and rigged export. Use the study link in the studio to compare individual views. The saved paintings support a single-command CPU replay. [Character study and replay commands](examples/characters/mara-fen/README.md)

**Iven Rook study** compares the previous and portrait fitters on a second drawing. Inspect the hands and boots with registered contour, pose-axis, centre-offset and clay overlays. The hair is reconstructed from the orbit as a detachable wig. [Character and results](examples/characters/iven-rook/README.md) · [Portrait controls and img2threejs sources](docs/portrait-correspondence.md)

The project is licensed under [Apache-2.0](LICENSE). [Third-party notices](NOTICE)

## RPG body builds

Choose **Heroic masculine** or **Heroic feminine**, then open **Body → Shape**. **Heroic musculature** widens the shoulders and adds volume to the deltoids, biceps, triceps, chest and lats. **Hourglass** shapes the waist, hips and upper thighs. **Bust volume** independently controls breast fullness, including forward projection and the lower and outer curves. The three sliders combine on either anatomical basis. **Frame → Upper body** shows the silhouette from shoulders to hips. [Muscular build](shots/body-builds/heroic-masculine.png) · [Heroic feminine at 75%](shots/body-builds/heroic-feminine.png) · [Maximum bust in profile](shots/body-builds/bust-maximum-side.png) · [Blended build](shots/body-builds/mixed.png) · [Jaw and ear close-up](shots/head-details/jaw-and-ear.png)

**Compare reference proportions** under the shape sliders measures the current build against the warrior or dancer. The warrior supplied shoulder breadth and anterior muscle relief. The dancer supplied waist, bust, outer-hip and thigh proportions. `pnpm recipe:heroic` runs the same comparison on both presets. [Measurements and comparison views](docs/heroic-calibration.md)

Recipes store all three controls from 0 to 1. Bust volume uses the existing `body.chestShape` key, with a default of 0.18. Heroic musculature and Hourglass default to zero. The fitted shirt, sleeves and trousers follow the shaped skin on the same rig.

```ts
import { createHuman, inspectBodyBuild, presetParams } from 'parahuman';

const human = createHuman({ params: presetParams('measured-hm08') });
human.update({ 'body.heroicMuscle': 0.45, 'body.hourglass': 0.35, 'body.chestShape': 0.6 });
const { rest, neck, shoulders } = inspectBodyBuild(human);
```

`rest` reports the shoulder-joint span, chest/waist/hip widths and depths, and left upper-arm circumference in millimetres. `rest.bust` measures left and right breast projection from the rib wall, sternum setback at each peak, and the triangle count across the front chest. The neck and shoulder reports measure adjacent skin triangle angles in the current pose. The jaw report isolates the angle across its shared rim. The ear measurements track the folded rim and bowl through the **Face → Ear size** range. The studio's **Check current pose**, `pnpm inspect` and `pnpm validate` use the same measurements.

## Run and inspect

Use Node 22 and the pnpm lockfile. Run these commands from the project directory.

```sh
pnpm install
pnpm dev
pnpm validate
pnpm inspect --preset heavy --pose sit
pnpm docs:handles
pnpm typecheck
pnpm test
```

The studio runs on port 5180. **Frame → Head** keeps the face centered while switching between **Front**, **Side** and **3/4**. **Pose → Check current pose** measures the visible model without moving it. The measured rims join the shoulders, hips, wrists, ankles and both ends of the neck. **Sit** places both soles on the floor and shows a seat guide at the measured underside of the pelvis. The **Floor** control also hides the guide for an unobstructed inspection.

**Pose → Hand closure** has independent **Left hand** and **Right hand** sliders. Use **Frame** beside either slider for the palm, thumb-side, dorsal and knuckle-end views. Frame either foot for its inner and outer ankle profiles. **Figure lighting** shows a detail under the same lights and floor shadows as the full figure. **Compare recipe → Hand** or **Foot** aligns the generated shape and the measured source.

## Pose a hand

Each side takes one continuous value from `0` (open) through `0.5` (loose curl) to `1` (fist). The fingers fold at staggered rates and the thumb crosses the fingers as the hand closes. Apply a body pose first, then adjust either hand.

```ts
human.setPose('wave');
human.setHandCurl('L', 1);
human.setHandCurl('R', 0.3);
const pose = human.getPose();
```

For a saved pose, `{ "handCurl": { "L": 1, "R": 0.3 } }` is sufficient. Explicit joint rotations in the same document take precedence. After an individual finger edit or a mixer override, `getHandCurl(side)` returns `null` and `getPose()` saves the actual joint rotations for that side. Shape edits refit the grip to the new skin. [Hand and foot study](docs/measured-recipe.md#hands-and-feet)

Exported GLBs include the one-second `hand.close.L` and `hand.close.R` clips. Each drives fifteen digit joints and one skin shape for the compressed pads, gathered thumb web and knuckles. Scrub a clip from 0 to 1 second for the same gesture, or play it backwards to reopen. Three.js callers can get the clip with `human.getHandCurlClip('L')`. [Watch the slider move](shots/hands-feet/hand-curl.webp)

### Use the hand in another project

The **GLB** button beside each hand exports that side with its current pose, materials and curl clip. The wrist is at the origin, +Y points along the fingers, +Z faces the palm, and distances are in metres. The open wrist rim is the attachment edge. The standalone rig contains the wrist and its fifteen finger joints. [Left hand GLB](examples/hands/measured-left.glb) · [Right hand GLB](examples/hands/measured-right.glb)

Use `await human.exportHandGLB('L')` in the browser or generate a hand directly from a preset or saved recipe in Node. The CLI writes material colours. The studio also carries through the selected texture maps.

```sh
pnpm hand:export --preset measured-hm08 --side L --out left-hand.glb
pnpm hand:export --params saved-human.json --side R --out right-hand.glb
```

## Validate and inspect

`pnpm validate` builds Heavy, Willow and Measured HM08 independently and exercises the A-pose, wave, seated pose and a standard named Three.js elbow clip. Its measurements include deformed skin travel, floor height and the largest separation between corresponding rim vertices. Structural failures identify the check and part and set a nonzero exit code.

`pnpm inspect` prints JSON with the resolved parameters, pose, rig profile, rest and posed joints, sockets, per-part counts and bounds, rim measurements and diagnostics. Pass `--params FILE` to read a flat parameter patch or a studio **Copy config** document. Both commands evaluate a saved pose. The preset supplies defaults for fields omitted from the file. Automation can invoke the same CLI directly.

```sh
node --import tsx cli/phm.ts validate --json
node --import tsx cli/phm.ts inspect --params saved-human.json
node --import tsx cli/phm.ts inspect --preset measured-hm08 --pose wave --left-curl 1 --right-curl 0.3
node --import tsx cli/phm.ts parameters
```

`inspectHand(human, side)` reports wrist-local fingertip reach, finger-to-palm clearances and thumb contact with the folded index and middle fingers, in millimetres. Its `thumb.shaft` rows compare open and posed widths between the web and the outer thumb joint. `inspectFistSilhouette` measures enclosed openings in radial and knuckle-end projections, in square millimetres. `inspectAnkle` measures turns between neighbouring triangles on the ankle and its join. `pnpm validate` sweeps hand closure and checks both ankles at rest and at ±22° of pitch.

## Capture an outfit

`captureOutfit(human, rawMesh)` measures the clothing on a mesher's reconstruction of this figure dressed, and `createHuman({ outfit })` wears it. The outfit stores one cloth height and one coverage value per skin vertex, so it grades onto any other build at the same quality. The design is in puppet-studio's `docs/clothing-capture.md`, and what is built so far is in [docs/clothing-capture.md](docs/clothing-capture.md).

```sh
pnpm capture --body recipe.json --mesh dressed.glb --out capture/ --covered body.foot.L,body.foot.R
```

The command writes `outfit.json`, `capture-report.json` and clay renders of the bare body, the registered mesh and the outfit worn.

## Extending the factory

1. Define a public handle and its limits in `src/core/params.ts`. Both the inspector and CLI use the same definitions. Put measured joint positions, proportions and cross sections in `src/core/anatomy.ts`.
2. Generate named parts and their local weights in `src/core/mesh/`. For a joint shared by two parts, record corresponding rim indices and copy their bind positions and weights. `src/core/surfaces.ts` assembles the parts on one persistent skeleton.
3. Implement repeatable measurements in `src/core/inspection.ts` or `src/core/validation.ts`. Exercise the public API in `test/blockout.test.ts`. Run the camera and pose comparison to inspect silhouettes and joint volume.

Geometry, materials and local joint transforms have separate update paths. A valid shape change refits the existing bones in model space and replaces the generated surfaces. Sockets, attachments on those sockets, manual rotations and running bone tracks survive the edit. The current skeleton profile is `parahuman-blockout-v1`. The full facial and twist rig is a later milestone in [DESIGN.md](DESIGN.md).

The visual target and the construction reference are recorded in [DESIGN.md](DESIGN.md#visual-quality-reference).

## Captured views

These are original high-density studio captures. Each seated view includes the measured joint gaps in the inspector. The facial studies use the studio's head camera.

| Body | Neutral front | Neutral profile | Wave | Seated profile |
| --- | --- | --- | --- | --- |
| Heavy | [Front](shots/blockout/heavy-front.png) | [Profile](shots/blockout/heavy-profile.png) | [Wave](shots/blockout/heavy-wave.png) | [Sit](shots/blockout/heavy-sit.png) |
| Willow | [Front](shots/blockout/willow-front.png) | [Profile](shots/blockout/willow-profile.png) | [Wave](shots/blockout/willow-wave.png) | [Sit](shots/blockout/willow-sit.png) |

These earlier captures show the original shoulder and garment construction. The current wave and seat checks exercise the fitted skin and clothing. The brow, eyelids and mouth remain simplified at character-view distance. [Athlete head](shots/blockout/athlete-head.png) · [Head profile](shots/blockout/athlete-head-profile.png)
