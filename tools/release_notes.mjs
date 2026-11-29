// Imprime a secção "## X.Y.Z" do CHANGELOG.md (sem o título), para a descrição da release.
// node tools/release_notes.mjs 0.17.1      → notas dessa versão
// node tools/release_notes.mjs --versions  → lista das versões no CHANGELOG
import { readFileSync } from 'node:fs';

const text = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const sections = new Map();
let cur = null;
for (const line of text.split('\n')) {
  const m = /^## (\d+\.\d+\.\d+)\s*$/.exec(line);
  if (m) { cur = m[1]; sections.set(cur, []); continue; }
  if (cur) sections.get(cur).push(line);
}
const arg = process.argv[2];
if (arg === '--versions') console.log([...sections.keys()].join('\n'));
else if (sections.has(arg)) console.log(sections.get(arg).join('\n').trim());
else { console.error(`CHANGELOG.md has no section for ${arg}`); process.exit(1); }
