#!/usr/bin/env node
/**
 * @file Maskinelle arkitektur- og invariant-tjek for SRM Ergometer Lab.
 * Kører som en del af `npm run verify` for at fange AI-fejl i DOM-ID'er,
 * Design Tokens, versionssynkronisering og filstørrelse (600-linjers reglen).
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

/**
 * Kendte dynamisk oprettede eller legacy-beskyttede DOM-ID'er, der ikke står statisk i index.html.
 * Fjern legacy `exportLive*` når `js/app.js` migreres i Fase 4.
 */
const ALLOWED_DYNAMIC_OR_LEGACY_DOM_IDS = new Set([
  'schoolCloudArchiveBox',
  'exportLiveFitBtn',
  'exportLiveJsonBtn',
  'exportLiveCsvBtn',
]);

const MAX_SRC_FILE_LINES = 600;

/**
 * Indsamler filer rekursivt med givet filendelse.
 * @param {string} dirRel
 * @param {string} ext
 * @returns {string[]}
 */
function collectFiles(dirRel, ext) {
  const startDir = path.join(ROOT, dirRel);
  if (!fs.existsSync(startDir)) return [];
  /** @type {string[]} */
  const result = [];
  /** @param {string} dir */
  function walk(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.name.endsWith(ext)) {
        result.push(full);
      }
    }
  }
  walk(startDir);
  return result;
}

/** @type {string[]} */
const errors = [];

// 1. DOM-ID kontrakt mod index.html
const indexHtmlPath = path.join(ROOT, 'index.html');
const indexHtml = fs.readFileSync(indexHtmlPath, 'utf8');
const htmlIds = new Set([...indexHtml.matchAll(/\bid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]));

for (const jsFile of [...collectFiles('src', '.js'), ...collectFiles('js', '.js')]) {
  const content = fs.readFileSync(jsFile, 'utf8');
  const rel = path.relative(ROOT, jsFile);
  for (const m of content.matchAll(
    /(?:\bel|document\.getElementById)\(\s*["']([a-zA-Z0-9_-]+)["']\s*\)/g
  )) {
    const domId = m[1];
    if (!htmlIds.has(domId) && !ALLOWED_DYNAMIC_OR_LEGACY_DOM_IDS.has(domId)) {
      errors.push(`[DOM-ID] ${rel} refererer til '#${domId}', som ikke findes i index.html.`);
    }
  }
}

// 2. Design Tokens: Ingen rå #hex-farver i src/ui/ eller src/styles/ (undtagen tokens.css)
for (const uiFile of collectFiles('src/ui', '.js')) {
  const content = fs.readFileSync(uiFile, 'utf8');
  const rel = path.relative(ROOT, uiFile);
  const lines = content.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(\/\*|\*|\/\/)/.test(line)) continue;
    const hexMatch = line.match(/#[0-9a-fA-F]{3,8}\b/);
    if (hexMatch) {
      errors.push(
        `[Design Token] ${rel}:${i + 1} indeholder rå hex-farve (${hexMatch[0]}). Brug CSS custom properties fra src/styles/tokens.css.`
      );
    }
  }
}

for (const cssFile of collectFiles('src/styles', '.css')) {
  const rel = path.relative(ROOT, cssFile);
  if (rel.replace(/\\/g, '/') === 'src/styles/tokens.css') continue;
  const lines = fs.readFileSync(cssFile, 'utf8').split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const hexMatch = lines[i].match(/#[0-9a-fA-F]{3,8}\b/);
    if (hexMatch) {
      errors.push(
        `[Design Token] ${rel}:${i + 1} indeholder rå hex-farve (${hexMatch[0]}). Brug variabler fra src/styles/tokens.css.`
      );
    }
  }
}

// 3. Versions-synkronisering med package.json
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const expectedVersion = String(pkg.version || '').trim();
const swContent = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');

const swVerMatch = swContent.match(/const\s+APP_VERSION\s*=\s*['"]([^'"]+)['"]/);
if (!swVerMatch || swVerMatch[1] !== expectedVersion) {
  errors.push(
    `[Version] sw.js APP_VERSION (${swVerMatch?.[1] || 'mangler'}) matcher ikke package.json (${expectedVersion}).`
  );
}
if (!swContent.includes('/* __VITE_BUNDLE_ASSETS__ */')) {
  errors.push('[PWA] sw.js mangler markøren /* __VITE_BUNDLE_ASSETS__ */ til Vite-bundlen.');
}

const versionChecks = [
  { file: 'index.html', pattern: /id="appVersionText">v([^<]+)</ },
  { file: 'src/ui/appBoot.js', pattern: /appVersion:\s*['"]([^'"]+)['"]/ },
  { file: 'src/ui/pwaBridge.js', pattern: /CURRENT_VERSION\s*=.*\|\|\s*['"]([^'"]+)['"]/ },
];

for (const check of versionChecks) {
  const fullPath = path.join(ROOT, check.file);
  if (!fs.existsSync(fullPath)) continue;
  const txt = fs.readFileSync(fullPath, 'utf8');
  const m = txt.match(check.pattern);
  if (!m || m[1] !== expectedVersion) {
    errors.push(
      `[Version] ${check.file} version (${m?.[1] || 'mangler'}) matcher ikke package.json (${expectedVersion}).`
    );
  }
}

// 4. 600-linjers regel for alle filer i src/
for (const srcFile of [...collectFiles('src', '.js'), ...collectFiles('src', '.css')]) {
  const lineCount = fs.readFileSync(srcFile, 'utf8').split(/\r?\n/).length;
  if (lineCount > MAX_SRC_FILE_LINES) {
    const rel = path.relative(ROOT, srcFile);
    errors.push(
      `[Filstørrelse] ${rel} er på ${lineCount} linjer (maks ${MAX_SRC_FILE_LINES} linjer i src/). Opdel i fokuserede under-moduler.`
    );
  }
}

if (errors.length > 0) {
  console.error(`\n❌ Invariant-tjek fejlede med ${errors.length} fejl:\n`);
  for (const err of errors) {
    console.error(`  • ${err}`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `✅ Invariant-tjek OK (${htmlIds.size} DOM-ID'er verificeret, tokens rene, version v${expectedVersion}, alle src/-filer <= ${MAX_SRC_FILE_LINES} linjer).`
);
