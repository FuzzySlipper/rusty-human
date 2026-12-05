# Clothing capture

The plan is puppet-studio's `docs/clothing-capture.md`: render this base body, dress it in an image, mesh the dressed image, and measure the clothes against the body the mesh was made from. This note records what is built so far and what it is known to miss.

## What runs

`src/core/capture.ts` does the measuring, and `src/core/mesh/captured-garment.ts` rebuilds the garment on a body. `pnpm capture` (`cli/capture.ts`) runs both on a `.glb` or `.obj` file.

1. **Register.** The raw mesh is fitted to the posed skin by yaw, uniform scale and translation, because meshers return an upright figure in their own frame.
   - A coarse yaw sweep (±12° around `yawGuess`) picks the start.
   - A *hull* pass follows. Every skin sample must lie inside the raw surface: one poking out costs fully, one a little under it costs a little, and one far under it costs almost nothing. The torso, legs and soles therefore pin yaw and scale, and the basin is wide.
   - A *trimmed* pass then fits the closest 35 % exactly, which is the bare skin.
   - Pairs whose normals disagree are dropped, such as a torso sample whose closest raw surface is the inside of a sleeve.
   - On the synthetic round trip (scale 1.04, yaw 3°, a few centimetres of offset) this recovers the transform exactly. Under 3 mm of per-point jitter it holds to about 1 mm, and it degrades past 5 mm.
2. **Measure.** From each skin vertex a ray runs out along the mesh's own normal (the one the garment is rebuilt on) and finds where it leaves the raw surface. That distance is the cloth height. Then:
   - A two-ring median plus 2 cm caps rays that slipped into the armpit or between the legs.
   - Rays that found nothing are filled from their neighbours.
   - Skin standing *out* of the hull is marked unmeasurable rather than read.
   - Heights are averaged over 1.5 cm on the skin, so the dense chest panel loses its noise as a coarse patch does.
3. **Coverage.** A vertex is covered where its height clears `max(6 mm, 2.5 × registration residual)`, smoothed so the cut runs as a line. Cloth that hugs the skin (boots, leggings) cannot be told from skin by shape. `covered: [...]` names those parts, and in the real flow the dressing mask should supply this.
4. **Wear.** Each covered skin part is cut along its coverage, and every shell point is held within ±4 mm of its measured height. The height field is relaxed over the skin, not as a membrane: a membrane pulls toward the skin over every convex limb, and a measured garment already spans its hollows. Each piece is then Taubin-faired and shaded with welded normals.

The outfit records the quality and the foot topology (`toes`) it was measured on. A captured outfit that covers the feet builds the wearer's feet to match. Wearing it at another quality is refused.

## Checks

`test/clothing-capture.test.ts` builds a dressed figure (long sleeves, jeans, boots), keeps only its outer hull and moves it into a drifted frame. It then checks that:

- registration recovers the drift;
- the coverage matches the outfit;
- the worn garment reads back the heights it was built from (median within 3 mm);
- the outfit graded onto a heavier build stays clear of that build's skin.

A second case checks registration under 3 mm of jitter.

![Round trip](../shots/capture/round-trip.png)

The source outfit (left) was meshed with 4 mm of jitter, captured, worn (middle) and graded onto a heavier build (right). The boot cuff is the undercut case below.

## Known gaps

- **The mesh must be of this body.** On `adventurer_base_aligned.glb` (puppet-studio's reference bundle, a figure not reconstructed from our body) the registration lands sensibly, but half the arm skin stands outside the sleeves and the sleeves come out torn ([trial](../shots/capture/adventurer-trial.png)). A foreign mesh needs a pose and shape fit before capture. The intended flow avoids this by meshing our own dressed render.
- **Thin and tight layers are invisible.** A boot within a few millimetres of the foot measures as skin; `covered` is the stopgap.
- **Undercuts are lost.** A boot cuff or a belt overhang that stands clear of the cloth below is read along the skin normal and comes back as a gentle bump.
- **No hanging cloth yet.** Skirts and capes are measured (`hangingFraction` in the report), but the rebuilt shell still follows the skin parts; step 6 of the design, separate hanging pieces, is not built.
- One material (`top`) is used for every captured piece.
