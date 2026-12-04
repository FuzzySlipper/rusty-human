import { Matrix4, Triangle, Vector3 } from 'three';
import type { HumanModel } from '../src/core/human';
import { triangleClearance } from '../src/core/rig/skin-contact';
import type { ReferenceMesh, SurfaceMesh } from './reference-mesh';

type Region = 'hand' | 'foot';

function localFrame(origin: Vector3, longitudinal: Vector3, palmar: Vector3) {
  return new Matrix4().makeBasis(longitudinal.clone().cross(palmar), longitudinal, palmar)
    .setPosition(origin).invert();
}

/** Area-spaced triangle centres on the raw donor. These comparison points
 * are independent of the cross sections and radial rays used for authoring.
 * Register the wrist axes or the ankle projection on the floor in mm. */
export function extremityErrors(source: ReferenceMesh, region: Region, human: HumanModel, surface: SurfaceMesh): number[] {
  const marker = (name: string) => source.markers.get('joint-l-' + name)!;
  const wrist = marker('hand'), ankle = marker('ankle'), distal = marker('finger-3-1').clone().sub(wrist).normalize();
  const palm = distal.clone().cross(marker('finger-2-1').clone().sub(marker('finger-5-1'))).normalize();
  const generated = human.anatomy.hands.L, foot = human.anatomy.feet.L;
  const referenceFrame = region === 'hand' ? localFrame(wrist, distal, palm) : new Matrix4().makeTranslation(-ankle.x, 0, -ankle.z);
  const modelFrame = region === 'hand' ? localFrame(generated.wrist.clone().multiplyScalar(1000), generated.direction, generated.palmNormal)
    : new Matrix4().makeTranslation(-foot.ankle.x * 1000, -foot.soleY * 1000, -foot.ankle.z * 1000);
  const points = surface.points.map(v => v.clone().applyMatrix4(modelFrame));
  const distance = triangleClearance(surface.faces.map(([a, b, c]) => new Triangle(points[a], points[b], points[c])));
  const sourcePoints = source.points.map(v => v.clone().applyMatrix4(referenceFrame));
  const candidates: { p: Vector3; area: number }[] = [];
  const size = source.heightMm / 1750;
  let total = 0;
  for (const [a,b,c] of source.faces) {
    const tri = new Triangle(sourcePoints[a], sourcePoints[b], sourcePoints[c]), p = tri.getMidpoint(new Vector3());
    const inside = region === 'hand' ? p.y > 6 * size && p.y < 220 * size && Math.abs(p.x) < 100 * size && Math.abs(p.z) < 70 * size
      : p.y < ankle.y * 0.94 && Math.abs(p.x) < 100 * size && p.z > -96 * size && p.z < 270 * size;
    if (!inside) continue;
    total += tri.getArea(); candidates.push({ p, area: total });
  }
  if (!candidates.length) return [];
  let j = 0;
  return Array.from({ length: 384 }, (_, i) => {
    const at = total * (i + 0.5) / 384;
    while (j < candidates.length - 1 && candidates[j].area < at) j++;
    return Math.abs(distance(candidates[j].p));
  });
}
