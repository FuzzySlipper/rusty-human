import data from './heroic-builds.json';
import { catmullRom, gaussian, mix, smoothstep } from '../mesh/geometry';

export const heroicReferences = data;

/** Half-width of the exposed anterior panel, inside both arm roots. */
export function warriorPanelWidth(waistWidth: number, shoulderWidth: number, v: number) {
  const blend = smoothstep(0, 1, v);
  return waistWidth * 0.46 * (1 - blend) + shoulderWidth * 0.345 * blend;
}

/** Signed anterior height in fractions of the source waist breadth.
 * Ease into the rib wall before reaching the axilla or costume boundaries. */
export function warriorFrontRelief(u: number, v: number) {
  const { bottom, top, rows } = data.warrior.frontRelief;
  if (u >= 1 || v <= bottom || v >= top) return 0;
  const x = u * (rows[0].length - 1), y = (v - bottom) / (top - bottom) * (rows.length - 1);
  const i = Math.floor(x), j = Math.floor(y);
  const line = (n: number) => {
    const row = rows[Math.max(0, Math.min(rows.length - 1, n))], end = row.length - 1;
    return catmullRom(row[Math.abs(i - 1)], row[i], row[Math.min(end, i + 1)], row[Math.min(end, i + 2)], x - i);
  };
  const relief = catmullRom(line(j - 1), line(j), line(j + 1), line(j + 2), y - j);
  // Retain the broad scan relief, then separate the three paired bellies at
  // the scale of the measured midline-to-rectus height on the clay surface.
  const rectus = gaussian(u - 0.30, 0.16) * (gaussian(v + 0.04, 0.071)
    + gaussian(v - 0.18, 0.076) + gaussian(v - 0.40, 0.074));
  const accent = 0.34 * data.warrior.ratios.abReliefPerWaist * rectus;
  return (relief + accent) * (1 - smoothstep(0.82, 1, u))
    * smoothstep(bottom, bottom + 0.11, v) * (1 - smoothstep(top - 0.12, top, v));
}

/** Bilinear sampling between measured thigh planes and lateral spokes. */
export function dancerThighRadius(t: number, angleDegrees: number) {
  const { angles, stations, rows } = data.dancer.outerThigh;
  const cell = (values: number[], at: number) => {
    let i = 0;
    while (i < values.length - 2 && values[i + 1] < at) i++;
    return { i, f: Math.max(0, Math.min(1, (at - values[i]) / (values[i + 1] - values[i]))) };
  };
  const y = cell(stations, t), x = cell(angles, angleDegrees);
  return mix(mix(rows[y.i][x.i], rows[y.i][x.i + 1], x.f),
    mix(rows[y.i + 1][x.i], rows[y.i + 1][x.i + 1], x.f), y.f);
}
