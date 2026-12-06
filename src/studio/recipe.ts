import { parameterIssues, readWigSurface, type HumanOptions, type PoseSpec } from '../core';
import { studyParameters } from '../core/rig/portrait';

/** A study can link the fitted body directly to the editable studio. Resolve
 * a detachable wig relative to its recipe, just like the headless CLI. */
export async function studioRecipe(url: string | null) {
  if (!url) return;
  const path = new URL(url, location.href);
  const result = await fetch(path);
  if (!result.ok) throw new Error('Could not open character recipe (' + result.status + ')');
  const doc = await result.json();
  const issues = parameterIssues(doc.params);
  if (issues.length) throw new Error(issues.join(' · '));
  const options: HumanOptions = {
    params: studyParameters(doc.params, doc.stance),
    seed: doc.seed,
    quality: ['low', 'medium', 'high'].includes(doc.quality) ? doc.quality : undefined,
    surfaceMode: ['styled', 'blockout', 'mannequin', 'stick'].includes(doc.surfaceMode) ? doc.surfaceMode : undefined,
  };
  let warning: string | undefined;
  if (doc.wig)
    try {
      if (typeof doc.wig === 'string') {
        const response = await fetch(new URL(doc.wig, path));
        if (!response.ok) throw new Error('Wig file unavailable');
        options.wig = readWigSurface(await response.json());
      } else options.wig = readWigSurface(doc.wig);
    } catch (error) {
      warning = 'Using procedural hair. ' + (error as Error).message;
    }
  return { options, pose: doc.pose as PoseSpec | undefined, warning };
}
