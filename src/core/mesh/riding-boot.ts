import type { Mesh } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId, Side } from '../rig/bones';
import { footWeights } from '../rig/weights';
import { foldedBootShaft } from './boot-shaft';
import type { GarmentPart } from './clothes';
import { MeshBuilder, mix, smoothstep } from './geometry';

/** Sample the foot's actual transverse sections. The vamp and outsole share
 * their welt, including its toe spring, weights, shape and orientation. */
export function ridingBoot(
  anatomy: Anatomy,
  side: Side,
  bones: ReadonlyMap<BoneId, number>,
  sides: number,
  footSkin: Mesh,
): GarmentPart[] {
  const h = anatomy.height,
    foot = anatomy.feet[side];
  const pos = footSkin.geometry.getAttribute('position'),
    idx = footSkin.geometry.index!;
  const { min, max } = footSkin.geometry.boundingBox!;
  const margin = h * 0.0042,
    heel = min.z,
    toe = max.z,
    length = toe - heel;
  const upper = new MeshBuilder(bones),
    sole = new MeshBuilder(bones);
  const arcs: number[][] = [],
    rims: number[][] = [];
  const angles = Math.max(10, Math.round(sides / 2));
  for (const t of [-0.025, 0.012, 0.055, 0.12, 0.2, 0.31, 0.44, 0.56, 0.67, 0.78, 0.87, 0.94, 0.985, 1.032]) {
    const z = heel + t * length,
      cut = heel + Math.max(0.015, Math.min(0.982, t)) * length;
    let lo = Infinity,
      hi = -Infinity,
      dorsal = -Infinity;
    for (let k = 0; k < idx.count; k += 3)
      for (let j = 0; j < 3; j++) {
        const a = idx.getX(k + j),
          b = idx.getX(k + ((j + 1) % 3));
        const az = pos.getZ(a),
          bz = pos.getZ(b);
        if (az <= cut === bz <= cut) continue;
        const u = (cut - az) / (bz - az),
          x = mix(pos.getX(a), pos.getX(b), u);
        lo = Math.min(lo, x);
        hi = Math.max(hi, x);
        dorsal = Math.max(dorsal, mix(pos.getY(a), pos.getY(b), u));
      }
    const found = Number.isFinite(lo),
      cx = found ? (lo + hi) / 2 : foot.ankle.x;
    const end = t < 0 || t > 1;
    const width = ((found ? (hi - lo) / 2 : foot.width * 0.32) + margin) * (end ? 0.62 : 1);
    const bottom = foot.soleY + h * 0.002 * smoothstep(0.78, 1, t);
    const welt = bottom + h * (0.0085 + 0.002 * (1 - Math.min(1, Math.max(0, t))));
    const cap = Math.max(welt + h * 0.012, (found ? dorsal : foot.footHeight) + margin);
    const top = end ? mix(welt, cap, 0.62) : cap;
    const arc: number[] = [];
    for (let j = 0; j <= angles; j++) {
      const theta = (Math.PI * j) / angles,
        cos = Math.cos(theta);
      const x = cx + width * Math.sign(cos) * Math.abs(cos) ** 0.82;
      const y = mix(welt, top, Math.max(0, Math.sin(theta)) ** 0.56);
      arc.push(upper.vertex(x, y, z, t, j / angles, [1, 1, 1], footWeights(z, y, anatomy, side)));
    }
    arcs.push(arc);
    rims.push(
      [
        [width, welt],
        [-width, welt],
        [-width * 0.98, bottom],
        [width * 0.98, bottom],
      ].map(([x, y], i) => sole.vertex(cx + x, y, z, t, i / 4, [1, 1, 1], footWeights(z, y, anatomy, side))),
    );
  }
  for (let r = 1; r < arcs.length; r++) {
    const a = arcs[r - 1],
      b = arcs[r];
    for (let i = 0; i < angles; i++) upper.quad(a[i], a[i + 1], b[i + 1], b[i]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      sole.quad(rims[r - 1][i], rims[r - 1][j], rims[r][j], rims[r][i]);
    }
  }
  for (const r of [0, arcs.length - 1]) {
    const a = r ? arcs[r] : arcs[r].slice().reverse();
    for (let j = 1; j < angles; j++) upper.triangle(a[0], a[j], a[j + 1]);
    const rim = r ? rims[r] : rims[r].slice().reverse();
    sole.quad(rim[0], rim[1], rim[2], rim[3]);
  }
  const shaft = foldedBootShaft(anatomy, side, bones, sides),
    start = upper.vertexCount;
  upper.addGeometry(shaft);
  upper.surfaceSamples = {
    shaftBase: start,
    shaftTop: start + shaft.vertexCount - sides,
    cuffEdge: start + Math.max(0, shaft.vertexCount - (anatomy.params['outfit.bootCuffHeight'] > 0 ? 5 : 1) * sides),
  };
  sole.surfaceSamples = {
    heelOuter: rims[0][0],
    heelInner: rims[0][1],
    toeOuter: rims.at(-1)![0],
    toeInner: rims.at(-1)![1],
  };
  return [
    { name: 'outfit.shoe.' + side, part: 'shoe.' + side, material: 'shoe', builder: upper },
    { name: 'outfit.sole.' + side, part: 'sole.' + side, material: 'sole', builder: sole },
  ];
}
