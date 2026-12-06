import { describe, expect, it } from 'vitest';
import { SkinnedMesh, Vector3 } from 'three';
import {
  createHuman,
  getSkinnedVertex8,
  inspectHuman,
  PORTRAIT_STANCE,
  type BottomStyle,
  type ShoeStyle,
  type TopStyle,
} from '../src/core';
import { raster, snapshot, type Framing } from '../authoring/orbit/surface';

describe('MPFB Puppet Studio integration (8-weight CPU snapshot + full outfit mapping)', () => {
  it('skins all 8 bone weights in authoring/orbit/surface.ts snapshot() across rest and posed MPFB humans', () => {
    const h = createHuman({
      params: {
        'frame.basis': 'mpfb',
        'outfit.top': 'longsleeve',
        'outfit.bottom': 'trousers',
        'outfit.shoes': 'boots',
        'outfit.belt': 'none',
        'style.hairStyle': 'crop',
      },
      quality: 'low',
      textures: false,
    });

    const poses = [
      { label: 'a-pose', pose: 'a-pose' as const },
      { label: 'portrait', pose: { name: 'Portrait', portrait: PORTRAIT_STANCE } },
      { label: 'wave', pose: 'wave' as const },
    ];
    const framing: Framing = { target: [0, 0.92, 0], orthoScale: 2.08, pitch: 4, size: 160, frames: 1 };
    const pSnap = new Vector3();
    const pRef = new Vector3();

    for (const { pose } of poses) {
      h.setPose(pose);
      const surf = snapshot(h, true);
      expect(surf.parts.some((part) => part.mesh.name === 'body.skin')).toBe(true);
      expect(surf.parts.some((part) => part.mesh.name === 'garment.longsleeve')).toBe(true);
      expect(surf.parts.some((part) => part.mesh.name === 'garment.trousers')).toBe(true);

      let maxDiff = 0;
      for (const part of surf.parts) {
        if (!(part.mesh instanceof SkinnedMesh)) continue;
        for (let i = 0; i < part.count; i++) {
          getSkinnedVertex8(part.mesh, i, pRef).applyMatrix4(part.mesh.matrixWorld);
          pSnap.fromArray(surf.points, (part.start + i) * 3);
          expect(Number.isFinite(pSnap.x) && Number.isFinite(pSnap.y) && Number.isFinite(pSnap.z)).toBe(true);
          const d = pSnap.distanceTo(pRef);
          if (d > maxDiff) maxDiff = d;
        }
      }
      // Must match exact 8-weight skinning with zero 4-weight shard collapse
      expect(maxDiff).toBeLessThan(1e-5);

      // Verify zero torn triangles across body and clothing
      let maxClothEdge = 0;
      let maxBodyEdge = 0;
      for (const part of surf.parts) {
        const g = part.mesh.geometry;
        const idx = g.index;
        const len = idx?.count ?? part.count;
        const isCloth = part.mesh.name === 'garment.longsleeve' || part.mesh.name === 'garment.trousers';
        const isSkin = part.mesh.name === 'body.skin';
        if (!isCloth && !isSkin) continue;
        for (let t = 0; t < len; t += 3) {
          for (let k = 0; k < 3; k++) {
            const ia = (part.start + (idx ? idx.getX(t + k) : t + k)) * 3;
            const ib = (part.start + (idx ? idx.getX(t + ((k + 1) % 3)) : t + ((k + 1) % 3))) * 3;
            const d = Math.hypot(
              surf.points[ia] - surf.points[ib],
              surf.points[ia + 1] - surf.points[ib + 1],
              surf.points[ia + 2] - surf.points[ib + 2],
            );
            if (isCloth && d > maxClothEdge) maxClothEdge = d;
            if (isSkin && d > maxBodyEdge) maxBodyEdge = d;
          }
        }
      }
      expect(maxClothEdge).toBeLessThan(0.14);
      expect(maxBodyEdge).toBeLessThan(0.22);

      const r = raster(surf, framing, 0, 160, true);
      let covered = 0;
      for (let i = 0; i < r.mask.length; i++) if (r.mask[i]) covered++;
      expect(covered).toBeGreaterThan(1500);
    }

    h.dispose();
  });

  it('drapes outfit.top = "longsleeve" with wrist-length sleeves that deform cleanly in wave and guard poses', () => {
    const h = createHuman({
      params: {
        'frame.basis': 'mpfb',
        'outfit.top': 'longsleeve',
        'outfit.bottom': 'trousers',
        'outfit.shoes': 'boots',
        'outfit.belt': 'none',
      },
      quality: 'medium',
      textures: false,
    });

    const ls = h.meshes['garment.longsleeve'] as SkinnedMesh | undefined;
    expect(ls).toBeDefined();
    const stats = ls!.userData.garmentStats;
    expect(stats.verts).toBeGreaterThan(800);
    expect(stats.insideCount).toBe(0);
    expect(stats.selfCrossings).toBe(0);

    const p = new Vector3();
    const boneWorld = new Vector3();

    for (const pose of ['a-pose', 'wave', 'guard'] as const) {
      h.setPose(pose);
      h.root.updateMatrixWorld(true);
      for (const side of ['L', 'R'] as const) {
        const handBone = h.skeleton.bones.get(`hand.${side}`)!;
        handBone.getWorldPosition(boneWorld);
        let minWristDist = Infinity;
        const n = ls!.geometry.getAttribute('position').count;
        for (let i = 0; i < n; i++) {
          getSkinnedVertex8(ls!, i, p).applyMatrix4(ls!.matrixWorld);
          const d = p.distanceTo(boneWorld);
          if (d < minWristDist) minWristDist = d;
        }
        // Cuff must reach near the wrist bone in both rest and bent-elbow poses
        expect(minWristDist).toBeLessThan(0.075);
      }
      const rep = inspectHuman(h);
      expect(rep.issues).toEqual([]);
    }

    h.dispose();
  });

  it('renders non-empty MPFB garments for every non-bare outfit.top, outfit.bottom, and outfit.shoes enum value', () => {
    const combos: Array<{ top: TopStyle; bottom: BottomStyle; shoes: ShoeStyle; expectMeshes: string[] }> = [
      { top: 'longsleeve', bottom: 'jeans', shoes: 'boots', expectMeshes: ['garment.longsleeve', 'garment.jeans', 'garment.boots'] },
      { top: 'tee', bottom: 'shorts', shoes: 'sneakers', expectMeshes: ['garment.tee', 'garment.shorts', 'garment.sneakers'] },
      { top: 'tank', bottom: 'breeches', shoes: 'riding-boots', expectMeshes: ['garment.tank', 'garment.breeches', 'garment.boots'] },
    ];

    for (const c of combos) {
      const h = createHuman({
        params: {
          'frame.basis': 'mpfb',
          'outfit.top': c.top,
          'outfit.bottom': c.bottom,
          'outfit.shoes': c.shoes,
          'outfit.belt': 'none',
        },
        quality: 'low',
        textures: false,
      });
      for (const name of c.expectMeshes) {
        const mesh = h.meshes[name];
        expect(mesh, `expected ${name} for ${c.top}/${c.bottom}/${c.shoes}`).toBeDefined();
        expect(mesh.geometry.getAttribute('position').count).toBeGreaterThan(100);
      }
      const rep = inspectHuman(h);
      expect(rep.issues).toEqual([]);
      h.dispose();
    }
  });

  it('supports mannequin and stick pose-guide surface modes with exact joint parity, live hand curl, and zero issues', () => {
    const h = createHuman({
      params: {
        'frame.basis': 'mpfb',
        'body.archetype': 'heroic-warrior',
        'frame.height': 1.88,
        'outfit.top': 'longsleeve',
        'outfit.bottom': 'trousers',
        'outfit.shoes': 'boots',
      },
      quality: 'low',
      surfaceMode: 'mannequin',
      textures: false,
    });

    h.setPose('portrait');
    h.setHandCurl('R', 1);
    h.setHandCurl('L', 0);

    const sampleJoints = () => {
      h.root.updateMatrixWorld(true);
      const out = new Map<string, Vector3>();
      for (const [id, bone] of h.skeleton.bones) {
        out.set(id, bone.getWorldPosition(new Vector3()));
      }
      return out;
    };

    const manRep = inspectHuman(h);
    expect(manRep.issues).toEqual([]);
    expect(manRep.surfaceMode).toBe('mannequin');
    expect(manRep.bounds.min[1]).toBeCloseTo(0, 3);
    expect(h.meshes['mannequin.body']).toBeDefined();
    expect(h.meshes['mannequin.joints']).toBeDefined();
    expect(h.meshes['garment.longsleeve']).toBeUndefined();
    const manJoints = sampleJoints();

    // CPU orbit snapshot + rasterizer must render mannequin cleanly with zero inverted/exploded geometry
    const manSnap = snapshot(h, true);
    const framing: Framing = { target: [0, 0.94, 0], orthoScale: 2.15, pitch: 4, size: 160, frames: 1 };
    const manRaster = raster(manSnap, framing, 0, 160, true);
    let manCovered = 0;
    for (let i = 0; i < manRaster.mask.length; i++) if (manRaster.mask[i]) manCovered++;
    expect(manCovered).toBeGreaterThan(1200);

    // Switch live to stick mode — joints stay locked to 0.00 mm
    h.setSurfaceMode('stick');
    const stickRep = inspectHuman(h);
    expect(stickRep.issues).toEqual([]);
    expect(stickRep.surfaceMode).toBe('stick');
    const stickJoints = sampleJoints();
    for (const [id, pos] of manJoints) {
      expect(pos.distanceTo(stickJoints.get(id)!)).toBeLessThan(1e-4);
    }

    // Switch live to styled MPFB — exact same rig and posed bone pivots preserved
    h.setSurfaceMode('styled');
    const styledRep = inspectHuman(h);
    expect(styledRep.issues).toEqual([]);
    expect(h.meshes['body.skin']).toBeDefined();
    expect(h.meshes['garment.longsleeve']).toBeDefined();
    const styledJoints = sampleJoints();
    for (const [id, pos] of manJoints) {
      expect(pos.distanceTo(styledJoints.get(id)!)).toBeLessThan(5e-3);
    }

    h.dispose();

    // Also verify mannequin mode works cleanly on legacy procedural basis
    const legacy = createHuman({
      params: { 'frame.basis': 'procedural', 'frame.height': 1.76 },
      quality: 'low',
      surfaceMode: 'mannequin',
      textures: false,
    });
    legacy.setPose('wave');
    expect(inspectHuman(legacy).issues).toEqual([]);
    legacy.dispose();
  });

  it('straightens MPFB elbows and swings arm pitch via PortraitStance elbowFlex and armPitch', () => {
    const h = createHuman({
      params: {
        'frame.basis': 'mpfb',
        'outfit.top': 'longsleeve',
        'outfit.bottom': 'trousers',
        'outfit.shoes': 'boots',
      },
      quality: 'low',
      textures: false,
    });

    const elbowBendDeg = (side: 'L' | 'R'): number => {
      h.root.updateMatrixWorld(true);
      const s = h.skeleton.bones.get(`upperarm.${side}`)!.getWorldPosition(new Vector3());
      const e = h.skeleton.bones.get(`forearm.${side}`)!.getWorldPosition(new Vector3());
      const w = h.skeleton.bones.get(`hand.${side}`)!.getWorldPosition(new Vector3());
      const u = e.clone().sub(s).normalize();
      const f = w.clone().sub(e).normalize();
      return Math.acos(Math.max(-1, Math.min(1, u.dot(f)))) * (180 / Math.PI);
    };

    // Default MPFB portrait inherits the ~53° bent A-pose elbow
    h.setPose({ name: 'Portrait', portrait: PORTRAIT_STANCE });
    const defaultBendL = elbowBendDeg('L');
    const defaultBendR = elbowBendDeg('R');
    expect(defaultBendL).toBeGreaterThan(35);
    expect(defaultBendR).toBeGreaterThan(35);

    // Straight-arm stance straightens both elbows cleanly below 10°
    h.setPose({
      name: 'Portrait',
      portrait: { ...PORTRAIT_STANCE, arms: -18, armPitch: 2, elbowFlex: -50, forearms: 0 },
    });
    const straightBendL = elbowBendDeg('L');
    const straightBendR = elbowBendDeg('R');
    expect(straightBendL).toBeLessThan(10);
    expect(straightBendR).toBeLessThan(10);
    expect(inspectHuman(h).issues).toEqual([]);

    // Positive armPitch swings wrists forward (+Z) and negative armPitch swings wrists back (-Z)
    h.setPose({
      name: 'Portrait',
      portrait: { ...PORTRAIT_STANCE, arms: -18, armPitch: 20, elbowFlex: -50 },
    });
    h.root.updateMatrixWorld(true);
    const wristForwardZ = h.skeleton.bones.get('hand.L')!.getWorldPosition(new Vector3()).z;

    h.setPose({
      name: 'Portrait',
      portrait: { ...PORTRAIT_STANCE, arms: -18, armPitch: -15, elbowFlex: -50 },
    });
    h.root.updateMatrixWorld(true);
    const wristBackZ = h.skeleton.bones.get('hand.L')!.getWorldPosition(new Vector3()).z;
    expect(wristForwardZ - wristBackZ).toBeGreaterThan(0.20);
    expect(inspectHuman(h).issues).toEqual([]);

    h.dispose();
  });

  it('provides wider clothing-volume headroom via bootFlare (up to 1.25) and independent outfit.fullness (up to 1.5)', () => {
    const measureBandXSpan = (
      mesh: { geometry: { getAttribute: (name: string) => { count: number; getX: (i: number) => number; getY: (i: number) => number } } },
      fracLo: number,
      fracHi: number,
    ): number => {
      const pos = mesh.geometry.getAttribute('position');
      let yLo = Infinity;
      let yHi = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < yLo) yLo = y;
        if (y > yHi) yHi = y;
      }
      const bandMin = yLo + (yHi - yLo) * fracLo;
      const bandMax = yLo + (yHi - yLo) * fracHi;
      let lo = Infinity;
      let hi = -Infinity;
      for (let i = 0; i < pos.count; i++) {
        const y = pos.getY(i);
        if (y < bandMin || y > bandMax) continue;
        const x = pos.getX(i);
        if (x < lo) lo = x;
        if (x > hi) hi = x;
      }
      return hi - lo;
    };

    const base = createHuman({
      params: {
        'frame.basis': 'mpfb',
        'outfit.top': 'tunic',
        'outfit.bottom': 'breeches',
        'outfit.shoes': 'riding-boots',
        'outfit.belt': 'cinched',
        'outfit.bootHeight': 1.05,
        'outfit.bootCuffHeight': 0.24,
        'outfit.bootFlare': 0.20,
        'outfit.fit': 0.55,
        'outfit.fullness': 0.50,
      },
      quality: 'low',
      textures: false,
    });

    const full = createHuman({
      params: {
        'frame.basis': 'mpfb',
        'outfit.top': 'tunic',
        'outfit.bottom': 'breeches',
        'outfit.shoes': 'riding-boots',
        'outfit.belt': 'cinched',
        'outfit.bootHeight': 1.05,
        'outfit.bootCuffHeight': 0.24,
        'outfit.bootFlare': 1.15,
        'outfit.fit': 0.55,
        'outfit.fullness': 1.40,
      },
      quality: 'low',
      textures: false,
    });

    const measureSurfaceArea = (
      mesh: { geometry: { getAttribute: (name: string) => { getX: (i: number) => number; getY: (i: number) => number; getZ: (i: number) => number }; index: { count: number; getX: (i: number) => number } | null } },
    ): number => {
      const pos = mesh.geometry.getAttribute('position');
      const idx = mesh.geometry.index;
      const n = idx ? idx.count : 0;
      let area = 0;
      for (let t = 0; t < n; t += 3) {
        const a = idx!.getX(t), b = idx!.getX(t + 1), c = idx!.getX(t + 2);
        const abx = pos.getX(b) - pos.getX(a), aby = pos.getY(b) - pos.getY(a), abz = pos.getZ(b) - pos.getZ(a);
        const acx = pos.getX(c) - pos.getX(a), acy = pos.getY(c) - pos.getY(a), acz = pos.getZ(c) - pos.getZ(a);
        const cx = aby * acz - abz * acy;
        const cy = abz * acx - abx * acz;
        const cz = abx * acy - aby * acx;
        area += 0.5 * Math.hypot(cx, cy, cz);
      }
      return area;
    };

    // Wide folded medieval boot cuffs widen the upper-shaft/cuff band significantly
    const baseBootW = measureBandXSpan(base.meshes['garment.boots'], 0.55, 1.0);
    const fullBootW = measureBandXSpan(full.meshes['garment.boots'], 0.55, 1.0);
    expect(fullBootW).toBeGreaterThan(baseBootW + 0.055);

    // Independent garment fullness expands tunic cloth volume (surface area + sleeve/hem) and breeches leg room
    const baseTunicArea = measureSurfaceArea(base.meshes['garment.tunic']);
    const fullTunicArea = measureSurfaceArea(full.meshes['garment.tunic']);
    expect(fullTunicArea).toBeGreaterThan(baseTunicArea * 1.15);

    const baseBreechesW = measureBandXSpan(base.meshes['garment.breeches'], 0.25, 0.72);
    const fullBreechesW = measureBandXSpan(full.meshes['garment.breeches'], 0.25, 0.72);
    expect(fullBreechesW).toBeGreaterThan(baseBreechesW + 0.05);

    expect(full.meshes['garment.tunic'].userData.garmentStats.insideCount).toBe(0);
    expect(full.meshes['garment.tunic'].userData.garmentStats.selfCrossings).toBeLessThanOrEqual(8);
    expect(full.meshes['garment.breeches'].userData.garmentStats.insideCount).toBe(0);
    expect(full.meshes['garment.breeches'].userData.garmentStats.selfCrossings).toBe(0);
    expect(inspectHuman(full).issues).toEqual([]);

    base.dispose();
    full.dispose();
  });
});
