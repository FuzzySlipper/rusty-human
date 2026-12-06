# Agent Testing & Puppet Studio Integration Guide

Quick-reference for external agents and tools testing `rusty-human` (`parahuman`) or integrating it with `puppet-studio` / VDTM workflows.

## 1. Quick Start (Node / TypeScript)

```ts
import { createHuman, getSkinnedVertex8, inspectHuman, presetParams } from './src/core';
import { snapshot, raster, type Framing } from './authoring/orbit/surface';

// 1. Pass 1 — Fast featureless pose guide (exact same live 123-bone rig)
const human = createHuman({
  params: {
    ...presetParams('mpfb-paladin'),
    'outfit.top': 'longsleeve',
    'outfit.bottom': 'trousers',
    'outfit.shoes': 'boots',
  },
  quality: 'medium',        // 'low' | 'medium' (default) | 'high'
  surfaceMode: 'mannequin', // 'stick' | 'mannequin' | 'blockout' | 'styled'
  textures: false,
});

human.setPose('portrait');  // 'a-pose' | 'portrait' | 'wave' | 'guard' | 'sit' | PoseSpec
human.setHandCurl('R', 1);  // 0 = open relaxed hand, 1 = clenched fist
human.setHandCurl('L', 0);

// CPU orthographic render matching puppet-studio cameras
const guideSurf = snapshot(human, true);
const framing: Framing = { target: [0, 0.94, 0], orthoScale: 2.15, pitch: 25, size: 512, frames: 1 };
const guideImg = raster(guideSurf, framing, 0, 512, true);

// 2. Pass 2 — Flip the SAME live rig & pose to full MPFB styled mesh + wardrobe
human.setSurfaceMode('styled');
const styledSurf = snapshot(human, true);
const report = inspectHuman(human); // report.issues === [] on a healthy build
```

## 2. Critical Skinning & Rendering Rules

### Always use 8-weight CPU skinning on MPFB meshes
MPFB body meshes (`body.skin`) carry **8 bone influences per vertex**: standard Three.js `skinIndex`/`skinWeight` (weights 1–4) plus custom attributes `JOINTS_1`/`WEIGHTS_1` (weights 5–8).

- **WebGL:** Handled automatically via `enable8WeightSkinning(material)` (`onBeforeCompile` shader injection).
- **CPU / Headless Node:** Do **not** call raw `mesh.getVertexPosition(i, p)` on MPFB meshes—Three.js only evaluates the first 4 weights (which sum to `< 1.0` on multi-influence joints) and reads lazily-updated `skeleton.boneMatrices`, tearing `body.skin` into shards even in rest pose.
- **Use instead:**
  - `snapshot(human, withNormals)` from `authoring/orbit/surface.ts` (automatically dispatches 8-weight `getSkinnedVertex8` vs. 4-weight `skeleton.update()` + `getVertexPosition`), or
  - `getSkinnedVertex8(mesh, vertexIndex, target).applyMatrix4(mesh.matrixWorld)` exported from `src/core`.

### Coordinate System & Units
- Right-handed Y-up, **metres**: `+X` = character's anatomical left, `+Y` = up (`y = 0.000` floor sole plane), `+Z` = forward.
- `groundSoles()` automatically seats both styled feet and mannequin/stick flat feet on `y = 0.000` in rest, `portrait`, and `sit` poses.

## 3. Surface Modes (Pass 1 Guide → Pass 2 Styled Fit)

| `surfaceMode` | Build Time (MPFB) | Approx. Verts | Purpose |
| --- | ---: | ---: | --- |
| `'stick'` | `~230 ms` | `~7.1k` | Thin bone rods + joint spheres + compact egg head + live finger twigs. Pure pose/skeleton guide with zero body-girth bias. |
| `'mannequin'` | `~210 ms` | `~5.6k` | Featureless matte-clay artist mannequin (egg head, clear neck, 3-block ribcage/waist/pelvis scaled to live body girth, joint balls, tapered limbs, flat feet, live 5-finger capsule hands). Zero face/hair/cloth detail for image-gen pose guides. |
| `'blockout'` | `~250 ms` | `~14.5k` (`med`) | Bare clay anatomical MPFB skin + eyes + optional draped garments, no hair/textures. |
| `'styled'` | `0.5–4 s` | `15k–35k` (`med`) | Full MPFB skin, eyes, hybrid sculpted/1D-draped hair, 2D sewing-pattern wardrobe, Track 2 plate armor, and procedural textures. |

Calling `human.setSurfaceMode(...)` preserves the persistent 123-bone skeleton, active pose, hand curl, and sockets (`0.00 mm` bone drift between `'stick'` / `'mannequin'` and `'styled'`).

## 4. Mesh Density LODs (`quality`)

| `quality` | Base Skin Triangles | Cloth / Hair Detail | Best Use |
| --- | ---: | --- | --- |
| `'low'` | `~3,150` (CC0 MakeHuman `male1591` / `female1605` proxies) | Coarser cloth/hair tessellation | Fast tests, silhouette fitting loops, low-budget `.rvdtm` |
| `'medium'` *(default)* | `26,756` (canonical MPFB2 HM08 quad mesh) | Standard 2.5 cm cloth edge, smooth hair | Default studio, Puppet Studio VDTM export (`~25–35k` total verts dressed, safely `< 65,535` `u16` limit) |
| `'high'` | `107,024` (1-level Catmull-Clark subdivision) | Fine 1.95 cm cloth edge, dense hair | Close-up hero WebGL renders (exceeds `.rvdtm` `u16` vertex cap!) |

## 5. Complete Parameter & Enum Cheat Sheet

Run `pnpm docs:handles` (or `node --import tsx cli/phm.ts parameters`) for the full machine-readable JSON schema of every handle, min/max, default, and update path (`material` vs. `surface`).

### Basis & Archetypes
- `frame.basis`: `'mpfb'` *(default)* | `'hm08'` | `'procedural'`
- `body.archetype`: `'neutral'` | `'heroic-warrior'` | `'stout-innkeeper'` | `'soldier'` | `'heroic-dancer'` | `'heroic-fae'` | `'agile-rogue'`
- Key shape handles: `frame.height`, `body.gender` (`0` = female, `1` = male), `body.age`, `body.muscle`, `body.heroicMuscle`, `body.hourglass`, `body.fat`, `body.chestShape` (bust volume), **`body.nippleProjection`** (`0` = smooth bra-flat bust dome preventing pokey cloth peaks, `0.5` = neutral MPFB, `1.0` = accentuated).

### Wardrobe Enums (All Non-Bare Options Render on MPFB)
- `outfit.top`: `'none'` | `'tee'` | `'longsleeve'` *(wrist-length 2-segment forearm sleeves)* | `'tank'` | `'shirt'` *(elbow/mid-arm RPG shirt)* | `'tunic'` | `'robe'` | `'jerkin'` *(sleeveless medieval bodice/jerkin)*
- `outfit.bottom`: `'none'` | `'trousers'` | `'jeans'` | `'breeches'` | `'shorts'` | `'skirt'`
- `outfit.shoes`: `'barefoot'` | `'sneakers'` | `'boots'` | `'riding-boots'` *(with `outfit.bootHeight`, `outfit.bootCuffHeight`, `outfit.bootFlare`)*
- `outfit.cloak`: `'none'` | `'short'` | `'long'` | `'tabard'`
- `outfit.armor`: `'none'` | `'scout'` *(pauldrons + bracers)* | `'plate'` *(cuirass + pauldrons + bracers + greaves)*
- `outfit.belt`: `'none'` | `'cinched'` *(leather belt + buckle)* | `'sash'` *(contoured cloth sash)*
- `outfit.fit`: `0` (relaxed torso ease) → `1` (tailored close fit)
- `outfit.fullness`: `0` → `1.5` *(default `0.50`)* — independent sleeve billow, tunic/skirt flare, and breeches/trousers leg room without shrinking the body
- **Continuous garment extent handles:**
  - `outfit.hemLength`: `-0.22 m` → `+0.28 m` *(default `0`)* — lowers/raises tunic, robe, shirt, skirt & tabard hems
  - `outfit.sleeveLength`: `0.20` → `1.35` *(default `1.0`)* — shortens or extends sleeves smoothly toward the wrist (auto-enabling 2-segment forearm bend past the elbow)
  - `outfit.neckDepth`: `-0.035 m` → `+0.11 m` *(default `0`)* — high collar to deep scoop neckline
  - `outfit.hemFlare`: `-0.25` → `+0.65` *(default `0`)* — independent A-line hem sweep
- **Portrait stance controls:** `arms`, `armPitch`, `elbowFlex` (`-50°` straightens MPFB's bent rest elbows straight down), `forearms`, `palmFacing`, `toeOut`, `legs`, `handCurl`

### Hair & Facial Hair (Hybrid Sculpted + 1D `BodyField` Draped)
- `style.hairStyle`: `'bald'` | `'buzz'` | `'crop'` | `'bob'` | `'long'` | `'half-up'` | `'ponytail'` | `'braid'` | `'twin-braids'` | `'bun'` | `'topknot'` | `'curly'` | `'mohawk'`
- Modifiers: `style.hairPart` (`'center'` | `'left'` | `'right'` | `'swept'`), `style.hairBangs` (`'none'` | `'wispy'` | `'curtain'` | `'full'`), `style.hairLength` (`0.6`–`1.4`), `style.hairVolume`
- `style.facialHair`: `'none'` | `'stubble'` | `'moustache'` | `'beard'`
- External MakeHuman wigs: `parseMhcloHair(mhcloText, objText)` + `fitMhcloHair(parsed, morph, skinTris)` in `src/core/kernel/hair-external.ts`.

### Default Bodies (`src/core/default-bodies.json`)
All default bodies are MPFB2-only (legacy `procedural` and `hm08` presets have been removed from the catalog) and stored in `src/core/default-bodies.json` with `category` (`bare` | `clothed` | `armored`) and searchable `tags`:
- **Bare anatomy (fast, unclothed):** `mpfb-neutral`, `mpfb-warrior`, `mpfb-innkeeper`, `mpfb-soldier`, `mpfb-dancer`, `mpfb-fae`, `mpfb-rogue`, `mpfb-elder`
- **Clothed RPG cast:** `mpfb-paladin`, `mpfb-mage`, `mpfb-crusader`, `mpfb-wayfarer`, `mpfb-dancer-clad`
- **Armored RPG cast:** `mpfb-knight`, `mpfb-valkyrie`, `mpfb-merc`

Agents can list, inspect, add, edit, or delete default bodies via CLI (`pnpm presets`), and humans can filter, import, save, edit, or delete them directly in the Browser Studio (`pnpm dev` writes straight back to `src/core/default-bodies.json`):

```sh
pnpm presets list --json                                         # Browse curated default bodies with category, height, gender & tags
pnpm presets list --category clothed --tag female --json         # Filter by category / tag
pnpm presets show mpfb-wayfarer --json                           # Inspect a body's stored & resolved params
pnpm presets save mpfb-archer --params fitted.json --name "Archer" --tagline "Slim bowman in tunic & boots"
pnpm presets save mpfb-wayfarer --set outfit.bootFlare=0.30      # Edit an existing default body in place
pnpm presets delete mpfb-archer                                  # Remove a default body
```

## 6. CLI & Studio URL Parameters

### CLI Commands
```sh
pnpm typecheck                                          # Strict TypeScript check
pnpm test                                               # Full Vitest suite
pnpm validate                                           # Validate all curated MPFB default bodies across poses
pnpm presets list --json                                # List default bodies in src/core/default-bodies.json
pnpm inspect --preset mpfb-paladin --pose portrait --surface mannequin
pnpm boundaries --preset mpfb-wayfarer --front source.png --part-id-out part_id.png --json
pnpm fit --preset mpfb-wayfarer --front source.png --orbit-view 45:v045.png --check-view 90:v090.png --out fitted.json --report fit_report.json
pnpm match:hair --params rusty_human.json --front source.png --carve-wig auto --out rusty_human.json --wig-out wig.json
pnpm carve:cloth --params rusty_human.json --framing manifest.json --front f00.png --orbit-view=-90:f18.png --orbit-view=-180:f36.png --orbit-view=-270:f54.png --auto-hanging --out outfit.json
pnpm export:vdtm --params rusty_human.json --wig wig.json --outfit outfit.json --mitten-hands --quality medium --out proxy.glb --meta parametric_parts.json
pnpm docs:handles                                       # Dump all public PARAMS as JSON
pnpm build:lib && pnpm build                            # IMPORTANT: always run `pnpm build` last so dist/index.html is preserved
```

### Browser Studio (`pnpm dev` on port `5180`)
Query parameters supported on `http://localhost:5180/`:
- `?preset=mpfb-paladin` — load any preset id
- `?surface=mannequin` (or `stick`, `blockout`, `styled`)
- `?pose=portrait` (or `a-pose`, `wave`, `guard`, `sit`)
- `?quality=low` (or `medium`, `high`)
- `?ref=../media/<char>/source.png` — load a live semi-transparent Reference Photo Ghost Overlay, auto-enable Front Ortho (`0°`) lock, auto-align sole-to-crown & centerline, and enable 3D drag handles (`?refOpacity=0.45`, `?refLayer=behind`, `?ortho=1`)
- `?wig=<url>` / `?outfit=<url>` — load a carved `parahuman-wig/1` JSON or carved `parahuman-outfit/1` cloth residual JSON directly in the studio viewport
- `?step=0..7` — MPFB Edit Line step inspection
- `?plain=1` — disable procedural textures
- `?lighting=figure` — figure lighting mode

## 7. Puppet Studio / `.rvdtm` Integration & VDTM Export Profile

Use the headless VDTM export profile (`exportVdtmProfile(human)` in `src/core/vdtm-export.ts` or `pnpm export:vdtm`) when feeding `rusty-human` directly into `~/dev/puppet-studio`:
1. **Outer shell only (no shell doubling):** Culls skin triangles covered beneath opaque garments/boots/armor (preserving head, neck collar, forearms, hands, and a 1-ring boundary guard) and seals open garment loops (collar, cuffs, hems, boot rims) with inward-recessed caps so single-sided backface culling (`wgpu::Face::Back`) renders solid geometry with fewer triangles than `DoubleSide` doubling.
2. **Per-triangle garment IDs:** Writes both backwards-compatible 4-part `tri_part_ids` (`0=body, 1=head, 2=hand_r, 3=hand_l`) and rich `tri_garment_ids` (`0..13`: `skin_body`, `skin_head`, `skin_hand_r/l`, `eyes`, `hair`, `top`, `bottom`, `belt`, `boots`, `cloak`, `tabard`, `armor`, `garment_cap`).
3. **123 → 14 runtime bone weight collapse:** Collapses all 123 MPFB (or 52 legacy) authored weights directly onto Puppet Studio's 14 `VDTM_BONES` (`pelvis`, `spine1`, `spine2`, `head`, `upperarm_r/l`, `forearm_r/l`, `thigh_r/l`, `shin_r/l`, `foot_r/l`), embedded as `JOINTS_0`/`WEIGHTS_0` in the exported `.glb` and as base64 buffers in `parametric_parts.json`.
4. **Explicit `cloth_pieces` labels & build provenance:** Emits exact vertex/triangle masks and `[0..1]` root-to-hem looseness ramps for `orbit_cloth` piece types (`robe_skirt`, `cape`, `tabard`, `sleeves`, `long_hair_hood`) so `orbit_cloth` doesn't have to infer them geometrically, and stamps `source_build: { commit, dirty }` on `VdtmMetadata` (`parametric_parts.json`) and `phm export --json`.
5. **Garment-boundary report & unified fitter:** `pnpm boundaries` renders semantic part-IDs (`featureId` extended to `garment.*` and `armor.*`), segments the painting by recipe colors, reports `neckline`, `belt`, `hem`, `sleeveEnd`, and `bootCuff` offsets in cm, and flags handles at min/max bounds. `pnpm fit` drives body proportions, straight-arm stance, garment extents (with an offset-guided initial jump from `analyzeGarmentBoundaries` to close 15–25 cm garment misses in one run), and multi-view orbit depth handles (`chestDepth`, `belly`, `glutes`, `fit`, `fullness`, `hairVolume`) with held-out check views.
6. **Hair matching & custom carved wigs (`pnpm match:hair`):** Extracts shadow-aware hair pigment masks and median hex `style.hairColor`, ranks all 13 built-in `style.hairStyle` presets and tunes `hairLength`/`hairVolume`/`hairBangs`, and optionally carves a custom `parahuman-wig/1` `WigSurface` (multi-view visual hull when `>= 3` orbit views span the orbit, or single-view revolved portrait wig from `source.png`) seated cleanly on MPFB's morphed skull while preserving eyebrows/facial hair.
7. **Carved cloth residuals (`pnpm carve:cloth`):** Generalizes visual-hull ray carving from the wig carver to garments and body skin (`carveClothResidual` in `authoring/orbit/cloth-carve.ts`), with z-buffer exterior visibility gating, contiguous-excess guards, horizontal-biased draped normals, pinned boot soles (never dipping below floor `y = 0`), and post-smoothing hull clamping. Stores per-vertex cloth heights inside `CapturedOutfit` (`parahuman-outfit/1` `garmentResiduals`) so billowing capes, flared robes, and custom silhouettes wear back cleanly on MPFB (`createHuman({ outfit })` / `human.setOutfit(outfit)`), stay bound to 8-weight skinning across poses, and flow directly into `exportVdtmProfile`. Pass `--auto-hanging` to auto-enable `outfit.cloak: 'long'` or `outfit.top: 'robe'` when unmodeled hanging silhouette volume is detected. **Azimuth sign convention:** `camera()` turns the same way as Puppet Studio banks (`-90°` = camera on figure's right / `-X`, e.g. Studio `f18`; `-180°` = back / `f36`; `-270°` or `+90°` = camera on figure's left / `+X`, e.g. Studio `f54`) — use `--orbit-view=-90:f18.png` with `=` so negative degrees are not parsed as flags, and carve at the same `--quality` level the body will be built at (vertex-count mismatches emit a warning).
