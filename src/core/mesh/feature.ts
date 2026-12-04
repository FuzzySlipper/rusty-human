import {
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  TubeGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { superellipse, type VerticalRing } from './geometry';

const TAU = Math.PI * 2;

/** Add a flat multiplicative tint so feature geometry works with vertexColors materials. */
export function withVertexColor(
  geometry: BufferGeometry,
  color: [number, number, number] | Color = [1, 1, 1],
): BufferGeometry {
  const existing = geometry.getAttribute('color');
  if (existing) return geometry;
  const count = geometry.getAttribute('position').count;
  const values = new Float32Array(count * 3);
  const c = color instanceof Color ? [color.r, color.g, color.b] : color;
  for (let i = 0; i < count; i += 1) {
    values[i * 3] = c[0];
    values[i * 3 + 1] = c[1];
    values[i * 3 + 2] = c[2];
  }
  geometry.setAttribute('color', new Float32BufferAttribute(values, 3));
  return geometry;
}

export interface StaticLoftOptions {
  sides: number;
  capTop?: boolean;
  capBottom?: boolean;
  colorAt?: (angle: number, ring: VerticalRing, ringIndex: number) => [number, number, number];
}

/** Unskinned horizontal-ring loft for facial features such as the nose. */
export function staticLoft(rings: VerticalRing[], options: StaticLoftOptions): BufferGeometry {
  const sides = options.sides;
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  const grid: number[][] = [];

  for (let r = 0; r < rings.length; r += 1) {
    const ring = rings[r];
    const row: number[] = [];
    for (let i = 0; i < sides; i += 1) {
      const angle = (i / sides) * TAU;
      const base = superellipse(angle, ring.halfWidth, ring.frontDepth, ring.backDepth, ring.exponent);
      const disp = ring.displace?.(angle, ring, r) ?? { x: 0, z: 0 };
      const x = base.x + disp.x;
      const z = ring.centerZ + base.z + disp.z;
      const index = positions.length / 3;
      positions.push(x, ring.y, z);
      uvs.push(i / sides, r / (rings.length - 1));
      const color = options.colorAt?.(angle, ring, r) ?? [1, 1, 1];
      colors.push(color[0], color[1], color[2]);
      row.push(index);
    }
    grid.push(row);
  }

  for (let r = 0; r < rings.length - 1; r += 1) {
    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      indices.push(grid[r][i], grid[r][next], grid[r + 1][next]);
      indices.push(grid[r][i], grid[r + 1][next], grid[r + 1][i]);
    }
  }

  const cap = (ringIndex: number, top: boolean): void => {
    const ring = rings[ringIndex];
    const center = positions.length / 3;
    positions.push(0, ring.y, ring.centerZ);
    uvs.push(0.5, top ? 1 : 0);
    colors.push(0.96, 0.96, 0.96);
    for (let i = 0; i < sides; i += 1) {
      const next = (i + 1) % sides;
      if (top) indices.push(center, grid[ringIndex][i], grid[ringIndex][next]);
      else indices.push(center, grid[ringIndex][next], grid[ringIndex][i]);
    }
  };
  if (options.capBottom) cap(0, false);
  if (options.capTop) cap(rings.length - 1, true);

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Rounded tapered tube along a curve, used for brows, eyelids and moustaches. */
export function curvedTube(
  points: Vector3[],
  radius: number,
  tubularSegments = 20,
  radialSegments = 5,
  radiusEndScale = 1,
): BufferGeometry {
  const curve = new CatmullRomCurve3(points, false, 'catmullrom', 0.4);
  const geometry = new TubeGeometry(curve, tubularSegments, radius, radialSegments, false);
  if (radiusEndScale !== 1) {
    const position = geometry.getAttribute('position');
    const curveLength = curve.getLength();
    const frames = geometry.attributes;
    void frames;
    // TubeGeometry has no per-segment radius; tapering is handled by scaling
    // vertices toward the curve near the ends.
    const segments = tubularSegments + 1;
    const radial = radialSegments + 1;
    for (let i = 0; i < segments; i += 1) {
      const t = i / (segments - 1);
      const scale = 1 + (radiusEndScale - 1) * (t * t);
      const center = curve.getPointAt(t);
      for (let j = 0; j < radial; j += 1) {
        const index = i * radial + j;
        const px = position.getX(index);
        const py = position.getY(index);
        const pz = position.getZ(index);
        position.setXYZ(
          index,
          center.x + (px - center.x) * scale,
          center.y + (py - center.y) * scale,
          center.z + (pz - center.z) * scale,
        );
      }
    }
    position.needsUpdate = true;
    void curveLength;
  }
  geometry.computeVertexNormals();
  return withVertexColor(geometry);
}

export function ellipsoidGeometry(
  radiusX: number,
  radiusY: number,
  radiusZ: number,
  widthSegments = 16,
  heightSegments = 12,
): BufferGeometry {
  const geometry = new SphereGeometry(1, widthSegments, heightSegments);
  geometry.scale(radiusX, radiusY, radiusZ);
  return withVertexColor(geometry);
}
