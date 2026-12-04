import type { Anatomy } from '../anatomy';
import type { BoneId, Side } from '../rig/bones';
import { buildVerticalLoftWithBones, mix, smoothstep, type VerticalRing } from './geometry';

/** A close ankle, calf-following shaft and a short turned-down cuff.
 * Its lower free edge stands farther off the calf than its upper fold. */
export function foldedBootShaft(anatomy: Anatomy, side: Side, boneIndex: ReadonlyMap<BoneId, number>, sides: number) {
  const { height: h, params } = anatomy,
    leg = anatomy.legs[side],
    { ankle, knee } = leg;
  const bottom = ankle.y - h * 0.032;
  const top = Math.min(knee.y - h * 0.016, ankle.y + h * 0.17 * params['outfit.bootHeight']);
  const fold = params['outfit.bootCuffHeight'],
    flare = params['outfit.bootFlare'];
  const hem = 1 - fold,
    rings: VerticalRing[] = [];
  const add = (t: number, expansion = 0) => {
    const y = mix(bottom, top, t);
    const calf = Math.max(0, Math.min(1, (y - ankle.y) / (knee.y - ankle.y)));
    const base = Math.max(h * 0.025, leg.radiusAt(2 - calf) + h * 0.006);
    const width = base * (1 + expansion);
    rings.push({
      y,
      centerX: mix(ankle.x, knee.x, calf),
      centerZ: mix(ankle.z, knee.z, calf),
      halfWidth: width,
      frontDepth: width * 1.04 + h * 0.012 * (1 - smoothstep(0, 0.3, t)),
      backDepth: width * 1.06,
      exponent: 2.16,
    });
  };
  for (const t of [0, 0.09, 0.22, 0.38, 0.55, 0.7, 0.84]) if (t < hem) add(t);
  if (fold > 0) {
    // An outward and downward return exposes the underside of the folded lip.
    add(hem + fold * 0.07);
    add(hem, flare + 0.04);
    add(hem + fold * 0.12, flare + 0.05);
    add(hem + fold * 0.6, flare * 0.66 + 0.04);
    add(1, flare * 0.4 + 0.035);
    add(1.006, 0.016);
  } else add(1, flare);
  return buildVerticalLoftWithBones(
    rings,
    {
      sides,
      capTop: false,
      capBottom: false,
      weightAt: (_x, y) => {
        const shin = smoothstep(bottom, ankle.y + h * 0.06, y);
        return [
          { bone: `shin.${side}`, weight: shin },
          { bone: `foot.${side}`, weight: 1 - shin },
        ];
      },
      colorAt: (_angle, _r, i) => {
        const edge = fold > 0 && i === rings.length - 5,
          tone = edge ? 0.85 : 0.99;
        return [tone, tone, tone];
      },
    },
    boneIndex,
  );
}
