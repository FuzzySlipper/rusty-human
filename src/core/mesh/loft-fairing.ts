import type { Vector3 } from 'three';
import type { MeshBuilder } from './geometry';

/** Relax small sampling ridges before computing normals. Each chord is
 * interpolated at its relative edge lengths so that irregular station spacing
 * does not slide a straight feature along the limb. End rims stay in place. */
export function fairMeasuredRings(mesh: MeshBuilder, start: number, rows: number, sides: number, passes: number, relaxEndAngles = false): void {
  const positions = mesh.positions;
  const begin = start * 3, end = begin + rows * sides * 3;
  const length = (src: number[], i: number, j: number) =>
    Math.hypot(src[i] - src[j], src[i + 1] - src[j + 1], src[i + 2] - src[j + 2]);
  for (let pass = 0; pass < passes; pass++) {
    const src = positions.slice(begin, end);
    for (let r = 0; r < rows; r++) {
      const boundary = r === 0 || r === rows - 1;
      if (boundary && !relaxEndAngles) continue;
      for (let i = 0; i < sides; i++) {
        const p = (r * sides + i) * 3;
        const left = (r * sides + (i + sides - 1) % sides) * 3, right = (r * sides + (i + 1) % sides) * 3;
        const down = Math.max(0, p - sides * 3), up = Math.min(src.length - 3, p + sides * 3);
        const a = length(src, left, p), b = length(src, right, p);
        const u = a / (a + b || 1);
        const c = boundary ? 0 : length(src, down, p), d = boundary ? 0 : length(src, up, p);
        const v = c / (c + d || 1);
        for (let k = 0; k < 3; k++) {
          const across = src[left + k] * (1 - u) + src[right + k] * u - src[p + k];
          const along = boundary ? 0 : src[down + k] * (1 - v) + src[up + k] * v - src[p + k];
          positions[begin + p + k] = src[p + k] + 0.32 * (across + along);
        }
      }
    }
  }
}

/** Filter small angular measurement ridges across a band of rings, with the
 * widest kernel against the shared rim. The facial detail above it is intact. */
export function softenRim(mesh: MeshBuilder, start: number, rows: number, sides: number, strength: (r: number) => number) {
  const src = mesh.positions.slice(start * 3, (start + rows * sides) * 3);
  const sigma = sides * 0.024, radius = Math.ceil(2.5 * sigma);
  const kernel = Array.from({ length: 2 * radius + 1 }, (_, i) => Math.exp(-0.5 * ((i - radius) / sigma) ** 2));
  const sum = kernel.reduce((total, k) => total + k);
  for (let r = 0; r < rows; r++) for (let i = 0; i < sides; i++) {
    for (let k = 0; k < 3; k++) {
      const at = (r * sides + i) * 3 + k;
      let total = 0;
      for (let j = -radius; j <= radius; j++) total += kernel[j + radius] * src[(r * sides + (i + j + sides) % sides) * 3 + k];
      mesh.positions[start * 3 + at] += (total / sum - src[at]) * strength(r);
    }
  }
}

/** Fair both sides of the same physical join. Keeping the first limb ring
 * pinned leaves a pointed acromion or a ridge across the upper thigh. Use
 * both triangle fans there and share the fitted ring with the selectable limb. */
export function fairSocket(mesh: MeshBuilder, opening: number[], start: number, edge: number[],
  limb: MeshBuilder, limbIndices: number[], axis: Vector3, buildAmount: number) {
  const sides = edge.length, end = mesh.vertexCount;
  const adjacent = new Map<number, Set<number>>();
  const connect = (a: number, b: number) => {
    let links = adjacent.get(a);
    if (!links) { links = new Set(); adjacent.set(a, links); }
    links.add(b);
  };
  const faces = (indices: number[], limit: number, vertex: (i: number) => number) => {
    for (let i = 0; i < limit; i += 3) {
      const a = vertex(indices[i]), b = vertex(indices[i + 1]), c = vertex(indices[i + 2]);
      connect(a, b); connect(b, a); connect(b, c); connect(c, b); connect(c, a); connect(a, c);
    }
  };
  const seam = new Map(limbIndices.map((i, j) => [i, edge[j]]));
  faces(mesh.indices, mesh.indices.length, i => i);
  faces(limb.indices, sides * 3 * 6, i => seam.get(i) ?? end + i - sides);
  const weights = new Map<number, number>();
  const rows = (end - start) / sides;
  for (let r = 0; r < rows; r++) {
    for (let i = 0; i < sides; i++) weights.set(start + r * sides + i, 0.52);
  }
  for (const i of edge) weights.set(i, 0.65);
  for (let i = 0; i < sides * 2; i++) weights.set(end + i, i < sides ? 0.45 : 0.16);
  let band = opening;
  for (const strength of [0.72, 0.56, 0.36, 0.16, 0.05]) {
    const next = new Set<number>();
    for (const i of band) {
      weights.set(i, strength);
      for (const j of adjacent.get(i)!) if (!weights.has(j)) next.add(j);
    }
    band = [...next].filter(i => !weights.has(i));
  }
  const coordinates = mesh.positions.concat(limb.positions.slice(sides * 3, sides * 4 * 3));
  const original = coordinates.slice(), edgeSet = new Set(edge);
  // Let the socket settle along the arm as the cage changes width. Keep
  // the rim proximal to the first measured cross section between stations.
  // Neutral recipes retain their original axial stations.
  const step = limb.positionAt(sides).sub(limb.positionAt(0)).dot(axis);
  const travel = Math.abs(step) * 0.28 * buildAmount;
  const bottom = Math.min(...opening.map(i => original[i * 3 + 1]));
  const socketHeight = Math.max(...opening.map(i => original[i * 3 + 1])) - bottom;

  for (let pass = 0; pass < 28; pass++) {
    const src = coordinates.slice();
    for (const [i, strength] of weights) {
      const links = adjacent.get(i)!;
      const fraction = i >= start && i < end ? (i - start) / (end - start) : 0;
      // A light pull toward the conceived outer cap keeps its convex volume.
      const nearAxilla = Math.max(0, 1 - Math.max(0, original[i * 3 + 1] - bottom) / (socketHeight * 0.65));
      const cap = i >= start && i < end ? Math.max(0, Math.sign(axis.x) * Math.sin(2 * Math.PI * limbIndices[(i - start) % sides] / sides)) : 0;
      const anchor = i < edge[0] ? 0.055 + 0.33 * nearAxilla : 0.08 * Math.sin(Math.PI * fraction) ** 2 * (1 - buildAmount * (1 - cap));
      for (let k = 0; k < 3; k++) {
        let sum = 0;
        for (const j of links) sum += src[j * 3 + k];
        const at = i * 3 + k;
        coordinates[at] += strength * (sum / links.size - src[at]) + anchor * (original[at] - src[at]);
      }
      if (edgeSet.has(i) || i >= end) {
        const at = i * 3;
        const offset = (coordinates[at] - original[at]) * axis.x + (coordinates[at + 1] - original[at + 1]) * axis.y
          + (coordinates[at + 2] - original[at + 2]) * axis.z;
        const excess = offset - Math.max(-2 * travel, Math.min(travel, offset));
        coordinates[at] -= excess * axis.x; coordinates[at + 1] -= excess * axis.y; coordinates[at + 2] -= excess * axis.z;
      }
    }
  }
  for (const i of weights.keys()) {
    const data = i < end ? mesh.positions : limb.positions, target = i < end ? i : i - end + sides;
    for (let k = 0; k < 3; k++) data[target * 3 + k] = coordinates[i * 3 + k];
  }
  // Diffuse the bone blend over those same neighbors. Retaining the weights
  // of the rectangular cage would crease the rounded skin when the arm lifts.
  const vertex = (i: number): [MeshBuilder, number] => i < end ? [mesh, i] : [limb, i - end + sides];
  const samples = new Set([...weights.keys()].flatMap(i => [i, ...adjacent.get(i)!]));
  const bones = new Set<number>();
  for (const i of samples) {
    const [part, j] = vertex(i);
    for (let k = 0; k < 4; k++) if (part.skinWeights[j * 4 + k]) bones.add(part.skinIndices[j * 4 + k]);
  }
  const channels = [...bones].map(bone => {
    let values = new Float64Array(coordinates.length / 3);
    for (const i of samples) {
      const [part, j] = vertex(i);
      for (let k = 0; k < 4; k++) if (part.skinIndices[j * 4 + k] === bone) values[i] += part.skinWeights[j * 4 + k];
    }
    for (let pass = 0; pass < 36; pass++) {
      const next = values.slice();
      for (const [i, strength] of weights) {
        const links = adjacent.get(i)!;
        let sum = 0;
        for (const j of links) sum += values[j];
        next[i] += strength * (sum / links.size - values[i]);
      }
      values = next;
    }
    return { bone, values };
  });
  for (const i of weights.keys()) {
    const [part, j] = vertex(i);
    const influences = channels.map(({bone, values}) => ({bone, weight: values[i]})).sort((a, b) => b.weight - a.weight).slice(0, 4);
    const total = influences.reduce((sum, item) => sum + item.weight, 0);
    for (let k = 0; k < 4; k++) {
      part.skinIndices[j * 4 + k] = influences[k]?.bone ?? 0;
      part.skinWeights[j * 4 + k] = (influences[k]?.weight ?? 0) / total;
    }
  }
  for (const [i, j] of seam) {
    for (let k = 0; k < 3; k++) limb.positions[i * 3 + k] = mesh.positions[j * 3 + k];
    for (let k = 0; k < 4; k++) {
      limb.skinIndices[i * 4 + k] = mesh.skinIndices[j * 4 + k];
      limb.skinWeights[i * 4 + k] = mesh.skinWeights[j * 4 + k];
    }
  }
}
