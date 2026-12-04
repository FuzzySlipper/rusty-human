import { AnimationMixer, Color, LoopOnce, Mesh, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { HumanModel } from '../../src/core';
import { image } from './images';
import { raster, snapshot, type Framing } from './surface';

/** Check the portable GLB after a real loader has reconstructed its scene,
 * skin and animation channels. The pictured colours come from that file. */
export async function verifyExport(data: ArrayBuffer, original: HumanModel, framing: Framing) {
  const loaded = await new GLTFLoader().parseAsync(data, '');
  const root = loaded.scene; root.updateMatrixWorld(true);
  const surface = snapshot({ root }), colors = new Float32Array(surface.points.length);
  const tint = new Color(), a = new Vector3(), b = new Vector3();
  let maxError = 0, checked = 0, boneCount = 0;
  const body = new Map<string, SkinnedMesh>();
  for (const { mesh, start, count } of surface.parts) {
    const rgb = mesh.geometry.getAttribute('color');
    for (let i = 0; i < count; i++) {
      tint.fromBufferAttribute(rgb, i).convertLinearToSRGB().multiplyScalar(255).toArray(colors, (start + i) * 3);
    }
    if (!(mesh instanceof SkinnedMesh)) continue;
    boneCount = Math.max(boneCount, mesh.skeleton.bones.length);
    const source = Object.values(original.meshes).find(m => {
      const name = m.name.replaceAll('.', '');
      return name === mesh.name || name === mesh.parent?.name;
    });
    if (!source) continue;
    // GLTFLoader splits a multi-material hand into children of a named group.
    // They share the position accessor. Use the palm primitive for its cuff.
    const prior = body.get(source.name);
    if (!prior || (mesh.geometry.index?.count ?? 0) > (prior.geometry.index?.count ?? 0)) body.set(source.name, mesh);
    for (let i = 0; i < count; i += 7) {
      source.getVertexPosition(i, a).applyMatrix4(source.matrixWorld);
      mesh.getVertexPosition(i, b).applyMatrix4(mesh.matrixWorld);
      maxError = Math.max(maxError, a.distanceTo(b)); checked++;
    }
  }
  const size = 640, r = raster(surface, framing, -32.5, size, true, colors);
  const preview = image(size, size, i => r.mask[i] ? r.rgb!.subarray(i * 3, i * 3 + 3) : [30, 37, 42]);
  const hands = [];
  for (const side of ['L', 'R']) {
    const mesh = body.get('body.hand.' + side), clip = loaded.animations.find(c => c.name === 'hand.close.' + side);
    if (!mesh || !clip) continue;
    const sample = () => Array.from({ length: Math.ceil(mesh.geometry.getAttribute('position').count / 5) },
      (_, i) => mesh.getVertexPosition(i * 5, new Vector3()).applyMatrix4(mesh.matrixWorld));
    const open = sample(), mixer = new AnimationMixer(root), action = mixer.clipAction(clip);
    action.setLoop(LoopOnce, 1); action.clampWhenFinished = true; action.play();
    mixer.update(clip.duration); root.updateMatrixWorld(true);
    let rimGapMm = 0, wristPairs = 0;
    for (const seam of original.seams.filter(s => s.sourcePart === 'body.hand.' + side)) {
      const neighbour = body.get(seam.targetPart);
      if (!neighbour) continue;
      seam.sourceIndices.forEach((id, j) => {
        wristPairs++;
        mesh.getVertexPosition(id, a).applyMatrix4(mesh.matrixWorld);
        neighbour.getVertexPosition(seam.targetIndices[j], b).applyMatrix4(neighbour.matrixWorld);
        rimGapMm = Math.max(rimGapMm, a.distanceTo(b) * 1000);
      });
    }
    hands.push({ side, maxCurlTravelMm: Math.max(...sample().map((p, i) => p.distanceTo(open[i]))) * 1000,
      wristPairs, rimGapMm: wristPairs ? rimGapMm : null });
    mixer.stopAllAction(); mixer.uncacheRoot(root); root.updateMatrixWorld(true);
  }
  root.traverse(o => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose(); for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
  return { preview, report: { vertices: surface.points.length / 3, triangles: surface.faces.length / 3, boneCount,
    checkedPosedVertices: checked, maxReloadErrorMm: 1000 * maxError, clips: loaded.animations.map(c => c.name), hands } };
}
