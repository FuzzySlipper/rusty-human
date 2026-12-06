import { describe, expect, test, vi } from 'vitest';
import {
  exportVdtmProfile,
  inspectHuman,
  presetParams,
  readCapturedOutfit,
  readWigSurface,
  type HumanModel,
} from '../src/core';
import { buildSubject, raster, snapshot, type BodyRecipe, type Framing } from '../authoring/orbit/surface';
import { image, type Pixels } from '../authoring/orbit/images';
import { matchHairStyle } from '../authoring/orbit/hair-match';
import { carveClothResidual, suggestHangingRecipe } from '../authoring/orbit/cloth-carve';
import type { InputView } from '../authoring/orbit/fit';

function buildVertexRgb(s: ReturnType<typeof snapshot>): Float32Array {
  const rgb = new Float32Array(s.points.length);
  for (const part of s.parts) {
    const mat = part.mesh.material as { color?: { r: number; g: number; b: number } } | undefined;
    const c = mat?.color;
    const r = c ? Math.pow(Math.max(0, c.r), 1 / 2.2) * 255 : 190;
    const g = c ? Math.pow(Math.max(0, c.g), 1 / 2.2) * 255 : 185;
    const b = c ? Math.pow(Math.max(0, c.b), 1 / 2.2) * 255 : 180;
    for (let i = 0; i < part.count; i++) {
      const o = (part.start + i) * 3;
      rgb[o] = r;
      rgb[o + 1] = g;
      rgb[o + 2] = b;
    }
  }
  return rgb;
}

function renderCutout(h: HumanModel, f: Framing, yaw: number, size = 384): Pixels {
  const s = snapshot(h, true);
  const vrgb = buildVertexRgb(s);
  const r = raster(s, f, yaw, size, true, vrgb, false);
  return image(size, size, (i) => {
    if (!r.mask[i]) return [0, 220, 0, 255];
    const lit = 0.45 + 0.55 * (r.shade[i] / 255);
    return [
      Math.min(255, Math.round((r.rgb?.[i * 3] ?? 180) * lit)),
      Math.min(255, Math.round((r.rgb?.[i * 3 + 1] ?? 180) * lit)),
      Math.min(255, Math.round((r.rgb?.[i * 3 + 2] ?? 180) * lit)),
      255,
    ];
  });
}

describe('hair matching, custom wig carving & generalized cloth residual carving', () => {
  test('matchHairStyle ranks the target hairstyle, extracts hair color, and carves a clean MPFB wig', () => {
    const framing: Framing = { target: [0, 0.90, 0], orthoScale: 2.02, pitch: 0, size: 384, frames: 1 };
    const truthRecipe: BodyRecipe = {
      params: {
        ...presetParams('mpfb-wayfarer'),
        'outfit.top': 'none',
        'outfit.bottom': 'none',
        'outfit.shoes': 'barefoot',
        'outfit.belt': 'none',
        'style.skinTone': '#e2b290',
        'style.hairStyle': 'bob',
        'style.hairLength': 1.0,
        'style.hairVolume': 0.55,
        'style.hairBangs': 'curtain',
        'style.hairColor': '#2e1d16',
      },
      stance: { arms: -18, legs: 5, profile: 'portrait' },
    };

    const truth = buildSubject(truthRecipe, 'low', 'styled');
    const front = renderCutout(truth, framing, 0, 384);
    truth.dispose();

    const seed: BodyRecipe = {
      params: {
        ...truthRecipe.params,
        'style.hairStyle': 'buzz',
        'style.hairBangs': 'none',
        'style.hairColor': '#c4a878',
      },
      stance: truthRecipe.stance,
    };

    const matched = matchHairStyle(seed, framing, [{ yaw: 0, role: 'fit', image: front }], {
      styles: ['buzz', 'crop', 'bob', 'bun', 'long', 'curly'],
      carveWig: 'always',
      searchSize: 160,
    });

    expect(matched.observations.length).toBe(1);
    expect(matched.ranking.slice(0, 2).map((r) => r.style)).toContain('bob');
    expect(matched.proceduralHairIou).toBeGreaterThan(0.5);
    expect(matched.wig).toBeDefined();
    expect(matched.wigHairIou).toBeGreaterThan(0.5);

    // Round-trip wig JSON and mount on MPFB human: preserves eyebrows and passes inspection cleanly.
    const parsedWig = readWigSurface(JSON.parse(JSON.stringify(matched.wig)));
    const hWig = buildSubject({ ...matched.recipe, wig: parsedWig }, 'low', 'styled');
    try {
      expect(hWig.meshes.hair).toBeDefined();
      expect(hWig.meshes['hair.brows'] ?? Object.keys(hWig.meshes).find((k) => k.includes('brow'))).toBeDefined();
      expect(inspectHuman(hWig).issues).toEqual([]);
    } finally {
      hWig.dispose();
    }
  }, 30000);

  test('carveClothResidual recovers a billowing cloak, improves held-out IoU, re-poses cleanly, and exports VDTM', async () => {
    const framing: Framing = { target: [0, 0.90, 0], orthoScale: 2.08, pitch: 0, size: 384, frames: 1 };
    const baseRecipe: BodyRecipe = {
      params: {
        ...presetParams('mpfb-wayfarer'),
        'outfit.top': 'tunic',
        'outfit.bottom': 'trousers',
        'outfit.cloak': 'long',
        'outfit.belt': 'cinched',
        'outfit.shoes': 'boots',
        'outfit.fullness': 0.35,
      },
      stance: { arms: -18, legs: 5, profile: 'portrait', elbowFlex: 0.15 },
    };

    // Sculpt a target billowing cloak (+13 cm radial flare toward hem) and render an 8-view fit + 4-view held-out orbit.
    const targetHuman = buildSubject(baseRecipe, 'low', 'styled');
    const cloakMesh = targetHuman.meshes['garment.cloak'];
    expect(cloakMesh).toBeDefined();
    const pos = cloakMesh.geometry.getAttribute('position');
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      const rad = Math.hypot(x, z);
      const rx = rad > 1e-4 ? x / rad : 0;
      const rz = rad > 1e-4 ? z / rad : -1;
      const drop = Math.max(0, Math.min(1, (1.35 - y) / 1.1));
      const flare = 0.13 * Math.pow(drop, 1.35);
      pos.setXYZ(v, x + rx * flare, y, z + rz * flare);
    }
    pos.needsUpdate = true;
    cloakMesh.geometry.computeVertexNormals();

    const fitYaws = [0, -45, -90, -135, -180, -225, -270, -315];
    const checkYaws = [-22.5, -112.5, -202.5, -292.5];
    const views: InputView[] = [
      ...fitYaws.map((yaw) => ({ yaw, role: 'fit' as const, image: renderCutout(targetHuman, framing, yaw, 256) })),
      ...checkYaws.map((yaw) => ({ yaw, role: 'check' as const, image: renderCutout(targetHuman, framing, yaw, 256) })),
    ];
    targetHuman.dispose();

    const baseHuman = buildSubject(baseRecipe, 'low', 'styled');
    const carved = carveClothResidual(baseHuman, framing, views, { size: 256 });
    baseHuman.dispose();

    expect(carved.report.mode).toBe('multi-view');
    expect(carved.report.afterFitIou).toBeGreaterThan(carved.report.beforeFitIou + 0.01);
    expect(carved.report.afterCheckIou!).toBeGreaterThan(carved.report.beforeCheckIou! + 0.008);

    const cloakStats = carved.report.garments.find((g) => g.name === 'garment.cloak');
    const bootsStats = carved.report.garments.find((g) => g.name === 'garment.boots');
    expect(cloakStats).toBeDefined();
    expect(cloakStats!.maxHeightMm).toBeGreaterThan(35);
    // Zero false inflation leakage onto matching boots.
    expect(bootsStats?.activeVertices ?? 0).toBe(0);

    // Round-trip CapturedOutfit JSON and wear on a fresh MPFB model, re-pose into `wave`, and export VDTM.
    const roundTripped = readCapturedOutfit(JSON.parse(JSON.stringify(carved.outfit)));
    expect(roundTripped.basis).toBe('mpfb');
    expect(roundTripped.garmentResiduals?.['garment.cloak']).toBeDefined();

    const worn = buildSubject(baseRecipe, 'low', 'styled', roundTripped);
    try {
      expect(worn.meshes['garment.cloak']?.userData.capturedResidual).toBe(true);
      expect(inspectHuman(worn).issues).toEqual([]);
      worn.setPose('wave');
      expect(inspectHuman(worn).issues).toEqual([]);
      const vdtm = await exportVdtmProfile(worn);
      expect(vdtm.glb.byteLength).toBeGreaterThan(10000);
      expect(vdtm.metadata.cloth_pieces.some((p) => p.type === 'cape')).toBe(true);
    } finally {
      worn.dispose();
    }

    // Hanging suggestion helper turns on cloak/robe when unmodeled hanging silhouette is flagged.
    const bareSeed: BodyRecipe = {
      params: { ...baseRecipe.params, 'outfit.cloak': 'none', 'outfit.top': 'tunic' },
      stance: baseRecipe.stance,
    };
    const suggested = suggestHangingRecipe(bareSeed, {
      cape: true,
      robeSkirt: true,
      residualShare: 0.12,
      capeExcess: 0.08,
      robeSkirtExcess: 0.06,
    });
    expect(suggested.params['outfit.cloak']).toBe('long');
    expect(suggested.params['outfit.top']).toBe('robe');
  }, 30000);

  test('belted tunic over breeches retains full skirt hem, and per-side portrait arms + fingerSpread pose cleanly', () => {
    const recipe: BodyRecipe = {
      params: {
        ...presetParams('mpfb-wayfarer'),
        'body.gender': 0,
        'body.hourglass': 0.55,
        'outfit.top': 'tunic',
        'outfit.bottom': 'breeches',
        'outfit.belt': 'cinched',
        'outfit.shoes': 'riding-boots',
        'outfit.fit': 0.88,
        'outfit.fullness': 0.4,
      },
      stance: {
        arms: -16,
        armsL: -10,
        armsR: -18,
        armPitchR: -4,
        forearms: 6,
        forearmsL: 0,
        legs: -5,
        fingerSpread: 0,
        profile: 'portrait',
      },
    };
    const h = buildSubject(recipe, 'low', 'styled');
    try {
      // Belted tunic over breeches must keep its lower skirt well below the belt (never collapsed above the waistband).
      const tunic = h.meshes['garment.tunic'];
      const belt = h.meshes['garment.belt'];
      expect(tunic).toBeDefined();
      expect(belt).toBeDefined();
      const pos = tunic.geometry.getAttribute('position');
      const beltPos = belt.geometry.getAttribute('position');
      let minY = Infinity;
      let beltMinY = Infinity;
      for (let i = 0; i < pos.count; i++) if (pos.getY(i) < minY) minY = pos.getY(i);
      for (let i = 0; i < beltPos.count; i++) if (beltPos.getY(i) < beltMinY) beltMinY = beltPos.getY(i);
      expect(minY).toBeLessThan(beltMinY - 0.14);

      // Per-side arm overrides produce genuinely distinct L vs R upperarm rotations.
      const rL = h.getBoneRotation('upperarm.L');
      const rR = h.getBoneRotation('upperarm.R');
      expect(Math.abs(Math.abs(rL[2]) - Math.abs(rR[2]))).toBeGreaterThan(3);

      expect(inspectHuman(h).issues).toEqual([]);
    } finally {
      h.dispose();
    }
  }, 30000);

  test('pins carved boot soles at floor level and warns loudly on outfit quality/vertex-count mismatch', () => {
    const baseRecipe: BodyRecipe = {
      params: {
        ...presetParams('mpfb-wayfarer'),
        'outfit.cloak': 'none',
        'outfit.shoes': 'riding-boots',
        'outfit.bootFlare': 0.2,
      },
      stance: { arms: -18, legs: -6, profile: 'portrait' },
    };
    const wideBootRecipe: BodyRecipe = {
      params: {
        ...baseRecipe.params,
        'outfit.bootFlare': 0.95,
      },
      stance: baseRecipe.stance,
    };
    const framing: Framing = { size: 256, frames: 1, orthoScale: 2.05, target: [0, 0.85, 0], pitch: 0 };

    const targetHuman = buildSubject(wideBootRecipe, 'low', 'styled');
    const views: InputView[] = [0, -90, -180, -270].map((yaw) => ({
      yaw,
      role: 'fit' as const,
      image: renderCutout(targetHuman, framing, yaw, 256),
    }));
    targetHuman.dispose();

    const baseHuman = buildSubject(baseRecipe, 'low', 'styled');
    const uncarvedBoots = baseHuman.meshes['garment.boots'];
    const bootPos0 = uncarvedBoots.geometry.getAttribute('position');
    let baseBootMinY = Infinity;
    for (let i = 0; i < bootPos0.count; i++) if (bootPos0.getY(i) < baseBootMinY) baseBootMinY = bootPos0.getY(i);

    const carved = carveClothResidual(baseHuman, framing, views, { size: 256 });
    baseHuman.dispose();

    // Wearing carved boots at matching quality must never dip below the floor or drop below uncarved sole height.
    const worn = buildSubject(baseRecipe, 'low', 'styled', carved.outfit);
    try {
      const bootPos = worn.meshes['garment.boots'].geometry.getAttribute('position');
      let carvedBootMinY = Infinity;
      for (let i = 0; i < bootPos.count; i++) if (bootPos.getY(i) < carvedBootMinY) carvedBootMinY = bootPos.getY(i);
      expect(carvedBootMinY).toBeGreaterThanOrEqual(-1e-4);
      expect(carvedBootMinY).toBeGreaterThanOrEqual(baseBootMinY - 1e-4);
      expect(inspectHuman(worn).bounds.min[1]).toBeGreaterThanOrEqual(-0.001);
    } finally {
      worn.dispose();
    }

    // Wearing a `low`-quality carved outfit on a `medium`-quality body must emit a clear warning and tag userData.
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mismatched = buildSubject(baseRecipe, 'medium', 'styled', carved.outfit);
    try {
      const warned = warnSpy.mock.calls.some((args) =>
        String(args[0] ?? '').includes('Skipped captured cloth residual') &&
        String(args[0] ?? '').includes('"low" != build quality "medium"'),
      );
      expect(warned).toBe(true);
      const anyTagged = Object.values(mismatched.meshes).some((m) => Boolean(m.userData.outfitResidualMismatch));
      expect(anyTagged).toBe(true);
    } finally {
      warnSpy.mockRestore();
      mismatched.dispose();
    }
  }, 45000);
});
