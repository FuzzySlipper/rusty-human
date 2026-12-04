import type { MeasuredRecipe } from '../src/core/recipes/measured';

/** Keep one inspectable row per anatomical station in the checked-in recipe. */
export function formatRecipe(recipe: MeasuredRecipe): string {
  const { head, trunk, arm, leg, ankleSections, facePatch, earPatch, auricleMm, shoulderPatch, extremities, ...metadata } = recipe;
  const fields = Object.entries(metadata).map(([key, value]) => {
    if (key === 'landmarksMm' || key === 'fingerJointsMm') {
      const rows = Object.entries(value).map(([k, v]) => '    ' + JSON.stringify(k) + ': ' + JSON.stringify(v));
      return '  "' + key + '": {\n' + rows.join(',\n') + '\n  }';
    }
    return '  "' + key + '": ' + JSON.stringify(value);
  });
  for (const [key, patch] of Object.entries({ facePatch, earPatch, shoulderPatch })) {
    const { rows, ...grid } = patch;
    const coordinates = Object.entries(grid).map(([k, v]) => '    "' + k + '": ' + v);
    coordinates.push('    "rows": [\n' + rows.map(row => '      ' + JSON.stringify(row)).join(',\n') + '\n    ]');
    fields.push('  "' + key + '": {\n' + coordinates.join(',\n') + '\n  }');
  }
  for (const [key, values] of Object.entries({ head, trunk, arm, leg, ankleSections })) {
    fields.push('  "' + key + '": [\n' + values.map(v => '    ' + JSON.stringify(v)).join(',\n') + '\n  ]');
  }
  if (auricleMm) fields.push('  "auricleMm": [\n' + auricleMm.map(row => '    ' + JSON.stringify(row)).join(',\n') + '\n  ]');
  if (extremities) {
    const formatted = JSON.stringify(extremities, null, 2).replace(/\[\s*[-\d.]+(?:,\s*[-\d.]+)*\s*\]/g, a => a.replace(/\s/g, ''));
    fields.push('  "extremities": ' + formatted.replace(/\n/g, '\n  '));
  }
  return '{\n' + fields.join(',\n') + '\n}\n';
}
