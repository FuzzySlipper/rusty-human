# Mara Fen, ferry keeper

Mara is the first drawing-to-orbit trial. The character brief called for auburn hair with a silver streak, an indigo quilted work jacket, an ochre scarf and sash, slate trousers and cuffed boots. A generic Puppet Studio mannequin supplied the initial pose. Rusty Human then supplied the body, camera guides, editable shape recipes and final rig.

![Initial drawing, fitted body, guided repaint and orbit-painted surface](stages.png)

[Open the comparison page](review.html) · [Watch the generated orbit](painted-orbit.mp4) · [Download the rigged character](character.glb)

## What changed

| Evidence | First body | Refined body |
| --- | ---: | ---: |
| Original drawing, front silhouette | 0.774 | |
| Guided repaint, front silhouette | 0.775 | |
| Four cardinal orbit silhouettes, mean IoU | 0.853 | 0.861 |
| Four diagonal orbit silhouettes, mean IoU | 0.857 | 0.861 |
| Four-view projected paint, mean absolute RGB error on held-out figures (0–255) | 34.85 | 34.82 |

The neutral starting body scored 0.506 against the drawing. A single front image leaves stature and hidden depth ambiguous. We assumed 1.72 m and automatically registered the drawing to the pose-guide canvas by height and centre. Both front scores use that same registration method. The orbit comparisons use the scheduled guide cameras. H3 can lead or lag their angles as it paints the turn. Silhouette IoU measures the intersection of the painting and mesh masks divided by their union. [Neutral body against drawing](evidence/front-before-overlay.png) · [First fit against drawing](evidence/front-after-overlay.png)

The first fit changed the stance, limb lengths, shoulder, waist and hip widths, and head size. The repaint kept Mara recognizable and produced glossier highlights. The orbit reduced chest depth from 1.00 to 0.93 and waist width from 0.895 to 0.8425, increased leg girth from 1.04 to 1.0925, loosened the clothing fit from 0.55 to 0.45, and opened the arms by one degree. Two diagonal silhouettes improved and two slipped slightly. The main visual gain came from acquiring the sides and back of the costume. The four-view paint error barely changed.

![First and refined silhouettes against a fitting and a reserved camera](evidence/orbit-comparison.png)

Measured on the bare resting skin, chest depth went from 287.4 to 268.2 mm and waist width went from 266.1 to 250.5 mm. [Body measurements](body-changes.json) · [Profile before](evidence/before-profile.png) · [Profile after](evidence/after-profile.png)

The geometry comparison reserves the four diagonals from the slider search and uses them for the promotion decision. The paint comparison projects only the four cardinal paintings onto each body to predict those diagonals. For the final appearance preview, 24 directions contribute colour with a visibility test. The final preview looks between two of those cameras. A standard GLB viewer displays a softer vertex-colour bake, especially on the cuffs, boots and face. The export is a native rigged GLB; the production game-format pack is a separate integration. [Projected appearance](final-projection.png) · [Reloaded GLB colours](glb-vertex-colors.png) · [Pose and hand checks](export-check.json)

## Intervention

| Action | Observed in this run |
| --- | --- |
| Art direction | An operator specified the brief, scale assumption, starting hair/clothing categories and palette. |
| Character fitting | Zero hand-placed landmarks, painted masks or hand-adjusted body sliders. |
| Image selection | First drawing and first repaint accepted. Orbit samples selected from the camera schedule. |
| Generation retry | One. A 49-frame guide returned 56 painted frames. That take was archived before fitting. A 73-frame guide with the same seed returned 73 frames. |
| Worker time | Qwen drawing 14.4 s, repaint 27.7 s, mismatched orbit 73.6 s and accepted orbit 138.0 s. |
| Saved-evidence replay | 13.9 s for the front stage, 13.3 s for the orbit stage and 2.5 s for projection/export on this host. Operator supervision, integration and visual review time are additional. |

A separate replay with the entire orbit bank removed kept the first recipe and exported the rig with the front repaint and authored base colours for unseen surfaces. Both hand clips still moved the attached fingers with a measured zero gap around the wrists. [Fallback check](evidence/fallback-check.json) · [Fallback appearance](evidence/fallback-preview.png) · [Archived first orbit](evidence/timing-retry.jpg)

## Replay

From the Rusty Human root, these commands repeat the body fits, held-out comparisons, colour projection and GLB export from the saved paintings on CPU.

```sh
pnpm character replay --case examples/characters/mara-fen --out /tmp/mara-replay
pnpm inspect --params /tmp/mara-replay/final-body.json
```

The guide stage prepares the shaded and depth movies used by a generation worker.

```sh
pnpm character guide --case examples/characters/mara-fen --out /tmp/mara-replay
```

The guide writer uses FFmpeg. For a freshly generated orbit, put the worker's `orbit/run.json` and numbered `orbit/frames/frame_00001_.png` images beside the generated `orbit/guide` in the run directory. Run `pnpm character sample`, then `refine` and `export` with the same case and output paths. Sampling records mismatched timelines or missing frames. An unusable bank retains the previous recipe. Input masks use alpha or a green-screen key, so this trial's wardrobe uses indigo and ochre.

The three inference jobs used existing LAN workers. Their API graphs are saved with portable input names. The drawing takes `pose-guide.png`. The repaint takes `front-guide.png` and `drawing.png` with the original brief and the added appearance instruction. The H3 worker takes the registered `orbit-reference.png`, `shaded.mp4` and `depth.mp4`. All generated drawings and camera samples in this case are original to the trial. [Prompts, seeds and job records](generation.json) · [Drawing workflow](workflows/drawing.json) · [Repaint workflow](workflows/repaint.json) · [Orbit workflow](workflows/orbit.json) · [Registered orbit reference](evidence/orbit-reference.png)

[First recipe](front-body.json) · [Final recipe](final-body.json) · [Front fit](front-fit.json) · [Orbit fit and candidate history](orbit-fit.json) · [Projection measurements](projection.json)
