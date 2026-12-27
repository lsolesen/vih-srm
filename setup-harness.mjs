#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const pkgPath = path.resolve(process.cwd(), 'package.json');

const harnessScripts = {
  typecheck: 'tsc -p jsconfig.json --noEmit',
  lint: 'biome check .',
  'lint:fix': 'biome check --write .',
  audit: 'fallow audit',
  test: 'vitest run',
  verify: 'npm run typecheck && npm run lint && npm run audit && npm test',
};

let pkg;
let createdNew = false;

if (fs.existsSync(pkgPath)) {
  const raw = fs.readFileSync(pkgPath, 'utf8');
  pkg = JSON.parse(raw);
} else {
  createdNew = true;
  pkg = {
    name: path.basename(process.cwd()).toLowerCase().replace(/[^a-z0-9-_]/g, '-'),
    version: '0.1.0',
    private: true,
    type: 'module',
    scripts: {},
  };
}

if (!pkg.scripts || typeof pkg.scripts !== 'object') {
  pkg.scripts = {};
}

const added = [];
const skipped = [];

for (const [key, cmd] of Object.entries(harnessScripts)) {
  if (pkg.scripts[key]) {
    skipped.push({ key, existing: pkg.scripts[key], suggested: cmd });
  } else {
    pkg.scripts[key] = cmd;
    added.push(key);
  }
}

fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');

console.log('\n✅ Harness setup færdig!\n');
if (createdNew) {
  console.log('• Oprettede en ny package.json');
} else {
  console.log('• Opdaterede din eksisterende package.json');
}

if (added.length > 0) {
  console.log(`• Tilføjede scripts: ${added.join(', ')}`);
}

if (skipped.length > 0) {
  console.log('\n⚠️  Følgende scripts fandtes allerede og blev IKKE overskrevet:');
  for (const item of skipped) {
    console.log(`   - "${item.key}": har "${item.existing}" (foreslået: "${item.suggested}")`);
  }
}

console.log('\nNæste skridt:');
console.log('  1. Kør: npm install -D typescript @biomejs/biome fallow vitest');
console.log('  2. Kør: npm run verify');
console.log('  3. Bed din AI-kodeagent om altid at følge AGENTS.md\n');
