import {
  PRESETS,
  PRESET_CATEGORIES,
  deletePresetFromCatalog,
  inferPresetCategory,
  inferPresetTags,
  normalizePresetId,
  summarizePresetNotes,
  upsertPresetInCatalog,
  validatePresetDraft,
  type HumanParams,
  type HumanPreset,
  type PresetCategory,
  type PresetDraft,
} from '../core';

const LOCAL_STORAGE_KEY = 'parahuman.customPresets.v1';

interface LocalOverlay {
  upserts: HumanPreset[];
  deleted: string[];
}

function readLocalOverlay(): LocalOverlay {
  try {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return { upserts: [], deleted: [] };
    const parsed = JSON.parse(raw) as Partial<LocalOverlay>;
    const upserts: HumanPreset[] = [];
    if (Array.isArray(parsed.upserts)) {
      for (const entry of parsed.upserts) {
        const res = validatePresetDraft(entry);
        if (res.ok) upserts.push(res.preset);
      }
    }
    const deleted = Array.isArray(parsed.deleted)
      ? parsed.deleted.filter((id): id is string => typeof id === 'string')
      : [];
    return { upserts, deleted };
  } catch {
    return { upserts: [], deleted: [] };
  }
}

function writeLocalOverlay(overlay: LocalOverlay): void {
  try {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(overlay));
  } catch {
    // Ignore storage quota errors in restricted embeds.
  }
}

function applyLocalOverlay(base: readonly HumanPreset[], overlay: LocalOverlay): HumanPreset[] {
  const deleted = new Set(overlay.deleted);
  let list = base.filter((p) => !deleted.has(p.id));
  for (const item of overlay.upserts) {
    list = upsertPresetInCatalog(list, item);
  }
  return list.length ? list : [...base];
}

export interface PresetSaveResult {
  preset: HumanPreset;
  created: boolean;
  persistedToRepo: boolean;
}

export interface PresetDeleteResult {
  id: string;
  persistedToRepo: boolean;
}

export class PresetStoreClient {
  private presets: HumanPreset[] = applyLocalOverlay(PRESETS, readLocalOverlay());
  private writable = false;
  private listeners = new Set<() => void>();

  get all(): readonly HumanPreset[] {
    return this.presets;
  }

  get writableToRepo(): boolean {
    return this.writable;
  }

  getById(id: string): HumanPreset | undefined {
    return this.presets.find((item) => item.id === id);
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  async syncFromDevServer(): Promise<void> {
    try {
      const res = await fetch('./api/presets', { cache: 'no-store' });
      const contentType = res.headers.get('content-type') ?? '';
      if (!res.ok || !contentType.includes('application/json')) return;
      const data = (await res.json()) as { ok?: boolean; writable?: boolean; presets?: unknown[] };
      if (!data?.ok || !Array.isArray(data.presets)) return;
      const parsed: HumanPreset[] = [];
      for (const entry of data.presets) {
        const check = validatePresetDraft(entry);
        if (check.ok) parsed.push(check.preset);
      }
      if (parsed.length) {
        this.presets = parsed;
        this.writable = Boolean(data.writable);
        this.emit();
      }
    } catch {
      // Static build / preview / embedded mode — keep bundled + localStorage presets.
    }
  }

  async save(draft: PresetDraft): Promise<PresetSaveResult> {
    const validated = validatePresetDraft(draft);
    if (!validated.ok) throw new Error(validated.issues.join('\n'));
    const created = !this.presets.some((item) => item.id === validated.preset.id);

    if (this.writable) {
      const res = await fetch('./api/presets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(validated.preset),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        preset?: HumanPreset;
        presets?: HumanPreset[];
        created?: boolean;
      };
      if (!res.ok || !data.ok || !Array.isArray(data.presets)) {
        throw new Error(data.error ?? `Save failed (HTTP ${res.status})`);
      }
      this.presets = data.presets;
      this.emit();
      return {
        preset: data.preset ?? validated.preset,
        created: data.created ?? created,
        persistedToRepo: true,
      };
    }

    const overlay = readLocalOverlay();
    overlay.deleted = overlay.deleted.filter((id) => id !== validated.preset.id);
    overlay.upserts = upsertPresetInCatalog(overlay.upserts, validated.preset);
    writeLocalOverlay(overlay);
    this.presets = applyLocalOverlay(PRESETS, overlay);
    this.emit();
    return { preset: validated.preset, created, persistedToRepo: false };
  }

  async remove(id: string): Promise<PresetDeleteResult> {
    if (this.writable) {
      const res = await fetch(`./api/presets/${encodeURIComponent(id)}`, { method: 'DELETE' });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        presets?: HumanPreset[];
      };
      if (!res.ok || !data.ok || !Array.isArray(data.presets)) {
        throw new Error(data.error ?? `Delete failed (HTTP ${res.status})`);
      }
      this.presets = data.presets;
      this.emit();
      return { id, persistedToRepo: true };
    }

    const check = deletePresetFromCatalog(this.presets, id);
    if (!check.deleted) throw new Error(check.error ?? `Could not delete "${id}"`);
    const overlay = readLocalOverlay();
    overlay.upserts = overlay.upserts.filter((item) => item.id !== id);
    if (PRESETS.some((item) => item.id === id) && !overlay.deleted.includes(id)) {
      overlay.deleted.push(id);
    }
    writeLocalOverlay(overlay);
    this.presets = check.presets;
    this.emit();
    return { id, persistedToRepo: false };
  }
}

export interface PresetDialogOptions {
  store: PresetStoreClient;
  getCurrentParams: () => HumanParams;
  getActivePresetId: () => string | null;
  onSaved: (result: PresetSaveResult) => void;
  onDeleted: (result: PresetDeleteResult) => void;
  onDownloadJson: (preset: HumanPreset) => void;
}

export class PresetEditorModal {
  private readonly backdrop: HTMLDivElement;
  private readonly form: HTMLFormElement;
  private readonly titleEl: HTMLElement;
  private readonly modeBadge: HTMLElement;
  private readonly idInput: HTMLInputElement;
  private readonly nameInput: HTMLInputElement;
  private readonly categorySelect: HTMLSelectElement;
  private readonly taglineInput: HTMLInputElement;
  private readonly notesInput: HTMLInputElement;
  private readonly tagsInput: HTMLInputElement;
  private readonly errorEl: HTMLElement;
  private readonly saveBtn: HTMLButtonElement;
  private readonly deleteBtn: HTMLButtonElement;
  private readonly downloadBtn: HTMLButtonElement;
  private idTouched = false;
  private editingId: string | null = null;

  constructor(private readonly options: PresetDialogOptions) {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'preset-modal-backdrop';
    this.backdrop.hidden = true;
    this.backdrop.innerHTML = `
      <div class="preset-modal panel" role="dialog" aria-modal="true" aria-labelledby="preset-modal-title">
        <div class="preset-modal-head">
          <div>
            <div class="eyebrow">DEFAULT BODIES</div>
            <h2 class="preset-modal-title" id="preset-modal-title">Save Default Body</h2>
          </div>
          <button type="button" class="preset-modal-close" data-close aria-label="Close">✕</button>
        </div>
        <div class="preset-modal-badge" id="preset-modal-badge"></div>
        <form class="preset-modal-form">
          <div class="preset-field-row">
            <label>
              <span>Name</span>
              <input type="text" name="name" required placeholder="e.g. Adventurer Archer" autocomplete="off">
            </label>
            <label>
              <span>ID (slug)</span>
              <input type="text" name="id" required placeholder="e.g. mpfb-archer" autocomplete="off">
            </label>
          </div>
          <div class="preset-field-row">
            <label>
              <span>Category</span>
              <select name="category">
                ${PRESET_CATEGORIES.map((c) => `<option value="${c}">${c[0]!.toUpperCase() + c.slice(1)}</option>`).join('')}
              </select>
            </label>
            <label>
              <span>Card summary</span>
              <input type="text" name="notes" placeholder="Auto-filled from height & outfit">
            </label>
          </div>
          <label>
            <span>Tagline</span>
            <input type="text" name="tagline" placeholder="Short description for agents & studio tooltip">
          </label>
          <label>
            <span>Tags (comma-separated)</span>
            <input type="text" name="tags" placeholder="female, lean, tunic, boots">
          </label>
          <div class="preset-modal-error" hidden></div>
          <div class="preset-modal-actions">
            <button type="button" class="action-button preset-btn-danger" data-delete hidden>Delete</button>
            <div class="preset-modal-spacer"></div>
            <button type="button" class="action-button" data-download title="Download this body as JSON">Download JSON</button>
            <button type="button" class="action-button" data-close>Cancel</button>
            <button type="submit" class="action-button action-accent" data-save>Save body</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(this.backdrop);

    this.form = this.backdrop.querySelector('form')!;
    this.titleEl = this.backdrop.querySelector('#preset-modal-title')!;
    this.modeBadge = this.backdrop.querySelector('#preset-modal-badge')!;
    this.idInput = this.form.querySelector('input[name="id"]')!;
    this.nameInput = this.form.querySelector('input[name="name"]')!;
    this.categorySelect = this.form.querySelector('select[name="category"]')!;
    this.taglineInput = this.form.querySelector('input[name="tagline"]')!;
    this.notesInput = this.form.querySelector('input[name="notes"]')!;
    this.tagsInput = this.form.querySelector('input[name="tags"]')!;
    this.errorEl = this.form.querySelector('.preset-modal-error')!;
    this.saveBtn = this.form.querySelector('[data-save]')!;
    this.deleteBtn = this.form.querySelector('[data-delete]')!;
    this.downloadBtn = this.form.querySelector('[data-download]')!;

    this.backdrop.addEventListener('click', (event) => {
      if (event.target === this.backdrop) this.close();
    });
    this.backdrop.querySelectorAll('[data-close]').forEach((el) => {
      el.addEventListener('click', () => this.close());
    });
    document.addEventListener('keydown', (event) => {
      if (!this.backdrop.hidden && event.key === 'Escape') this.close();
    });

    this.nameInput.addEventListener('input', () => {
      if (!this.idTouched) {
        const slug = normalizePresetId(this.nameInput.value);
        this.idInput.value = slug ? (slug.startsWith('mpfb-') ? slug : `mpfb-${slug}`) : '';
        this.syncSaveButton();
      }
    });
    this.idInput.addEventListener('input', () => {
      this.idTouched = true;
      this.syncSaveButton();
    });

    this.downloadBtn.addEventListener('click', () => {
      const draft = this.buildDraft();
      const validated = validatePresetDraft(draft);
      if (!validated.ok) {
        this.showError(validated.issues.join(' · '));
        return;
      }
      this.clearError();
      this.options.onDownloadJson(validated.preset);
    });

    this.deleteBtn.addEventListener('click', async () => {
      const targetId = this.editingId ?? normalizePresetId(this.idInput.value);
      if (!targetId) return;
      if (!window.confirm(`Delete default body "${targetId}"?`)) return;
      this.deleteBtn.disabled = true;
      this.clearError();
      try {
        const result = await this.options.store.remove(targetId);
        this.close();
        this.options.onDeleted(result);
      } catch (error) {
        this.showError((error as Error).message);
      } finally {
        this.deleteBtn.disabled = false;
      }
    });

    this.form.addEventListener('submit', async (event) => {
      event.preventDefault();
      this.saveBtn.disabled = true;
      this.clearError();
      try {
        const result = await this.options.store.save(this.buildDraft());
        this.close();
        this.options.onSaved(result);
      } catch (error) {
        this.showError((error as Error).message);
      } finally {
        this.saveBtn.disabled = false;
      }
    });
  }

  open(mode: 'save' | 'edit' = 'save'): void {
    const params = this.options.getCurrentParams();
    const activeId = this.options.getActivePresetId();
    const existing = activeId ? this.options.store.getById(activeId) : undefined;
    const isEditing = Boolean(existing && mode === 'edit');

    this.editingId = isEditing && existing ? existing.id : null;
    this.idTouched = isEditing;
    this.clearError();

    if (isEditing && existing) {
      this.titleEl.textContent = `Edit "${existing.name}"`;
      this.nameInput.value = existing.name;
      this.idInput.value = existing.id;
      this.categorySelect.value = inferPresetCategory(params);
      this.taglineInput.value = existing.tagline;
      this.notesInput.value = summarizePresetNotes(params);
      this.tagsInput.value = (existing.tags.length ? existing.tags : inferPresetTags(params)).join(', ');
    } else {
      const inferredCat = inferPresetCategory(params);
      const inferredNotes = summarizePresetNotes(params);
      const inferredTags = inferPresetTags(params);
      this.titleEl.textContent = existing ? 'Save Copy / Update Body' : 'Save New Default Body';
      this.nameInput.value = existing ? `${existing.name} Copy` : '';
      this.idInput.value = existing ? `${existing.id}-copy` : '';
      this.categorySelect.value = inferredCat;
      this.taglineInput.value = existing ? existing.tagline : '';
      this.notesInput.value = inferredNotes;
      this.tagsInput.value = inferredTags.join(', ');
    }

    this.modeBadge.textContent = this.options.store.writableToRepo
      ? 'Dev server connected · writes directly to src/core/default-bodies.json'
      : 'Static mode · saves to browser storage (use Download JSON or pnpm presets save to commit)';
    this.modeBadge.classList.toggle('is-repo', this.options.store.writableToRepo);

    this.syncSaveButton();
    this.backdrop.hidden = false;
    requestAnimationFrame(() => this.nameInput.focus());
  }

  close(): void {
    this.backdrop.hidden = true;
  }

  private buildDraft(): PresetDraft {
    const params = this.options.getCurrentParams();
    const rawTags = this.tagsInput.value
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    return {
      id: this.idInput.value,
      name: this.nameInput.value,
      category: this.categorySelect.value as PresetCategory,
      tagline: this.taglineInput.value,
      notes: this.notesInput.value,
      tags: rawTags.length ? rawTags : undefined,
      params,
    };
  }

  private syncSaveButton(): void {
    const slug = normalizePresetId(this.idInput.value);
    const exists = Boolean(slug && this.options.store.getById(slug));
    this.saveBtn.textContent = exists ? 'Update body' : 'Save new body';
    this.deleteBtn.hidden = !exists || this.options.store.all.length <= 1;
  }

  private showError(message: string): void {
    this.errorEl.textContent = message;
    this.errorEl.hidden = false;
  }

  private clearError(): void {
    this.errorEl.textContent = '';
    this.errorEl.hidden = true;
  }
}
