import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { formatHeroicExamples, measureHeroicExamples } from '../authoring/heroic-calibration';
import { compareHeroicBuild } from '../src/core/heroic-inspection';
import { heroicReferences } from '../src/core/recipes/heroic';

async function main() {
  const { values } = parseArgs({ options: {
    'source-dir': { type: 'string' }, out: { type: 'string' }, json: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('pnpm recipe:heroic [--source-dir examples/bodies] [--out measurements.json] [--json]');
    return;
  }
  const sourceDir = values['source-dir'];
  const reference = sourceDir ? await measureHeroicExamples(sourceDir) : heroicReferences;
  if (values.out) await writeFile(values.out, formatHeroicExamples(reference));
  const reports = (['warrior', 'dancer'] as const).map(subject => compareHeroicBuild(subject, {}, reference));
  if (values.json) console.log(JSON.stringify(reports, null, 2));
  else for (const report of reports) {
    console.log(`${report.subject} · upper arm ${report.armAngleDegrees.toFixed(1)}° from vertical · dimensionless ratios`);
    console.table(report.measurements.map(({ label, reference, generated }) => ({ measure: label, reference, generated })));
  }
}
main().catch((error: Error) => { console.error(error.message); process.exitCode = 1; });
