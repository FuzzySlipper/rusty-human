import { readFileSync } from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import type { RawMesh } from '../../src/core';

/** Read a mesher's output as one triangle soup in its own frame: a binary
 * glTF (.glb) or a Wavefront OBJ. Only positions and triangles are kept;
 * materials, UVs and skins are not needed to measure a hull. */
export function readRawMesh(file: string): RawMesh {
  if (/\.obj$/i.test(file)) return readObj(readFileSync(file, 'utf8'));
  if (/\.glb$/i.test(file)) return readGlb(readFileSync(file));
  throw new Error(`Cannot read ${file}: the capture takes a .glb or .obj mesh.`);
}

export function readObj(text: string): RawMesh {
  const positions: number[] = [], indices: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    const f = line.trim().split(/\s+/);
    if (f[0] === 'v') positions.push(Number(f[1]), Number(f[2]), Number(f[3]));
    if (f[0] !== 'f') continue;
    const count = positions.length / 3;
    const ids = f.slice(1).map(token => { const i = Number(token.split('/')[0]); return i < 0 ? count + i : i - 1; });
    for (let k = 1; k < ids.length - 1; k++) indices.push(ids[0], ids[k], ids[k + 1]);
  }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

interface Accessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; sparse?: unknown }
interface Gltf {
  scene?: number; scenes?: { nodes: number[] }[];
  nodes?: { mesh?: number; children?: number[]; matrix?: number[]; translation?: number[]; rotation?: number[]; scale?: number[] }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; mode?: number }[] }[];
  accessors?: Accessor[]; bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
}

export function readGlb(data: Buffer): RawMesh {
  if (data.readUInt32LE(0) !== 0x46546c67) throw new Error('Not a binary glTF: the file does not start with "glTF".');
  let offset = 12, json: Gltf | undefined, bin: Buffer | undefined;
  while (offset < data.length) {
    const length = data.readUInt32LE(offset), type = data.readUInt32LE(offset + 4);
    const chunk = data.subarray(offset + 8, offset + 8 + length);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8')) as Gltf;
    if (type === 0x004e4942) bin = chunk;
    offset += 8 + length;
  }
  if (!json || !bin) throw new Error('The glTF has no JSON or no binary chunk.');
  const read = (index: number): number[] => {
    const a = json!.accessors![index];
    if (a.sparse || a.bufferView === undefined) throw new Error('Sparse or bufferless accessors are not supported.');
    const view = json!.bufferViews![a.bufferView];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type] ?? 0;
    const size = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[a.componentType] ?? 0;
    if (!width || !size) throw new Error(`Accessor ${index} has an unsupported layout.`);
    const stride = view.byteStride ?? width * size, base = (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const out: number[] = [];
    for (let i = 0; i < a.count; i++) for (let k = 0; k < width; k++) {
      const at = base + i * stride + k * size;
      out.push(a.componentType === 5126 ? bin!.readFloatLE(at) : a.componentType === 5125 ? bin!.readUInt32LE(at)
        : a.componentType === 5123 ? bin!.readUInt16LE(at) : bin!.readUInt8(at));
    }
    return out;
  };
  const positions: number[] = [], indices: number[] = [];
  const visit = (id: number, parent: Matrix4) => {
    const node = json!.nodes![id];
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(node.scale ?? [1, 1, 1])));
    const world = parent.clone().multiply(local);
    for (const primitive of node.mesh === undefined ? [] : json!.meshes![node.mesh].primitives) {
      if ((primitive.mode ?? 4) !== 4) continue;
      const start = positions.length / 3, p = read(primitive.attributes.POSITION), v = new Vector3();
      for (let i = 0; i < p.length; i += 3) positions.push(...v.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(world).toArray());
      const ix = primitive.indices === undefined ? Array.from({ length: p.length / 3 }, (_, i) => i) : read(primitive.indices);
      // A mirroring transform flips the winding; keep the faces outward.
      const flip = world.determinant() < 0;
      for (let i = 0; i < ix.length; i += 3) indices.push(start + ix[i], start + ix[i + (flip ? 2 : 1)], start + ix[i + (flip ? 1 : 2)]);
    }
    for (const child of node.children ?? []) visit(child, world);
  };
  const roots = json.scenes?.[json.scene ?? 0]?.nodes ?? (json.nodes ?? []).map((_, i) => i);
  for (const root of roots) visit(root, new Matrix4());
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}
