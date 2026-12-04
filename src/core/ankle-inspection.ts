import type { HumanModel } from './human';
import type { Side } from './rig/bones';
import { surfaceTurns } from './surface-turns';

/** The malleolus and instep follow the ankle through a pose. */
export function inspectAnkle(human: HumanModel, side: Side) {
  const foot = human.anatomy.feet[side], ankle = foot.ankle, length = foot.toeTip.z - foot.heel.z;
  return { side, ...surfaceTurns(human, [`body.leg.${side}`, `body.foot.${side}`], (_x, y, z) =>
    y >= ankle.y * 0.67 && y <= ankle.y * 1.63 && z - ankle.z >= -length * 0.32 && z - ankle.z <= length * 0.48) };
}
