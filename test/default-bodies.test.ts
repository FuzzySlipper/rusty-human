import { execFileSync } from 'node:child_process';
import { copyFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  PRESETS,
  PRESET_BY_ID,
  PRESET_CATEGORIES,
  parameterIssues,
  presetParams,
  randomParams,
  validatePresetDraft,
} from '../src/core';
import {
  DEFAULT_BODIES_PATH,
  deletePresetFromDisk,
  readPresetCatalog,
  savePresetToDisk,
} from '../cli/preset-store';

const REMOVED_LEGACY_IDS = [
  'everyday',
  'measured-hm08',
  'heroic-masculine',
  'heroic-feminine',
  'athlete',
  'heavy',
  'willow',
  'compact',
  'muse',
  'elder',
  'runner',
  'youth',
];

describe('default bodies catalog (MPFB-only)', () => {
  test('contains only curated MPFB bodies with zero legacy presets', () => {
    expect(PRESETS.length).toBeGreaterThanOrEqual(10);
    for (const legacyId of REMOVED_LEGACY_IDS) {
      expect(PRESET_BY_ID.has(legacyId)).toBe(false);
    }
    expect(PRESET_BY_ID.has('mpfb-neutral')).toBe(true);
    expect(PRESET_BY_ID.has('mpfb-wayfarer')).toBe(true);
    expect(PRESET_BY_ID.has('mpfb-paladin')).toBe(true);

    const ids = new Set<string>();
    for (const preset of PRESETS) {
      expect(ids.has(preset.id)).toBe(false);
      ids.add(preset.id);
      expect(PRESET_CATEGORIES).toContain(preset.category);
      expect(preset.name.trim().length).toBeGreaterThan(0);
      expect(preset.tagline.trim().length).toBeGreaterThan(0);
      expect(preset.notes.trim().length).toBeGreaterThan(0);
      expect(preset.tags.length).toBeGreaterThan(0);
      expect(parameterIssues(preset.params)).toEqual([]);
      const resolved = presetParams(preset.id);
      expect(resolved['frame.basis']).toBe('mpfb');
    }
  });

  test('validatePresetDraft rejects legacy bases and reserved ids and infers metadata cleanly', () => {
    const legacyRes = validatePresetDraft({
      id: 'old-body',
      name: 'Old Body',
      params: { 'frame.basis': 'procedural', 'frame.height': 1.75 },
    });
    expect(legacyRes.ok).toBe(false);
    if (!legacyRes.ok) expect(legacyRes.issues.join(' ')).toContain('legacy');

    const reservedRes = validatePresetDraft({
      id: 'custom',
      params: { 'frame.basis': 'mpfb', 'frame.height': 1.75 },
    });
    expect(reservedRes.ok).toBe(false);

    const goodRes = validatePresetDraft({
      id: '  My Forest Archer! ',
      params: {
        'frame.height': 1.71,
        'body.gender': 0.0,
        'body.archetype': 'agile-rogue',
        'outfit.top': 'tunic',
        'outfit.bottom': 'breeches',
        'outfit.shoes': 'riding-boots',
      },
    });
    expect(goodRes.ok).toBe(true);
    if (goodRes.ok) {
      expect(goodRes.preset.id).toBe('my-forest-archer');
      expect(goodRes.preset.name).toBe('My Forest Archer');
      expect(goodRes.preset.category).toBe('clothed');
      expect(goodRes.preset.notes).toContain('1.71 m');
      expect(goodRes.preset.notes).toContain('tunic');
      expect(goodRes.preset.tags).toContain('female');
      expect(goodRes.preset.tags).toContain('tunic');
      expect(goodRes.preset.params['frame.basis']).toBe('mpfb');
    }
  });

  test('randomParams produces valid MPFB humans across seeds', () => {
    for (const seed of [1, 42, 1337, 99999]) {
      const { params } = randomParams(seed);
      expect(params['frame.basis']).toBe('mpfb');
      expect(parameterIssues(params)).toEqual([]);
    }
  });

  test('preset-store saves, edits, and deletes bodies atomically on disk', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'parahuman-presets-'));
    const tempCatalog = join(dir, 'default-bodies.json');
    try {
      await copyFile(DEFAULT_BODIES_PATH, tempCatalog);
      const initial = await readPresetCatalog(tempCatalog);

      const added = await savePresetToDisk(
        {
          id: 'mpfb-test-archer',
          name: 'Test Archer',
          tagline: 'Slim archer test fixture',
          params: {
            'frame.height': 1.7,
            'body.gender': 0,
            'body.archetype': 'agile-rogue',
            'outfit.top': 'tunic',
            'outfit.bottom': 'breeches',
            'outfit.shoes': 'riding-boots',
          },
        },
        tempCatalog,
      );
      expect(added.created).toBe(true);
      expect(added.presets.length).toBe(initial.length + 1);

      const updated = await savePresetToDisk(
        {
          id: 'mpfb-test-archer',
          name: 'Test Archer v2',
          params: {
            ...added.preset.params,
            'frame.height': 1.73,
            'outfit.armor': 'scout',
          },
        },
        tempCatalog,
      );
      expect(updated.created).toBe(false);
      expect(updated.presets.length).toBe(initial.length + 1);
      expect(updated.preset.category).toBe('armored');
      expect(updated.preset.params['frame.height']).toBe(1.73);

      const reread = await readPresetCatalog(tempCatalog);
      expect(reread.find((p) => p.id === 'mpfb-test-archer')?.name).toBe('Test Archer v2');

      const removed = await deletePresetFromDisk('mpfb-test-archer', tempCatalog);
      expect(removed.presets.length).toBe(initial.length);
      expect(removed.presets.some((p) => p.id === 'mpfb-test-archer')).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  test('phm preset CLI lists and shows curated MPFB bodies as JSON', () => {
    const listOut = execFileSync(
      'node',
      ['--import', 'tsx', 'cli/phm.ts', 'preset', 'list', '--category', 'clothed', '--json'],
      { encoding: 'utf8' },
    );
    const list = JSON.parse(listOut) as Array<{ id: string; category: string }>;
    expect(list.length).toBeGreaterThanOrEqual(4);
    expect(list.every((item) => item.category === 'clothed')).toBe(true);
    expect(list.some((item) => item.id === 'mpfb-wayfarer')).toBe(true);

    const showOut = execFileSync(
      'node',
      ['--import', 'tsx', 'cli/phm.ts', 'preset', 'show', 'mpfb-wayfarer', '--json'],
      { encoding: 'utf8' },
    );
    const shown = JSON.parse(showOut) as { id: string; fullParams: Record<string, unknown> };
    expect(shown.id).toBe('mpfb-wayfarer');
    expect(shown.fullParams['frame.basis']).toBe('mpfb');
  });
});
