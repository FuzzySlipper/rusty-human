import { Vector3 } from 'three';
import type { HumanModel } from './human';
import type { earLandmarks } from './recipes/auricle';
import { SIDES } from './rig/bones';

/** Measure the fitted vertices in the skull's moving frame. Forward points
 * toward the face; a positive return places the helix behind its scalp root. */
export function inspectEars(human: HumanModel) {
  const mesh = human.meshes['body.head'], samples = mesh.geometry.userData.surfaceSamples as Record<string, number> | undefined;
  if (!samples) return [];
  human.root.updateWorldMatrix(true, true);
  const toHead = human.skeleton.bones.get('head')!.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
  return SIDES.map(side => {
    const point = (label: keyof typeof earLandmarks) => mesh.getVertexPosition(samples[`ear.${side}.${label}`], new Vector3()).applyMatrix4(toHead).multiplyScalar(1000);
    const helix = point('helix'), bowl = point('concha'), sign = side === 'L' ? 1 : -1;
    return { side, upperRimToLobeMm: point('upperRim').y - point('lobule').y,
      rimToBowlMm: sign * (helix.x - bowl.x), posteriorReturnMm: point('posteriorRoot').z - helix.z,
      tragusToBowlMm: sign * (point('tragus').x - bowl.x) };
  });
}
