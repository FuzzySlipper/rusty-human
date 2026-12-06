import {
  BufferGeometry,
  CatmullRomCurve3,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  TorusGeometry,
  Vector3,
} from 'three';
import type { Anatomy } from '../anatomy';
import type { HumanMaterials } from '../palette';
import { sampleHeadSurface } from './head';
import { curvedTube, ellipsoidGeometry, withVertexColor } from './feature';

const TAU = Math.PI * 2;

function localize(anatomy: Anatomy, point: Vector3): Vector3 {
  return new Vector3(point.x, point.y - anatomy.headBoneY, point.z);
}

interface HairlineConfig {
  front: number;
  side: number;
  back: number;
  nape: number;
}

function hairlineFor(style: string): HairlineConfig {
  switch (style) {
    case 'buzz': return { front: 0.29, side: 0.4, back: 0.48, nape: 0.58 };
    case 'crop': return { front: 0.255, side: 0.36, back: 0.47, nape: 0.58 };
    case 'bob': return { front: 0.275, side: 0.42, back: 0.51, nape: 0.7 };
    case 'long': return { front: 0.265, side: 0.43, back: 0.53, nape: 0.76 };
    case 'ponytail': return { front: 0.275, side: 0.39, back: 0.49, nape: 0.62 };
    case 'bun': return { front: 0.285, side: 0.405, back: 0.51, nape: 0.62 };
    case 'curly': return { front: 0.25, side: 0.36, back: 0.47, nape: 0.6 };
    case 'mohawk': return { front: 0.27, side: 0.55, back: 0.61, nape: 0.69 };
    default: return { front: 0.34, side: 0.44, back: 0.52, nape: 0.6 };
  }
}

function hairlineAt(angle: number, line: HairlineConfig): number {
  const frontness = Math.max(0, Math.cos(angle));
  const sideness = Math.abs(Math.sin(angle));
  // Blend front -> side -> back -> nape smoothly by angle quadrant.
  if (Math.cos(angle) >= 0) {
    return line.front + (line.side - line.front) * Math.pow(sideness, 1.35) * (1 - frontness * 0.2);
  }
  const base = line.side + (line.back - line.side) * Math.pow(sideness, 0.8);
  const nape = Math.max(0, -Math.cos(angle));
  return base + (line.nape - line.back) * Math.pow(nape, 1.5);
}

function hairTint(
  hairHexTint: [number, number, number],
  t: number,
  angle: number,
  n: number,
): [number, number, number] {
  const highlight = 0.96 + Math.sin(angle * 7 + t * 13) * 0.025 + n * 0.04;
  const root = 0.82 + Math.min(1, t * 3.2) * 0.18;
  const base = hairHexTint;
  return [
    Math.min(1.35, base[0] * highlight * root),
    Math.min(1.35, base[1] * highlight * root),
    Math.min(1.35, base[2] * highlight * root),
  ];
}

function makeCap(
  anatomy: Anatomy,
  materials: HumanMaterials,
  volume: number,
): Group {
  const group = new Group();
  group.name = 'hair-cap';
  const head = anatomy.head;
  const style = anatomy.params['style.hairStyle'];
  if (style === 'bald') return group;
  const line = hairlineFor(style);
  const cols = 52;
  const rows = 16;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const baseOffset = 0.0022 + volume * 0.0036;
  const colorBase: [number, number, number] = [1, 1, 1];

  const grid: number[][] = [];
  for (let r = 0; r < rows; r += 1) {
    const row: number[] = [];
    for (let c = 0; c <= cols; c += 1) {
      const angle = (c / cols) * TAU;
      const wobble = style === 'buzz' ? 0 : (Math.sin(angle * 13 + 0.7) + Math.sin(angle * 27)) * 0.0045;
      const end = Math.min(0.88, hairlineAt(angle, line) + wobble);
      const t = 0.008 + (end - 0.008) * (r / (rows - 1));
      // Thicker at the crown, tighter at the hairline; a little bulge at the back.
      const crownLift = Math.sin(Math.min(1, t / end) * Math.PI) * (0.004 + volume * 0.012);
      const backLift = Math.max(0, -Math.cos(angle)) * volume * 0.006 * Math.min(1, t / 0.5);
      const clump = (Math.sin(angle * 6.5 + 1.1) * Math.sin(t * 11.0 + 0.4)) * 0.0022 * (0.4 + volume);
      const point = sampleHeadSurface(head, t, angle, baseOffset + crownLift + backLift + clump);
      const local = localize(anatomy, point);
      positions.push(local.x, local.y, local.z);
      uvs.push(c / cols, r / (rows - 1));
      const tint = hairTint(colorBase, t, angle, (Math.sin(c * 1.7 + r) * 0.5 + 0.5) * 0.5);
      colors.push(tint[0], tint[1], tint[2]);
      row.push(positions.length / 3 - 1);
    }
    grid.push(row);
  }
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const a = grid[r][c];
      const b = grid[r][c + 1];
      const d = grid[r + 1][c + 1];
      const e = grid[r + 1][c];
      indices.push(a, b, d, a, d, e);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, materials.hair);
  mesh.name = 'hair-cap';
  group.add(mesh);
  return group;
}

function addLock(
  group: Group,
  materials: HumanMaterials,
  points: Vector3[],
  radius: number,
  flatten = 1,
  taper = 0.4,
): Mesh {
  const mesh = new Mesh(curvedTube(points, radius * (0.72 + flatten * 0.28), 24, 6, taper), materials.hair);
  mesh.name = 'hair-lock';
  group.add(mesh);
  return mesh;
}

function addSideCurtains(
  anatomy: Anatomy,
  materials: HumanMaterials,
  length: 'jaw' | 'shoulder',
): Group {
  const group = new Group();
  group.name = 'hair-curtains';
  const head = anatomy.head;
  const volume = anatomy.params['style.hairVolume'];
  const endY = length === 'jaw' ? anatomy.chinY + head.height * 0.04 : anatomy.shoulderY - anatomy.height * 0.06;
  for (const s of [-1, 1]) {
    for (let i = 0; i < 4; i += 1) {
      const spread = (i - 1.5) * head.halfWidth * 0.22;
      const x = s * (head.halfWidth * 0.92 + spread * 0.5);
      const z = -head.halfDepth * 0.18 + spread * 0.35;
      const points = [
        localize(anatomy, new Vector3(x * 0.88, head.eyeY + head.height * 0.16, z + head.halfDepth * 0.1)),
        localize(anatomy, new Vector3(x * 1.06, head.eyeY - head.height * 0.16, z + head.halfDepth * 0.05)),
        localize(anatomy, new Vector3(x * 1.02, endY + head.height * 0.05, z + head.halfDepth * 0.02)),
        localize(anatomy, new Vector3(x * 0.9, endY, z - head.halfDepth * 0.02)),
      ];
      addLock(group, materials, points, head.height * (0.022 + volume * 0.012), 0.75, 0.35);
    }
  }
  // A back panel closes the silhouette between the two curtains.
  const backZ = -head.halfDepth * 0.86;
  const rows = 7;
  const cols = 10;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const grid: number[][] = [];
  for (let r = 0; r < rows; r += 1) {
    const t = r / (rows - 1);
    const y = head.eyeY - head.height * 0.05 - t * (head.eyeY - endY + head.height * 0.05);
    const width = head.halfWidth * (0.72 + t * 0.22);
    const zAt = backZ - t * head.height * 0.08;
    const row: number[] = [];
    for (let c = 0; c <= cols; c += 1) {
      const x = (-1 + (2 * c) / cols) * width;
      const curve = Math.cos((2 * c) / cols * Math.PI) * 0.012;
      const point = localize(anatomy, new Vector3(x, y, zAt - curve));
      positions.push(point.x, point.y, point.z);
      uvs.push(c / cols, t);
      const tint = hairTint([1, 1, 1], 0.3 + t * 0.5, Math.PI + x * 4, 0.4);
      colors.push(tint[0], tint[1], tint[2]);
      row.push(positions.length / 3 - 1);
    }
    grid.push(row);
  }
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      indices.push(grid[r][c], grid[r][c + 1], grid[r + 1][c + 1]);
      indices.push(grid[r][c], grid[r + 1][c + 1], grid[r + 1][c]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const panel = new Mesh(geometry, materials.hair);
  panel.material.side = DoubleSide;
  panel.name = 'hair-back';
  group.add(panel);
  return group;
}

function addLongBack(anatomy: Anatomy, materials: HumanMaterials): Group {
  const group = new Group();
  group.name = 'hair-long';
  const head = anatomy.head;
  const volume = anatomy.params['style.hairVolume'];
  const topY = head.eyeY + head.height * 0.2;
  const endY = anatomy.shoulderY - anatomy.height * 0.12;
  const rows = 12;
  const cols = 14;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const grid: number[][] = [];
  for (let r = 0; r < rows; r += 1) {
    const t = r / (rows - 1);
    const y = topY + (endY - topY) * t;
    const width = head.halfWidth * (1.02 + t * 0.34);
    const z = -head.halfDepth * (0.9 + t * 0.18) - t * anatomy.height * 0.03;
    const row: number[] = [];
    for (let c = 0; c <= cols; c += 1) {
      const x = (-1 + (2 * c) / cols) * width;
      const arc = Math.cos((2 * c) / cols * Math.PI) * (0.02 + volume * 0.02);
      const point = localize(anatomy, new Vector3(x, y, z - arc + Math.sin(t * 18 + c) * 0.003));
      positions.push(point.x, point.y, point.z);
      uvs.push(c / cols, t);
      const tint = hairTint([1, 1, 1], 0.2 + t * 0.8, Math.PI + x * 3, 0.3);
      colors.push(tint[0], tint[1], tint[2]);
      row.push(positions.length / 3 - 1);
    }
    grid.push(row);
  }
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      indices.push(grid[r][c], grid[r][c + 1], grid[r + 1][c + 1]);
      indices.push(grid[r][c], grid[r + 1][c + 1], grid[r + 1][c]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, materials.hair);
  mesh.material.side = DoubleSide;
  mesh.name = 'hair-back-panel';
  group.add(mesh);
  return group;
}

function addPonytail(anatomy: Anatomy, materials: HumanMaterials): Group {
  const group = new Group();
  group.name = 'hair-ponytail';
  const head = anatomy.head;
  const volume = anatomy.params['style.hairVolume'];
  const gather = localize(anatomy, new Vector3(0, head.eyeY + head.height * 0.12, -head.halfDepth * 0.92));
  const mid = localize(anatomy, new Vector3(0, head.eyeY - head.height * 0.18, -head.halfDepth * 1.05));
  const low = localize(anatomy, new Vector3(0, anatomy.shoulderY - anatomy.height * 0.015, -head.halfDepth * 0.72));
  for (let i = 0; i < 5; i += 1) {
    const spread = (i - 2) * head.halfWidth * 0.13;
    const points = [
      gather.clone().add(new Vector3(spread * 0.4, 0, 0)),
      mid.clone().add(new Vector3(spread, 0, -0.01)),
      low.clone().add(new Vector3(spread * 0.6, 0, 0.02)),
    ];
    addLock(group, materials, points, head.height * (0.022 + volume * 0.012), 0.8, 0.3);
  }
  const tie = new Mesh(new TorusGeometry(head.height * 0.032, head.height * 0.008, 6, 16), materials.brow);
  tie.position.copy(gather);
  tie.rotation.x = Math.PI / 2;
  tie.name = 'hair-tie';
  group.add(tie);
  return group;
}

function addBun(anatomy: Anatomy, materials: HumanMaterials): Group {
  const group = new Group();
  group.name = 'hair-bun';
  const head = anatomy.head;
  const volume = anatomy.params['style.hairVolume'];
  const center = localize(anatomy, new Vector3(0, head.eyeY + head.height * 0.24, -head.halfDepth * 0.95));
  const bun = new Mesh(
    ellipsoidGeometry(head.halfWidth * (0.42 + volume * 0.12), head.height * 0.2, head.halfDepth * 0.32, 16, 12),
    materials.hair,
  );
  bun.position.copy(center);
  bun.name = 'hair-bun';
  group.add(bun);
  const tie = new Mesh(new TorusGeometry(head.height * 0.05, head.height * 0.009, 6, 16), materials.brow);
  tie.position.copy(center).add(new Vector3(0, 0, head.halfDepth * 0.06));
  tie.rotation.x = Math.PI / 2;
  group.add(tie);
  return group;
}

function addCurly(anatomy: Anatomy, materials: HumanMaterials): Group {
  const group = new Group();
  group.name = 'hair-curls';
  const head = anatomy.head;
  const volume = anatomy.params['style.hairVolume'];
  let seed = 1234;
  const rand = (): number => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 34; i += 1) {
    const angle = rand() * TAU;
    const t = 0.1 + rand() * 0.35;
    const offset = 0.018 + volume * 0.025 + rand() * 0.015;
    const point = sampleHeadSurface(head, t, angle, offset);
    const radius = (0.018 + volume * 0.014) * head.halfWidth * (0.65 + rand() * 0.55);
    const blob = new Mesh(ellipsoidGeometry(radius, radius * 0.85, radius, 8, 6), materials.hair);
    blob.position.copy(localize(anatomy, point));
    blob.rotation.set(rand() * 2, rand() * 6, rand() * 2);
    blob.name = 'hair-curl';
    withVertexColor(blob.geometry);
    group.add(blob);
  }
  return group;
}

function addMohawk(anatomy: Anatomy, materials: HumanMaterials): Group {
  const group = new Group();
  group.name = 'hair-mohawk';
  const head = anatomy.head;
  const volume = anatomy.params['style.hairVolume'];
  const rows = 14;
  const cols = 7;
  const positions: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const grid: number[][] = [];
  for (let r = 0; r < rows; r += 1) {
    const t = 0.12 + (0.86 - 0.12) * (r / (rows - 1));
    const ring = head.rings[Math.min(head.rings.length - 1, Math.round(t * (head.rings.length - 1)))];
    const row: number[] = [];
    const height = (0.02 + volume * 0.045) * Math.sin((t - 0.1) / 0.76 * Math.PI);
    for (let c = 0; c < cols; c += 1) {
      const across = (c / (cols - 1) - 0.5) * 2;
      const x = across * head.halfWidth * 0.2;
      const crest = Math.cos(across * Math.PI * 0.5) * height;
      const y = ring.y - anatomy.headBoneY + crest;
      const z = across === 0 ? ring.frontDepth * 0.4 : 0;
      // The crest runs over the crown from forehead to nape.
      const sagittal = Math.cos((t - 0.2) / 0.7 * Math.PI);
      const point = localize(anatomy, new Vector3(x, y, sagittal * head.halfDepth * 0.55 + z * 0.1));
      positions.push(point.x, point.y, point.z);
      uvs.push(c / (cols - 1), t);
      const tint = hairTint([1, 1, 1], t, Math.PI, c / (cols - 1));
      colors.push(tint[0], tint[1], tint[2]);
      row.push(positions.length / 3 - 1);
    }
    grid.push(row);
  }
  for (let r = 0; r < rows - 1; r += 1) {
    for (let c = 0; c < cols - 1; c += 1) {
      indices.push(grid[r][c], grid[r][c + 1], grid[r + 1][c + 1]);
      indices.push(grid[r][c], grid[r + 1][c + 1], grid[r + 1][c]);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new Mesh(geometry, materials.hair);
  mesh.material.side = DoubleSide;
  mesh.name = 'hair-mohawk';
  group.add(mesh);
  return group;
}

export function buildHair(anatomy: Anatomy, materials: HumanMaterials): Group {
  const style = anatomy.params['style.hairStyle'];
  const volume = anatomy.params['style.hairVolume'];
  const group = new Group();
  group.name = 'hair';
  if (style === 'bald') return group;
  if (style === 'mohawk') {
    group.add(addMohawk(anatomy, materials));
    return group;
  }
  group.add(makeCap(anatomy, materials, volume));

  if (style === 'bob') {
    group.add(addSideCurtains(anatomy, materials, 'jaw'));
  } else if (style === 'long' || style === 'half-up') {
    group.add(addLongBack(anatomy, materials));
    group.add(addSideCurtains(anatomy, materials, 'shoulder'));
  } else if (style === 'ponytail' || style === 'braid' || style === 'twin-braids') {
    group.add(addPonytail(anatomy, materials));
  } else if (style === 'bun' || style === 'topknot') {
    group.add(addBun(anatomy, materials));
  } else if (style === 'curly') {
    group.add(addCurly(anatomy, materials));
  } else if (style === 'crop') {
    // A swept short fringe. Several overlapping flattened locks make one
    // readable mass instead of a row of identical strands.
    const head = anatomy.head;
    const part = -0.08;
    for (let i = -3; i <= 3; i += 1) {
      const angle = part + i * 0.145;
      const sweep = i * 0.03;
      const length = 0.4 + (1 - Math.abs(i + 1) / 4) * 0.06 + (i > 0 ? 0.015 : 0);
      const start = localize(anatomy, sampleHeadSurface(head, 0.115 + Math.abs(i) * 0.003, angle, 0.012));
      const mid = localize(anatomy, sampleHeadSurface(head, 0.215, angle + sweep * 0.5, 0.034));
      const end = localize(anatomy, sampleHeadSurface(head, length, angle + sweep, 0.032));
      addLock(group, materials, [
        start,
        mid,
        end,
      ], head.height * (0.02 + (3 - Math.abs(i)) * 0.0015), 0.48, 0.35);
    }
    // Short sideburns in front of the ears.
    for (const side of [-1, 1]) {
      const start = localize(anatomy, sampleHeadSurface(head, 0.34, side * 1.42, 0.016));
      const end = localize(anatomy, sampleHeadSurface(head, 0.47, side * 1.38, 0.012));
      addLock(group, materials, [start, end], head.height * 0.009, 0.5, 0.25);
    }
  }
  void CatmullRomCurve3;
  return group;
}
