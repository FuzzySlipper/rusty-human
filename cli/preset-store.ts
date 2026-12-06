import { readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deletePresetFromCatalog,
  serializePresetCatalog,
  upsertPresetInCatalog,
  validatePresetDraft,
  type HumanPreset,
  type PresetDraft,
} from '../src/core/presets';

export const DEFAULT_BODIES_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../src/core/default-bodies.json',
);

export async function readPresetCatalog(filePath = DEFAULT_BODIES_PATH): Promise<HumanPreset[]> {
  const raw = JSON.parse(await readFile(filePath, 'utf8')) as { presets?: unknown[] };
  if (!raw || !Array.isArray(raw.presets)) {
    throw new Error(`Invalid preset catalog at ${filePath}: missing "presets" array`);
  }
  const presets: HumanPreset[] = [];
  for (const entry of raw.presets) {
    const res = validatePresetDraft(entry);
    if (!res.ok) {
      throw new Error(`Invalid preset entry in ${filePath}: ${res.issues.join('; ')}`);
    }
    presets.push(res.preset);
  }
  return presets;
}

export async function writePresetCatalog(
  presets: readonly HumanPreset[],
  filePath = DEFAULT_BODIES_PATH,
): Promise<void> {
  const serialized = serializePresetCatalog(presets);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmpPath, serialized, 'utf8');
  await rename(tmpPath, filePath);
}

export async function savePresetToDisk(
  draft: PresetDraft,
  filePath = DEFAULT_BODIES_PATH,
): Promise<{ preset: HumanPreset; presets: HumanPreset[]; created: boolean }> {
  const validated = validatePresetDraft(draft);
  if (!validated.ok) {
    throw new Error(validated.issues.join('\n'));
  }
  const existing = await readPresetCatalog(filePath);
  const created = !existing.some((item) => item.id === validated.preset.id);
  const next = upsertPresetInCatalog(existing, validated.preset);
  await writePresetCatalog(next, filePath);
  return { preset: validated.preset, presets: next, created };
}

export async function deletePresetFromDisk(
  id: string,
  filePath = DEFAULT_BODIES_PATH,
): Promise<{ presets: HumanPreset[] }> {
  const existing = await readPresetCatalog(filePath);
  const result = deletePresetFromCatalog(existing, id);
  if (!result.deleted) {
    throw new Error(result.error ?? `Could not delete preset "${id}"`);
  }
  await writePresetCatalog(result.presets, filePath);
  return { presets: result.presets };
}
