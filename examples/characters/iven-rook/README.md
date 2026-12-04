# Iven Rook, upland post rider

Iven is a second, newly generated character with a lean build, swept white hair, a red riding doublet, buff breeches and folded boots. The generic mannequin supplied the first pose guide. The previous fitter from `b123a5f` and the portrait fitter both received the **same original drawing**. The orbit was then generated from the portrait fit and repaint.

[Open the overlay comparison](review.html) · [Painted turntable](painted-orbit.mp4) · [Rigged character](character.glb) · [Detachable wig](wig.glb)

![Original drawing, first fit, guided repaint, and orbit-painted body](stages.png)

## Did the hands and feet move closer?

| Original drawing, frontal IoU | Previous fitter | First portrait fit | After orbit and wig |
| --- | ---: | ---: | ---: |
| Hands | 0.373 | 0.602 | 0.602 |
| Feet | 0.546 | 0.838 | 0.838 |
| Folded cuffs | 0.836 | 0.944 | 0.939 |
| Whole figure | 0.799 | 0.784 | 0.791 |

Both sides contribute to each regional mean. Visible hand colour is estimated from the isolated distal hand in the painting and compared with a depth-tested mesh hand ID. Ambiguous colours use the silhouette window. The foot and cuff windows compare the image-registered outer contours. A sustained drop in calf width locates a visible cuff edge. Overlapping feet in profile contribute one visible region. Reported offsets point from the mesh centre toward the observed centre, in pixels on the 256-pixel evaluation canvas. The generator also measures the physical palm and heel-to-toe axes. A frontal silhouette alone leaves the facing direction ambiguous.

![Previous and portrait fits beside the hand and boots in the original painting](evidence/pose-comparison.png)

The procedural control put its palm normals about 78° from the inward direction. Iven's fitted hands sit about 10° from inward with the thumbs forward. Heel spacing changed from 279 to 216 mm, with 26° turnout on both feet and level sole contact. The underdrawing retained the first hand settings when the orbit candidate lowered hand IoU to 0.538. Some separation and thickness differences remain between painted fingers. [Per-region readings, signed offsets and rig axes](portrait-check.json) · [Fit history and regional retention](orbit-fit.json)

On four reserved orbit diagonals, the final fit scored about 0.37 on visible hands and 0.83 on feet, against roughly 0.22 and 0.58 for the control. These paintings followed the new guide, so the original drawing is the independent comparison between fitters. The local improvements came with a small decrease in Iven's whole-front score.

As a transfer check, another CPU fit used Mara Fen's original image, starting outfit and camera. Hands went from 0.582 to 0.634, feet from 0.391 to 0.736, cuffs from 0.723 to 0.875 and whole-figure IoU from 0.774 to 0.847. That check used the existing painting. [Mara transfer measurements](evidence/mara-transfer.json) · [Aggregate results](comparison.json)

## Image-derived wig

![Observed pigment, original crop, mounted wig and detached shell](evidence/wig-comparison.png)

Twelve evenly spaced painted directions supply the hair pigment and the outer silhouettes. Skin from the frontal face supplies a competing colour exemplar. Carving along scalp rays bounds the hair volume. Visible hair determines the lower edge of each meridian, with the brow protecting the face. The resulting closed shell uses 2,466 vertices and 4,928 triangles. Its recipe stores geometry in head-relative units. The separate GLB is in metres relative to the head bone. The full GLB includes the wig as a child of that bone.

Four intervening orbit directions were reserved from reconstruction. Mean hair-mask IoU rose from **0.036 to 0.845** compared with the procedural crop. On the registered original front drawing the gain was smaller, **0.150 to 0.165**. The original and the generated turn place the head and hairline differently. The shell supplies the swept volume and nape; most strand detail comes from the paint. The masks are estimates and can confuse face highlights with hair. When evidence is sparse or the candidate loses on the reserved views, the factory keeps procedural hair. [Hair measurements and original-front check](wig-fit.json) · [Head-local surface recipe](wig.json)

The reloaded character has 52 bones. Both hand-closure clips moved sampled fingers about 90 mm with zero measured wrist gap. At full closure the distal thumb pad was 0.27 mm from the folded fingers. A 30° head turn moved wig vertices about 66 mm while the head-local drift was below 0.001 mm. The standalone accessory matched the mounted geometry after reload. [Export check](export-check.json) · [Fist and fallback checks](evidence/rig-check.json) · [Reloaded vertex colours](glb-vertex-colors.png) · [View-dependent projection](final-projection.png)

## Intervention and replay

The operator chose the brief, 1.72 m scale assumption, initial clothing and hair categories and palette. The drawing, guided repaint and 73-frame H3 orbit each used the first generation. No one placed landmarks, painted masks, chose individual views or edited a character slider to obtain these fits. Software development and visual supervision took additional time. [Generation record, prompts and seeds](generation.json) · [Actual GPU workflows](workflows/)

```sh
pnpm character replay --case examples/characters/iven-rook --out /tmp/iven-replay
pnpm inspect --params /tmp/iven-replay/final-body.json
```

The CPU replay produces the first and orbit body fits, the candidate wig and its acceptance decision, the painted GLB, and registered contour/axis/centre-offset passes. `control-body.json` supplies the independently fitted historical baseline. Omitting it still produces the current character's diagnostics. The `audit` and `wig` stages can also run independently after fitting. The `wig` stage is enabled by `"hairCapture": "orbit"`. [Front recipe](front-body.json) · [Final recipe](final-body.json) · [Camera and scale](camera.json) · [Workflow sources](../../../docs/portrait-correspondence.md)
