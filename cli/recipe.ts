import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { readMeasuredRecipe } from '../src/core/recipes/measured';
import { readReferenceObj } from '../authoring/reference-mesh';
import { measureHm08 } from '../authoring/measure-hm08';
import { formatRecipe } from '../authoring/recipe-file';

const local = (path: string) => fileURLToPath(new URL('../' + path, import.meta.url));
const recipeFile = local('src/core/recipes/hm08.json');
async function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    source: { type: 'string' }, recipe: { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' },
  } });
  const [command] = positionals;
  const sourceText = await readFile(values.source ?? local('authoring/references/hm08.obj'), 'utf8');
  if (command === 'measure') {
    const reference = readReferenceObj(sourceText);
    const recipe = measureHm08(reference);
    if (!recipe.auricleMm) console.warn('The ear window was incomplete. This recipe uses the measured side-depth field.');
    if (values.source) recipe.source = values.source;
    const path = values.out ?? (values.source ? undefined : recipeFile);
    const formatted = formatRecipe(readMeasuredRecipe(recipe));
    if (path) {
      await writeFile(path, formatted);
      console.log('Wrote ' + path);
    } else process.stdout.write(formatted);
    return;
  }
  if (command !== 'compare') throw new Error('Use recipe.ts measure or compare.');
  const { compareFit } = await import('../authoring/compare-fit');
  const recipe = readMeasuredRecipe(JSON.parse(await readFile(values.recipe ?? recipeFile, 'utf8')));
  const report = compareFit(readReferenceObj(sourceText, recipe.heightMm), recipe);
  if (values.json) console.log(JSON.stringify(report, null, 2));
  else {
    console.log('Held-out surface probes at ' + report.heightMm + ' mm. Errors and 90th percentiles in mm.');
    console.table(Object.entries(report.measured).map(([region, current]) => {
      const base = report.original[region as keyof typeof report.original];
      return { region, originalMean: base.meanMm, recipeMean: current.meanMm, originalP90: base.p90Mm,
        recipeP90: current.p90Mm, originalMisses: base.misses, recipeMisses: current.misses };
    }));
  }
}
main().catch((e: Error) => { console.error(e.message); process.exitCode = 1; });
