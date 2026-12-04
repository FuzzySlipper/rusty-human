import { Vector3 } from 'three';
import type { Anatomy } from '../anatomy';
import type { BoneId } from '../rig/bones';
import type { MeshBuilder } from './geometry';
import { smoothstep } from './geometry';

/** Spread the mandibular angle over a band of skin on both sides of the
 * selectable rim. Sample in metres along each meridian: skull rows are much
 * closer together than neck rows. Symmetric samples preserve straight lines. */
export function roundJaw(anatomy: Anatomy, neck: MeshBuilder, skull: MeshBuilder, sides: number,
  boneIndex: ReadonlyMap<BoneId, number>) {
  const neckRows = neck.vertexCount / sides, headRows = Math.floor(skull.vertexCount / sides);
  const bones = [boneIndex.get('chest')!, boneIndex.get('neck')!, boneIndex.get('head')!];
  for (let i = 0; i < sides; i++) {
    const angle = 2 * Math.PI * i / sides, anterior = Math.max(0, Math.cos(angle));
    const width = anatomy.head.height * (0.145 - 0.055 * anterior ** 2);
    const rows: { mesh: MeshBuilder; index: number; p: Vector3; skin: number[]; arc: number }[] = [];
    const add = (mesh: MeshBuilder, index: number) => {
      const p = mesh.positionAt(index), last = rows.at(-1);
      const skin = bones.map(bone => {
        let w = 0;
        for (let k = 0; k < 4; k++) if (mesh.skinIndices[index * 4 + k] === bone) w += mesh.skinWeights[index * 4 + k];
        return w;
      });
      rows.push({ mesh, index, p, skin, arc: last ? last.arc + p.distanceTo(last.p) : 0 });
    };
    for (let r = 0; r < neckRows; r++) add(neck, r * sides + i);
    add(skull, i);
    const join = rows[neckRows].arc;
    for (let r = 1; r < headRows && rows.at(-1)!.arc < join + 2.5 * width; r++) add(skull, r * sides + i);
    const end = rows.at(-1)!.arc;
    for (const row of rows) {
      const spread = Math.min(row.arc, end - row.arc, width * (1 - smoothstep(width * 0.55, width * 1.6, Math.abs(row.arc - join))));
      if (spread < 1e-7) continue;
      const p = new Vector3(), skin = [0, 0, 0];
      let total = 0, j = 1;
      for (let k = -8; k <= 8; k++) {
        const at = row.arc + spread * k / 8, w = 1 - (k / 9) ** 2;
        while (j < rows.length - 1 && rows[j].arc < at) j++;
        const a = rows[j - 1], b = rows[j], t = (at - a.arc) / (b.arc - a.arc);
        p.addScaledVector(a.p, w * (1 - t)).addScaledVector(b.p, w * t);
        for (let n = 0; n < 3; n++) skin[n] += w * (a.skin[n] * (1 - t) + b.skin[n] * t);
        total += w;
      }
      p.divideScalar(total).toArray(row.mesh.positions, row.index * 3);
      for (let n = 0; n < 4; n++) {
        row.mesh.skinIndices[row.index * 4 + n] = bones[n] ?? 0;
        row.mesh.skinWeights[row.index * 4 + n] = (skin[n] ?? 0) / total;
      }
    }
  }
}
