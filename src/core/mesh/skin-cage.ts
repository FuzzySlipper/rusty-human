import { Vector3 } from 'three';
import type { BoneId, Side } from '../rig/bones';
import { MeshBuilder, normalizeWeights, type SkinSection, type WeightEntry } from './geometry';

interface SkinVertex {
  p: Vector3;
  fistOffset?: Vector3;
  weights: WeightEntry[];
  uv: [number, number];
  tint: [number, number, number];
}

function average(vertices: SkinVertex[], factors = vertices.map(() => 1 / vertices.length)): SkinVertex {
  const p = new Vector3(), uv: [number, number] = [0, 0], tint: [number, number, number] = [0, 0, 0];
  const influences: WeightEntry[] = [];
  let fistOffset: Vector3 | undefined;
  vertices.forEach((v, i) => {
    const k = factors[i];
    p.addScaledVector(v.p, k);
    if (v.fistOffset) (fistOffset ??= new Vector3()).addScaledVector(v.fistOffset, k);
    uv[0] += v.uv[0] * k; uv[1] += v.uv[1] * k;
    for (let j = 0; j < 3; j++) tint[j] += v.tint[j] * k;
    for (const w of v.weights) influences.push({ bone: w.bone, weight: w.weight * k });
  });
  return { p, fistOffset, uv, tint, weights: normalizeWeights(influences) };
}

/** A connected quad cage. The same Catmull–Clark stencils refine skin
 * weights and geometry. The single open rim is retained for the limb seam. */
export class SkinCage {
  vertices: SkinVertex[] = [];
  faces: number[][] = [];
  private patches: (string | undefined)[] = [];
  private nails: boolean[] = [];
  readonly samples: Record<string, number> = {};
  thumbSections: SkinSection[] = [];
  readonly thumbStrips: number[] = [];

  vertex(p: Vector3, weights: WeightEntry[], u: number, v: number, tint: [number, number, number] = [1, 1, 1]) {
    return this.vertices.push({ p, weights: normalizeWeights(weights), uv: [u, v], tint }) - 1;
  }

  face(ids: number[], patch?: string, nail = false) {
    this.faces.push(ids); this.patches.push(patch); this.nails.push(nail);
  }

  private subdivide(rim: number[], keepTopology: boolean): number[] {
    const points = this.vertices, patches = this.faces;
    const centers = patches.map(face => average(face.map(i => points[i])));
    interface Edge { a: number; b: number; mid: SkinVertex; faces: number[]; index: number }
    const edges = new Map<number, Edge>();
    const key = (a: number, b: number) => Math.min(a, b) * points.length + Math.max(a, b);
    const touching = points.map(() => [] as Edge[]);
    const facesAt = points.map(() => [] as SkinVertex[]);
    const perFace = patches.map((face, f) => face.map((a, j) => {
      const b = face[(j + 1) % face.length], id = key(a, b);
      let edge = edges.get(id);
      if (!edge) {
        edge = { a, b, mid: average([points[a], points[b]]), faces: [], index: -1 };
        edges.set(id, edge); touching[a].push(edge); touching[b].push(edge);
      }
      edge.faces.push(f); facesAt[a].push(centers[f]);
      return edge;
    }));
    const next = points.map((p, i) => {
      const adjacent = touching[i], boundary = adjacent.filter(e => e.faces.length === 1);
      if (boundary.length) {
        const ends = boundary.map(e => points[e.a === i ? e.b : e.a]);
        return average([p, average(ends)], [0.75, 0.25]);
      }
      const n = adjacent.length;
      return average([p, average(facesAt[i]), average(adjacent.map(e => e.mid))], [(n - 3) / n, 1 / n, 2 / n]);
    });
    if (keepTopology) { this.vertices = next; return rim.slice(); }
    for (const e of edges.values()) {
      e.index = next.push(e.faces.length === 1 ? e.mid : average([points[e.a], points[e.b], ...e.faces.map(f => centers[f])])) - 1;
    }
    const refined: number[][] = [];
    const firstCenter = next.length;
    patches.forEach((face, f) => {
      const center = next.push(centers[f]) - 1, around = perFace[f];
      face.forEach((i, j) => refined.push([i, around[j].index, center, around[(j + face.length - 1) % face.length].index]));
    });
    const mid = (a: number, b: number) => edges.get(key(a, b))!.index;
    const refineLoop = (loop: number[]) => loop.flatMap((a, j) => [a, mid(a, loop[(j + 1) % loop.length])]);
    const newRim = refineLoop(rim);
    this.thumbSections = this.thumbSections.flatMap(({ t, ring }, i, sections) => {
      const current = { t, ring: refineLoop(ring) }, following = sections[i + 1];
      if (!following) return [current];
      const between = ring.flatMap((a, j) => [mid(a, following.ring[j]), firstCenter + this.thumbStrips[i] + j]);
      return [current, { t: (t + following.t) / 2, ring: between }];
    });
    this.patches = patches.flatMap((face, i) => face.map(() => this.patches[i]));
    this.nails = patches.flatMap((face, i) => face.map(() => this.nails[i]));
    this.vertices = next; this.faces = refined;
    return newRim;
  }

  finish(index: ReadonlyMap<BoneId, number>, opening: number[], side: Side, refinement: 'none' | 'smooth' | 'subdivide') {
    const rim = refinement === 'none' ? opening.slice() : this.subdivide(opening, refinement === 'smooth');
    const builder = new MeshBuilder(index);
    if (this.thumbSections.length) builder.thumbSections = this.thumbSections;
    for (const v of this.vertices) builder.vertex(v.p.x, v.p.y, v.p.z, ...v.uv, v.tint, v.weights);
    if (this.vertices.some(v => v.fistOffset)) builder.fistOffsets = this.vertices.flatMap(v => v.fistOffset?.toArray() ?? [0, 0, 0]);
    const patches: Record<string, number[]> = {};
    for (const nail of [false, true]) {
      const start = builder.indices.length;
      this.faces.forEach((face, f) => {
        if (this.nails[f] !== nail) return;
        const patch = this.patches[f];
        for (let i = 1; i < face.length - 1; i++) {
          if (patch) (patches[patch] ??= []).push(builder.indices.length / 3);
          if (side === 'R') builder.triangle(face[0], face[i], face[i + 1]);
          else builder.triangle(face[0], face[i + 1], face[i]);
        }
      });
      if (nail && builder.indices.length > start) builder.nailGroup = { start, count: builder.indices.length - start };
    }
    builder.surfaceSamples = this.samples;
    builder.surfacePatches = patches;
    return { builder, rim };
  }
}

export interface SkinRow { dorsal: number[]; pad: number[] }

export function rowLoop(row: SkinRow, lane = 0, count = row.dorsal.length) {
  return [...row.dorsal.slice(lane, lane + count), ...row.pad.slice(lane, lane + count).reverse()];
}

export interface Cuff {
  limb: MeshBuilder;
  ring: number[];
}

/** Register the measured skin to the actual limb rim. At the front of the
 * ankle the surface is already sweeping forward onto the instep, while at
 * the back it is still dropping almost vertically toward the heel. Continue
 * each of those slopes separately on the short bridge between the meshes. */
export function fitCuff(cage: SkinCage, rows: SkinRow[], side: Side, cuff: Cuff, separation: number, end: number) {
  const first = rowLoop(rows[0]);
  const order = side === 'R' ? first.slice().reverse() : first.slice();
  const targets = first.map((_, i) => {
    const u = i / first.length * cuff.ring.length, k = Math.floor(u);
    const a = cuff.ring[k], b = cuff.ring[(k + 1) % cuff.ring.length];
    const sample = (offset: number) => cuff.limb.positionAt(a - offset).lerp(cuff.limb.positionAt(b - offset), u - k);
    const position = sample(0), tangent = position.clone().sub(sample(cuff.ring.length)).normalize();
    return { p: position.addScaledVector(tangent, separation), tangent };
  });
  let start = 0, best = Infinity;
  for (let shift = 0; shift < order.length; shift++) {
    const distance = targets.reduce((sum, target, i) => sum + target.p.distanceToSquared(cage.vertices[order[(i + shift) % order.length]].p), 0);
    if (distance < best) { best = distance; start = shift; }
  }
  const rim = [...order.slice(start), ...order.slice(0, start)];
  const loops = rows.slice(0, end + 2).map(r => rowLoop(r));
  rim.forEach((id, i) => {
    const lane = first.indexOf(id), points = loops.map(loop => cage.vertices[loop[lane]].p);
    const { p: a, tangent } = targets[i], b = points[end];
    // Fit a cubic along each skin column. The underside wraps around the
    // heel much further than the skin over the instep, so parameterise by
    // this column's length rather than spacing every column identically.
    const length = [0];
    for (let r = 1; r <= end; r++) length.push(length[r - 1] + points[r].distanceTo(points[r - 1]));
    const span = a.distanceTo(b) / 3;
    const c1 = a.clone().addScaledVector(tangent, span);
    const c2 = b.clone().addScaledVector(points[end + 1].clone().sub(b).normalize(), -span);
    for (let r = 0; r < end; r++) {
      const t = length[r] / (length[end] || 1), s = 1 - t;
      points[r].copy(a).multiplyScalar(s ** 3).addScaledVector(c1, 3 * s * s * t)
        .addScaledVector(c2, 3 * s * t * t).addScaledVector(b, t ** 3);
    }
  });
  return rim;
}

export function connectSheets(cage: SkinCage, rows: SkinRow[], thumbHole?: [number, number]) {
  const end = rows[0].dorsal.length - 1;
  for (let r = 0; r < rows.length - 1; r++) {
    const a = rows[r], b = rows[r + 1];
    for (let j = 0; j < end; j++) {
      cage.face([a.dorsal[j], a.dorsal[j + 1], b.dorsal[j + 1], b.dorsal[j]]);
      cage.face([a.pad[j + 1], a.pad[j], b.pad[j], b.pad[j + 1]], 'pad');
    }
    if (!thumbHole || r < thumbHole[0] || r >= thumbHole[1]) cage.face([a.dorsal[0], b.dorsal[0], b.pad[0], a.pad[0]]);
    cage.face([a.pad[end], b.pad[end], b.dorsal[end], a.dorsal[end]]);
  }
}
