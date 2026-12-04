import { readFile } from 'node:fs/promises';
import { Mesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { surfaceFromMeshes } from './reference-mesh';

/** A geometry-only GLB read. Three resolves the scene and bind pose. The
 * texture images have no bearing on a section and need no browser decoder. */
export async function readBodyReference(file: string) {
  const bytes = await readFile(file);
  const loader = new GLTFLoader().register(parser => ({
    name: 'BodyReferenceGeometry',
    beforeRoot() { parser.json.materials = (parser.json.materials ?? []).map(() => ({})); return null; },
  }));
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  scene.updateMatrixWorld(true);
  const bones = new Map<string, Vector3>(), meshes: Mesh[] = [];
  scene.traverseVisible(object => {
    if (object.type === 'Bone') bones.set(object.name, object.getWorldPosition(new Vector3()).multiplyScalar(1000));
    if (object instanceof Mesh) meshes.push(object);
  });
  const surface = surfaceFromMeshes(meshes);
  for (const mesh of meshes) {
    mesh.geometry.dispose();
    for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) material.dispose();
  }
  return { surface, bones };
}
