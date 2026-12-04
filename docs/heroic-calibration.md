# Heroic body calibration

The **Heroic masculine** and **Heroic feminine** presets use two local RPG character studies. The shipped recipe contains proportions, a small anterior torso height field and outer-thigh sections. The generator builds the skin on its own rig. [Calibration recipe](../src/core/recipes/heroic-builds.json)

## Measure a build

In the studio, open **Body → Shape → Compare reference proportions** and choose **Warrior** or **Dancer**. The table compares the current sliders to the selected reference. A worker measures a separate high-density clay figure with the upper arms registered to the reference angle. The pose in the viewport stays available for editing.

From the project directory, the first command compares both stock presets to the checked-in measurements. The second remeasures the local GLBs and writes an editable copy of the recipe.

```sh
pnpm recipe:heroic --json
pnpm recipe:heroic --source-dir examples/bodies --out /tmp/heroic-builds.json
```

The local source files are `examples/bodies/warrior character 3d model.glb` and `examples/bodies/dancer.glb`. Their scene transforms and bind poses are applied before sectioning. The browser, CLI comparison and exported characters use the compact numerical recipe. [Authoring adapter](../authoring/heroic-calibration.ts) · [Shared measurement](../src/core/heroic-inspection.ts)

## Warrior

The longer end of each boot establishes forward. Projected from the ankle line, the toes reach about 2.9 times as far as the heels, toward the source’s −Z axis. With no skeleton in this GLB, the shoulder level is a visual registration through the exposed deltoids at 78.5% of the file’s vertical bounds. Three nearby transverse cuts measure shoulder breadth. The waist is the narrowest central contour in the exposed band above the belt. An upper-arm angle of 21.4° comes from the centres of the two bare arms below the armpits.

The torso chart measures paired front-facing depths from the abdomen to the upper chest. A fine smoothing pass reduces surface noise, and a broader pass removes posture and ribcage curvature. The remaining relief follows the pectorals and abdominal muscles as the heroic slider increases. The skull and posterior torso use the factory’s anatomical basis. [Original preset](../shots/heroic-calibration/warrior-before.png) · [Calibrated preset](../shots/heroic-calibration/warrior.png)

| Measurement | Reference | Previous preset | Calibrated preset |
| --- | ---: | ---: | ---: |
| Shoulder breadth / shoulder height | 0.405 | 0.412 | 0.403 |
| Waist / shoulder height | 0.227 | 0.179 | 0.227 |
| Shoulders / waist | 1.782 | 2.302 | 1.778 |
| Pectoral relief / waist | 0.056 | 0.020 | 0.057 |
| Abdominal relief / waist | 0.045 | 0.002 | 0.051 |

## Dancer

The dancer’s hip and upper-arm joints register the torso below the hood. The exposed waist sets the width scale. Four chest cuts measure the covered bust envelope, so its width and forward projection are artistic guides. Paired posterior probes run across the outer seat, clear of the hanging centre panel. Five outward spokes at eight femur stations measure the skin visible on the lateral thighs.

The dancer's proportions correspond to **Heroic feminine** with **Bust volume at 18%** and **Hourglass at 100%**. The preset opens at 75% bust volume, with room to increase the projection and round the underside further. The hips, glutes and upper thighs follow the Hourglass control. [Dancer calibration](../shots/heroic-calibration/dancer.png) · [Current preset](../shots/body-builds/heroic-feminine.png) · [Maximum bust](../shots/body-builds/bust-maximum.png)

| Measurement | Reference | Previous preset | Dancer setting (18%) | Heroic feminine (75%) |
| --- | ---: | ---: | ---: | ---: |
| Bust / waist | 1.407 | 1.296 | 1.402 | 1.447 |
| Hips / waist | 1.844 | 2.066 | 1.844 | 1.850 |
| Bust projection / waist | 0.226 | 0.239 | 0.226 | 0.392 |
| Seat projection / waist | 0.360 | 0.563 | 0.363 | 0.363 |
| Waist level, hip to shoulder | 0.375 | 0.449 | 0.391 | 0.391 |
| Outer thigh / femur length | 0.210 | 0.212 | 0.211 | 0.211 |

The previous column uses the same measurement on commit `bf0d737`. All values are dimensionless. Muscle relief is the forward distance of the paired muscle probes relative to the midline, divided by waist width. Waist level runs from zero at the hip joints to one at the shoulders. [Profile regressions](../test/heroic-calibration.test.ts)

For a physical measurement in the studio, choose **Pose → Check current pose**. The factory samples the resting skin halfway across each side of the ribcage. It measures how far the bust projects beyond a line joining the lower ribs and upper chest at that same lateral position. On the 1.75 m Heroic feminine figure at high mesh density, this gives 78 mm at 18%, 89 mm at 50%, 120 mm at 75% and 161 mm at 100%. The chest panel adds samples around and up each breast, with shared vertices along its joins to the original torso. [Maximum side view](../shots/body-builds/bust-maximum-side.png) · [Volume and pose regressions](../test/bust-volume.test.ts)
