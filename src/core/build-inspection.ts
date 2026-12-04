import { Vector3 } from 'three';
import type { HumanModel } from './human';
import { inspectEars } from './ear-inspection';
import { inspectBust } from './bust-inspection';
import { surfaceTurns } from './surface-turns';

/** Physical cross sections of the generated mesh in bind space, plus crease
 * measurements of the actual posed neck and shoulder surfaces. */
export function inspectBodyBuild(human: HumanModel) {
  const { anatomy, meshes } = human, h = anatomy.height;
  const trunk = meshes['body.torso'].geometry, pos = trunk.getAttribute('position'), index = trunk.index!;
  const section = (y: number) => {
    let left = Infinity, right = -Infinity, front = -Infinity, back = Infinity;
    for (let i = 0; i < index.count; i += 3) {
      for (let j = 0; j < 3; j++) {
        const a = index.getX(i + j), b = index.getX(i + (j + 1) % 3);
        const ay = pos.getY(a), by = pos.getY(b);
        if ((ay <= y) === (by <= y)) continue;
        const t = (y - ay) / (by - ay);
        const x = pos.getX(a) + t * (pos.getX(b) - pos.getX(a));
        left = Math.min(left, x); right = Math.max(right, x);
        const z = pos.getZ(a) + t * (pos.getZ(b) - pos.getZ(a));
        front = Math.max(front, z); back = Math.min(back, z);
      }
    }
    return { widthMm: 1000 * (right - left), depthMm: 1000 * (front - back) };
  };
  const arm = anatomy.arms.L, geom = meshes['body.arm.L'].geometry;
  const { sides, rings } = geom.userData.tubeGrid as { sides: number; rings: number };
  const skin = geom.getAttribute('position');
  const target = arm.shoulder.clone().lerp(arm.elbow, 0.52);
  let closest = Infinity, bicepsGirthMm = 0;
  const p = new Vector3(), q = new Vector3();
  for (let r = 0; r < rings; r++) {
    const center = new Vector3();
    let length = 0;
    for (let i = 0; i < sides; i++) {
      p.fromBufferAttribute(skin, r * sides + i);
      q.fromBufferAttribute(skin, r * sides + (i + 1) % sides);
      length += p.distanceTo(q); center.add(p);
    }
    const distance = center.divideScalar(sides).distanceToSquared(target);
    if (distance < closest) { closest = distance; bicepsGirthMm = length * 1000; }
  }
  const jawSeam = human.seams.find(s => s.targetPart === 'body.head')!;
  const jawSides = jawSeam.targetIndices.length, jawRim = new Set(jawSeam.sourceIndices);
  const jawJoin = surfaceTurns(human, ['body.neck', 'body.head'], (_x, _y, _z, part, i) =>
    part === 'body.head' ? i < jawSides : jawRim.has(i));
  const neck = surfaceTurns(human, ['body.torso', 'body.neck', 'body.head'], (_x, y, _z, part, i) =>
    part === 'body.neck' || (part === 'body.head' ? i < 2 * jawSides : y > anatomy.torsoTopY - h * 0.003));
  const shoulders = (['L', 'R'] as const).map(side => {
    const s = side === 'L' ? 1 : -1, pivot = anatomy.arms[side].shoulder;
    return { side, ...surfaceTurns(human, ['body.torso', `body.arm.${side}`], (x, y) =>
      s * (x - pivot.x) > -h * 0.045 && y > pivot.y - h * 0.065 && y < pivot.y + h * 0.05) };
  });
  return { rest: { shoulderJointWidthMm: 1000 * arm.shoulder.distanceTo(anatomy.arms.R.shoulder),
    chest: section(anatomy.chestY), bust: inspectBust(trunk, anatomy), waist: section(anatomy.waistY),
    hips: section(anatomy.hipY), bicepsGirthMm }, neck, jawJoin, shoulders, ears: inspectEars(human) };
}
