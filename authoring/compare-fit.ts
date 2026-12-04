import { Vector3, type Mesh } from 'three';
import { createHuman, type HumanModel } from '../src/core/human';
import { limbAxis, type MeasuredRecipe } from '../src/core/recipes/measured';
import { centralContour, depthAtX, radiusAlong, sliceMesh } from './cross-sections';
import type { ReferenceMesh, SurfaceMesh, Triangle } from './reference-mesh';
import { extremityErrors } from './compare-extremities';

function builtSkin(meshes: Mesh[]): SurfaceMesh {
  const points: Vector3[] = [], faces: Triangle[] = [];
  for (const mesh of meshes) {
    const offset = points.length, geo = mesh.geometry, pos = geo.getAttribute('position');
    for (let i = 0; i < pos.count; i++) points.push(mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld).multiplyScalar(1000));
    const index = geo.index!;
    for (let i = 0; i < index.count; i += 3) faces.push([index.getX(i) + offset, index.getX(i + 1) + offset, index.getX(i + 2) + offset]);
  }
  return { points, faces };
}

class Errors {
  private values: (number | null)[] = [];
  alignmentZMm = 0;
  add(candidate: number | undefined, target: number) {
    this.values.push(candidate === undefined || !Number.isFinite(candidate) ? null : Math.abs(candidate - target));
  }
  result(other: Errors) {
    const samples = this.values.filter((v, i): v is number => v !== null && other.values[i] !== null).sort((a, b) => a - b);
    const misses = this.values.filter(v => v === null).length;
    const round = (n: number) => Math.round(n * 100) / 100;
    return { probes: this.values.length, misses, commonHits: samples.length, alignmentZMm: round(this.alignmentZMm),
      meanMm: samples.length ? round(samples.reduce((sum, n) => sum + n, 0) / samples.length) : null,
      p90Mm: samples.length ? round(samples[Math.ceil(0.9 * samples.length) - 1]) : null };
  }
}

function modelErrors(source: ReferenceMesh, recipe: MeasuredRecipe, human: HumanModel) {
  human.root.updateMatrixWorld(true);
  const shape = builtSkin(Object.entries(human.meshes).filter(([id]) => id.startsWith('body.')).map(([, mesh]) => mesh));
  const regions = { head: new Errors(), trunk: new Errors(), arm: new Errors(), leg: new Errors(), hand: new Errors(), foot: new Errors() };
  for (const region of ['head', 'trunk'] as const) {
    const rows = recipe[region], errors = regions[region];
    const alignY = region === 'head' ? recipe.heightMm - (recipe.heightMm - recipe.landmarksMm.chin[1]) * 0.24
      : (recipe.landmarksMm.hip[1] + recipe.landmarksMm.shoulder[1]) / 2;
    const middleDepth = (mesh: SurfaceMesh) => {
      const d = depthAtX(centralContour(sliceMesh(mesh, new Vector3(0, alignY, 0))), 0)!;
      return (d[0] + d[1]) / 2;
    };
    // Remove the change in forward posture from the shape comparison.
    errors.alignmentZMm = middleDepth(source) - middleDepth(shape);
    for (let i = 1; i < rows.length; i++) {
      const y = (rows[i - 1].y + rows[i].y) / 2;
      if (region === 'head' && y <= recipe.landmarksMm.chin[1] + 2) continue;
      const plane = new Vector3(0, y, 0);
      const reference = centralContour(sliceMesh(source, plane)), candidate = centralContour(sliceMesh(shape, plane));
      if (!reference.length) continue;
      const rw = Math.max(...reference.flat().map(p => p.x));
      const cw = candidate.length ? Math.max(...candidate.flat().map(p => p.x)) : undefined;
      const upperTrunk = region === 'trunk' && y > recipe.landmarksMm.shoulder[1] - 90;
      if (!upperTrunk) errors.add(cw, rw);
      // Sample between training levels and spokes, on both silhouettes.
      // In the shared shoulder contour only compare the central chest wall.
      const width = upperTrunk ? Math.min(rw, recipe.landmarksMm.shoulder[0] * 0.78) : rw;
      const count = region === 'head' ? 28 : recipe.trunk[i].front.length - 1;
      for (let j = 0; j < count; j++) {
        const x = width * Math.sin(Math.PI / 2 * (j + 0.5) / count);
        const target = depthAtX(reference, x);
        if (!target) continue;
        const actual = depthAtX(candidate, x);
        errors.add(actual && actual[0] + errors.alignmentZMm, target[0]);
        errors.add(actual && actual[1] + errors.alignmentZMm, target[1]);
      }
    }
  }
  for (const region of ['arm', 'leg'] as const) {
    const isArm = region === 'arm', rows = recipe[region], errors = regions[region];
    const reference = (isArm ? ['shoulder','elbow','wrist'] as const : ['hip','knee','ankle'] as const)
      .map(key => new Vector3(...recipe.landmarksMm[key]));
    const { arms: { L: arm }, legs: { L: leg } } = human.anatomy;
    const generated = (isArm ? [arm.shoulder,arm.elbow,arm.wrist] : [leg.hip,leg.knee,leg.ankle]).map(p => p.clone().multiplyScalar(1000));
    const surface = builtSkin(isArm ? [human.meshes['body.arm.L']] : [human.meshes['body.leg.L'], human.meshes['body.foot.L']]);
    for (let i = 1; i < rows.length; i++) {
      const t = (rows[i].t + rows[i - 1].t) / 2;
      const cut = (mesh: SurfaceMesh, markers: Vector3[]) => {
        const axis = limbAxis(markers[0], markers[1], markers[2], t);
        return sliceMesh(mesh, axis.origin, axis.tangent, axis.u, axis.v);
      };
      const a = cut(source, reference), b = cut(surface, generated);
      for (let j = 0; j < 16; j++) {
        const angle = (j + 0.5) * Math.PI / 8, target = radiusAlong(a, angle);
        if (target !== undefined) errors.add(radiusAlong(b, angle), target);
      }
    }
  }
  for (const region of ['hand', 'foot'] as const) {
    const surface = builtSkin([human.meshes[`body.${region}.L`]]);
    for (const distance of extremityErrors(source, region, human, surface)) regions[region].add(distance, 0);
  }
  return regions;
}

export function compareFit(source: ReferenceMesh, recipe: MeasuredRecipe) {
  const options = { params: { 'frame.height': recipe.heightMm / 1000 }, surfaceMode: 'blockout' as const };
  const original = createHuman(options), measured = createHuman({ ...options, recipe });
  try {
    const a = modelErrors(source, recipe, original), b = modelErrors(source, recipe, measured);
    const shared = (x: typeof a, other: typeof a) => ({
      head: x.head.result(other.head), trunk: x.trunk.result(other.trunk), arm: x.arm.result(other.arm), leg: x.leg.result(other.leg),
      hand: x.hand.result(other.hand), foot: x.foot.result(other.foot),
    });
    return { units: 'mm', reference: recipe.source, heightMm: recipe.heightMm,
      original: shared(a, b), measured: shared(b, a) };
  } finally { original.dispose(); measured.dispose(); }
}
export type FitReport = ReturnType<typeof compareFit>;
