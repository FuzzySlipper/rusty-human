import { Box3, BufferGeometry, Float32BufferAttribute, Vector3 } from 'three';

export type Triangle = [number, number, number];

/** Authoring coordinates are millimetres, +Y up, +Z forward. */
export interface SurfaceMesh {
  points: Vector3[];
  faces: Triangle[];
}

export interface ReferenceMesh extends SurfaceMesh {
  markers: Map<string, Vector3>;
  eyes: SurfaceMesh;
  heightMm: number;
}

export function meshGeometry(surface: SurfaceMesh, scale = 0.001): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(surface.points.flatMap(p => p.toArray().map(n => n * scale)), 3));
  g.setIndex(surface.faces.flat());
  g.computeVertexNormals();
  return g;
}

/** hm08 stores the skin, fitting helpers and joint markers in separate OBJ
 * groups. Use the skin alone for stature, so helper geometry cannot change scale. */
export function readReferenceObj(text: string, heightMm = 1750): ReferenceMesh {
  const vertices: Vector3[] = [], skin: Triangle[] = [], eyeballs: Triangle[] = [];
  const markerFaces = new Map<string, Set<number>>();
  let group = '';
  for (const line of text.split(/\r?\n/)) {
    const fields = line.trim().split(/\s+/);
    if (fields[0] === 'v') vertices.push(new Vector3(Number(fields[1]), Number(fields[2]), Number(fields[3])));
    if (fields[0] === 'g') group = fields[1];
    if (fields[0] !== 'f') continue;
    const ids = fields.slice(1).map(field => {
      const n = Number(field.split('/')[0]);
      return n < 0 ? vertices.length + n : n - 1;
    });
    if (group.startsWith('joint-')) {
      const set = markerFaces.get(group) ?? new Set<number>();
      for (const id of ids) set.add(id);
      markerFaces.set(group, set);
    }
    const dest = group === 'body' ? skin : /^helper-[lr]-eye$/.test(group) ? eyeballs : undefined;
    if (dest) for (let i = 1; i + 1 < ids.length; i++) dest.push([ids[0], ids[i], ids[i + 1]]);
  }
  if (!skin.length) throw new Error('No body faces in this OBJ. The hm08 adapter needs the skin group to measure stature.');
  const bounds = new Box3();
  for (const face of skin) for (const i of face) bounds.expandByPoint(vertices[i]);
  const scale = heightMm / (bounds.max.y - bounds.min.y);
  for (const p of vertices) { p.y -= bounds.min.y; p.multiplyScalar(scale); }
  const compact = (faces: Triangle[]): SurfaceMesh => {
    const ids = [...new Set(faces.flat())], remap = new Map(ids.map((id, i) => [id, i]));
    return { points: ids.map(i => vertices[i]), faces: faces.map(f => [remap.get(f[0])!, remap.get(f[1])!, remap.get(f[2])!]) };
  };
  const markers = new Map<string, Vector3>();
  for (const [name, ids] of markerFaces) {
    const sum = new Vector3();
    for (const i of ids) sum.add(vertices[i]);
    markers.set(name, sum.divideScalar(ids.size));
  }
  return { ...compact(skin), eyes: compact(eyeballs), markers, heightMm };
}
