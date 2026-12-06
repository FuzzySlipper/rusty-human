import { AnimationMixer, Color, LoopOnce, Mesh, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getSkinnedVertex8, type HumanModel } from '../../src/core';
import { image } from './images';
import { raster, snapshot, type Framing } from './surface';

function meshVertexWorld(mesh: Mesh, index: number, target: Vector3): Vector3 {
  if (mesh instanceof SkinnedMesh && mesh.geometry.getAttribute('JOINTS_1') && mesh.geometry.getAttribute('WEIGHTS_1')) {
    return getSkinnedVertex8(mesh, index, target).applyMatrix4(mesh.matrixWorld);
  }
  return mesh.getVertexPosition(index, target).applyMatrix4(mesh.matrixWorld);
}

/** Check the portable GLB after a real loader has reconstructed its scene,
 * skin and animation channels. The pictured colours come from that file. */
export async function verifyExport(data: ArrayBuffer, original: HumanModel, framing: Framing, accessory?: ArrayBuffer) {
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
      meshVertexWorld(source, i, a);
      meshVertexWorld(mesh, i, b);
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
  let wigMount;
  const wig = root.getObjectByName('wig'),
    head = [...body.values()][0]?.skeleton.getBoneByName('head');
  if (wig instanceof Mesh && head) {
    const initial = head.quaternion.clone(),
      positions = wig.geometry.getAttribute('position'),
      samples = [];
    for (let i = 0; i < positions.count; i += Math.max(1, Math.floor(positions.count / 256))) {
      const p = new Vector3().fromBufferAttribute(positions, i),
        world = wig.localToWorld(p.clone());
      samples.push({ p, world, local: head.worldToLocal(world.clone()) });
    }
    head.rotateY(Math.PI / 6);
    root.updateMatrixWorld(true);
    let travelMm = 0,
      headLocalDriftMm = 0;
    for (const { p, world, local } of samples) {
      const moved = wig.localToWorld(p.clone());
      travelMm = Math.max(travelMm, 1000 * moved.distanceTo(world));
      headLocalDriftMm = Math.max(headLocalDriftMm, 1000 * head.worldToLocal(moved).distanceTo(local));
    }
    head.quaternion.copy(initial);
    root.updateMatrixWorld(true);
    let accessoryErrorMm: number | null = null;
    if (accessory) {
      const copy = (await new GLTFLoader().parseAsync(accessory, '')).scene;
      copy.updateMatrixWorld(true);
      const mounted = copy.getObjectByName('wig');
      if (mounted instanceof Mesh && mounted.geometry.getAttribute('position').count === positions.count) {
        accessoryErrorMm = 0;
        for (let i = 0; i < positions.count; i++) {
          wig.getVertexPosition(i, a).applyMatrix4(wig.matrixWorld);
          head.worldToLocal(a);
          mounted.getVertexPosition(i, b).applyMatrix4(mounted.matrixWorld);
          accessoryErrorMm = Math.max(accessoryErrorMm, a.distanceTo(b) * 1000);
        }
      }
      copy.traverse((o) => {
        if (o instanceof Mesh) {
          o.geometry.dispose();
          for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
        }
      });
    }
    wigMount = {
      bone: head.name,
      turnDegrees: 30,
      checkedVertices: samples.length,
      travelMm,
      headLocalDriftMm,
      accessoryErrorMm,
    };
  }
  root.traverse(o => {
    if (!(o instanceof Mesh)) return;
    o.geometry.dispose(); for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
  });
  return { preview, report: { vertices: surface.points.length / 3, triangles: surface.faces.length / 3, boneCount,
    checkedPosedVertices: checked, maxReloadErrorMm: 1000 * maxError, clips: loaded.animations.map(c => c.name), hands,
    ...(wigMount ? {wigMount} : {}) } };
}
