import { Vector3 } from 'three';
import type { Anatomy, TorsoRing } from '../anatomy';
import type { BoneId } from '../rig/bones';
import { smoothstep, type MeshBuilder } from './geometry';

/** Tile a coarse quad with a fine grid. Where the adjacent quad or socket has
 * a single edge, a fan joins that edge to the first interior line of samples. */
function panelTile(mesh: MeshBuilder, across: number, up: number, vertex: (x: number, y: number) => number,
  border: { left: boolean; right: boolean; bottom: boolean; top: boolean }) {
  const left = border.left ? 1 : 0, right = across - (border.right ? 1 : 0);
  const bottom = border.bottom ? 1 : 0, top = up - (border.top ? 1 : 0);
  for (let y = bottom; y < top; y++) for (let x = left; x < right; x++) {
    mesh.quad(vertex(x, y), vertex(x + 1, y), vertex(x + 1, y + 1), vertex(x, y + 1));
  }
  const fan = (a: number, b: number, count: number, at: (i: number) => number) => {
    const middle = Math.floor(count / 2);
    mesh.triangle(a, b, at(middle));
    for (let i = 0; i < count; i++) mesh.triangle(i < middle ? a : b, at(i + 1), at(i));
  };
  if (border.bottom) fan(vertex(0, 0), vertex(across, 0), right - left, i => vertex(left + i, bottom));
  if (border.right) fan(vertex(across, 0), vertex(across, up), top - bottom, i => vertex(right, bottom + i));
  if (border.top) fan(vertex(across, up), vertex(0, up), right - left, i => vertex(right - i, top));
  if (border.left) fan(vertex(0, up), vertex(0, 0), top - bottom, i => vertex(left, top - i));
}

/** Resample the anterior skin from the anatomical section at each fine row.
 * The original ribs, armhole and collar still supply their fitted vertices. */
export function refineAnteriorTorso(mesh: MeshBuilder, anatomy: Anatomy, sides: number, cageEnd: number,
  boneIndex: ReadonlyMap<BoneId, number>) {
  const { torsoCage, hipY, shoulderY, shoulderOpening } = anatomy;
  const level = (y: number) => (y - hipY) / (shoulderY - hipY);
  const first = torsoCage.findIndex(r => level(r.y) >= 0.245);
  const across = Math.max(6, Math.round(sides / 6));
  const cage = mesh.indices.slice(0, cageEnd), sockets = mesh.indices.slice(cageEnd);
  const cells = new Set<number>();
  for (let offset = 0; offset < cage.length; offset += 6) {
    const id = cage[offset], row = Math.floor(id / sides), col = id % sides;
    if (row >= first && row < shoulderOpening.top && (col < sides / 4 || col >= 3 * sides / 4)) cells.add(id);
  }
  const cache = new Map<number, number>(), sections = new Map<number, TorsoRing>(), residuals = new Map<number, Vector3>();
  const bones: BoneId[] = [];
  for (const [id, i] of boneIndex) bones[i] = id;
  const point = (ring: TorsoRing, col: number) => {
    const p = ring.outline!(col * Math.PI * 2 / sides);
    return new Vector3(p.x, ring.y + (p.y ?? 0), ring.centerZ + p.z);
  };
  const fit = (id: number) => {
    if (!residuals.has(id)) residuals.set(id, mesh.positionAt(id).sub(point(torsoCage[Math.floor(id / sides)], id % sides)));
    return residuals.get(id)!;
  };
  mesh.indices.length = 0;
  for (let offset = 0; offset < cage.length; offset += 6) {
    const a = cage[offset];
    if (!cells.has(a)) {
      mesh.indices.push(...cage.slice(offset, offset + 6));
      continue;
    }
    const b = cage[offset + 1], c = cage[offset + 2], d = cage[offset + 5], corners = [a, b, c, d];
    const row = Math.floor(a / sides), col = a % sides, below = row < shoulderOpening.bottom;
    const chest = level(torsoCage[row].y) >= 0.43;
    const up = chest ? (below && anatomy.measured ? 2 : 4) : 1;
    const border = {
      left: !cells.has(row * sides + (col + sides - 1) % sides), right: !cells.has(row * sides + (col + 1) % sides),
      bottom: !cells.has(a - sides), top: !cells.has(a + sides),
    };
    const vertex = (x: number, y: number) => {
      if ((x === 0 || x === across) && (y === 0 || y === up)) return y === 0 ? (x ? b : a) : (x ? c : d);
      const u = x / across, v = y / up;
      const rowKey = row * 4 + v * 4, columnKey = (col * across + x) % (sides * across);
      const key = rowKey * sides * across + columnKey, existing = cache.get(key);
      if (existing !== undefined) return existing;
      if (!sections.has(rowKey)) sections.set(rowKey, torsoCage[row + v] ?? anatomy.torsoSectionAt(row + v));
      const ring = sections.get(rowKey)!;
      const bilinear = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v];
      const linear = [1 - Math.max(u, v), Math.max(0, u - v), Math.min(u, v), Math.max(0, v - u)];
      const coarse = new Vector3(), fine = point(ring, col + u);
      for (let k = 0; k < 4; k++) {
        coarse.addScaledVector(mesh.positionAt(corners[k]), linear[k]);
        fine.addScaledVector(fit(corners[k]), bilinear[k]);
      }
      const t = level(ring.y);
      // Always follow the anatomical section above the lower ribs. Blending
      // back to the coarse cage left every refined row on a flat facet for
      // ordinary builds, which shaded as horizontal ripples and seams.
      const detail = smoothstep(0.25, 0.37, t);
      // The original straight armhole edge bounds the fan. Ease the first
      // inner samples off its fitted triangle so the curved wall cannot
      // overtake the edge on a broad chest.
      const edgeDistance = Math.min(border.left ? u : 1, border.right ? 1 - u : 1, border.bottom ? v : 1, border.top ? 1 - v : 1);
      const p = coarse.lerp(fine, detail * smoothstep(0.12, 0.82, edgeDistance));
      const color = (n: number) => corners.reduce((sum, id, k) => sum + mesh.colors[id * 3 + n] * bilinear[k], 0);
      const weights = corners.flatMap((id, k) => [0, 1, 2, 3].map(j => ({
        bone: bones[mesh.skinIndices[id * 4 + j]], weight: mesh.skinWeights[id * 4 + j] * bilinear[k],
      })));
      const texV = mesh.uvs[a * 2 + 1] * (1 - v) + mesh.uvs[d * 2 + 1] * v;
      const id = mesh.vertex(p.x, p.y, p.z, (col + u) / sides, texV, [color(0), color(1), color(2)], weights);
      cache.set(key, id);
      return id;
    };
    panelTile(mesh, across, up, vertex, border);
  }
  const end = mesh.indices.length;
  for (const i of sockets) mesh.indices.push(i);
  return end;
}
