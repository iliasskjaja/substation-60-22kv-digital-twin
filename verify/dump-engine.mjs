// Runs the browser engine on every case and writes its results to JSON so the
// independent Python reference can be compared against it.
import { writeFileSync } from 'node:fs';
import { summary, PRESETS, DEFAULT_MODEL } from '../src/engine.js';

const names = Object.keys(PRESETS);
const cases = names.map((name) => {
  const model = PRESETS[name].model();
  return { name, label: PRESETS[name].label, model, summary: summary(model) };
});

const out = { generatedBy: 'verify/dump-engine.mjs', defaultModel: DEFAULT_MODEL, cases };
writeFileSync(new URL('./engine-output.json', import.meta.url), JSON.stringify(out, null, 1));
console.log(`wrote ${cases.length} cases: ${names.join(', ')}`);
