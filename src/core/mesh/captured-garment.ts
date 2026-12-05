import type { Mesh } from 'three';
import type { Anatomy } from '../anatomy';
import type { CapturedOutfit, CapturePart } from '../capture';
import type { BoneId } from '../rig/bones';
import type { GarmentPart } from './clothes';
import { cutShell, drapeShell, weldKey, weldShading, type ShellPiece } from './garment-shell';
import { fairSkin } from './skin-fairing';

/** How far the rebuilt cloth may stray from a measured height, metres. */
const TOLERANCE = 0.004;
/** Weight of the measured height against the cloth's tension: enough to keep
 * the measured volume, little enough to relax a mesher's surface noise. */
const HOLD = 0.5;
/** Taubin sweeps over the rebuilt cloth (see `fairSkin`). */
const FAIRING = 20;

/**
 * Wear a captured outfit on this body. Each covered skin part is cut along
 * its measured coverage, and every point is draped inside a narrow band
 * around its measured height, so the mesher's surface noise relaxes away
 * while its volume (folds that stand off, a skirt's flare) is kept. Pieces
 * are welded across the body, so torso, sleeves and legs meet without steps.
 */
export function buildCapturedGarments(anatomy: Anatomy, boneIndex: ReadonlyMap<BoneId, number>,
  skin: Record<string, Mesh>, outfit: CapturedOutfit): GarmentPart[] {
  const bones: BoneId[] = [];
  for (const [id, i] of boneIndex) bones[i] = id;
  const pieces: { part: string; piece: ShellPiece }[] = [];
  const bands = new Map<string, [number, number, number]>();
  for (const [name, captured] of Object.entries(outfit.parts) as [CapturePart, NonNullable<CapturedOutfit['parts'][CapturePart]>][]) {
    const mesh = skin[name];
    if (!mesh) continue;
    const g = mesh.geometry, pos = g.getAttribute('position');
    if (pos.count !== captured.vertices) {
      throw new Error(`The outfit was captured on ${captured.vertices} ${name} vertices; this body has ${pos.count}. `
        + `Wear it at the quality it was captured at (${outfit.quality}).`);
    }
    const piece = cutShell(g, boneIndex, bones, i => captured.cover[i], outfit.ease);
    // Shell vertices on a cut edge take the height interpolated along it, so a
    // hem that hangs clear keeps its drop instead of closing onto the skin.
    for (let i = 0; i < piece.source.length / 3; i++) {
      const a = piece.source[i * 3], b = piece.source[i * 3 + 1], t = piece.source[i * 3 + 2];
      const ha = captured.heights[a], hb = captured.heights[b];
      const h = ha < 0 ? hb : hb < 0 ? ha : ha + (hb - ha) * t;
      const lo = h < 0 ? outfit.ease : Math.max(outfit.ease, h - TOLERANCE);
      bands.set(weldKey(piece.base, i), [lo, h < 0 ? lo + anatomy.height * 0.02 : Math.max(lo, h + TOLERANCE), Math.max(lo, h)]);
    }
    if (piece.builder.indices.length) pieces.push({ part: 'capture.' + name.slice(5), piece });
  }
  if (!pieces.length) return [];
  drapeShell(pieces.map(p => p.piece), { ease: outfit.ease, bridge: outfit.ease, iterations: 40, hold: HOLD, heightsOnly: true },
    key => bands.get(key));
  // The shell is the skin pushed out along its normals, so where the skin's
  // normals turn sharply (the edge of the refined chest panel, a stitching
  // fans) the cloth would show a line. Fair the cloth itself, as the skin is,
  // one piece at a time: the seams between pieces have T-junctions that only
  // stay closed while their rims are pinned.
  const builders = pieces.map(p => p.piece.builder);
  for (const builder of builders) fairSkin([builder], [], FAIRING);
  weldShading(builders);
  return pieces.map(({ part, piece }) => ({ name: 'outfit.' + part, part, material: 'top' as const, builder: piece.builder }));
}
