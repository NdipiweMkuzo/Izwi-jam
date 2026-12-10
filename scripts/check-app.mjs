import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../app.js', import.meta.url), 'utf8');
const ids = [...html.matchAll(/\\bid="([^"]+)"/g)].map(match => match[1]);
const idSet = new Set(ids);
const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
const selectors = [...app.matchAll(/\\$\\('([^']+)'\\)/g)].map(match => match[1]);
const missing = [...new Set(selectors.filter(id => !idSet.has(id)))];
const navTargets = [...html.matchAll(/data-scroll="([^"]+)"/g)].map(match => match[1]);
const missingTargets = navTargets.filter(id => !idSet.has(id));

new vm.Script(app, { filename: 'app.js' });
if (duplicates.length || missing.length || missingTargets.length) {
  console.error({ duplicates, missingAppIds: missing, missingNavigationTargets: missingTargets });
  process.exit(1);
}
console.log('IZWI JAM static checks passed: JavaScript syntax, DOM selectors, and navigation targets.');
