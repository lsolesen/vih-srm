# SRM Ergometer Lab PWA (v9.26.1 – AI & Test Harness Edition)

Browserbaseret laboratorie-PWA (Vanilla JS + HTML + Firestore-ready) til styring, kalibreringstjek og højpræcisions-dataopsamling på **SRM High Performance Ergometer** via Web Serial (`COM3`, 19200 baud).

## 5-Lags AI & Test Harness (v9.26.1)
- **Lag 1 – Vite & Samlet Kvalitetskommando (`package.json` + `vite.config.js`)**: `npm run verify` kører JSDoc/TypeScript-tjek, Biome lint, Fallow arkitektur-audit og Vitest unit-tests i ét hug. Eksisterende views i `js/` og `css/` kopieres intakt med over i `dist/` (Strangler Fig-migrering uden nedetid).
- **Lag 2 – Usynlig Typesikkerhed (`jsconfig.json` + `src/types.js`)**: Ren Vanilla JS kontrolleret med `tsc --noEmit` (`checkJs: true`) og fulde JSDoc `@typedef`-kontrakter for både SRM-telemetri og Firestore-dokumenter.
- **Lag 3 – Kodekvalitet & 3-Lags Grænser (`biome.json` + `.fallowrc.json`)**: Tydelig opdeling i `src/domain/` (ren fysik/fysiologi), `src/data/` (Firestore med `persistentLocalCache()` og filtrerede `getDocs`-queries) og `src/ui/` (DOM med CSS-tokens).
- **Lag 4 – Design Tokens (`src/styles/tokens.css`)**: Alle farver, spacing, border-radius, skygger og typografi udtrukket til CSS custom properties på tværs af Dark/Light og Lab/SRM-skins.
- **Lag 5 – Test-Harness & CI/CD Deploy Gate (`Vitest` + `Firebase Emulator` + `Playwright` + `.github/workflows/deploy.yml`)**: Blokerer automatisk deploy til GitHub Pages, hvis typecheck, lint, arkitekturgrænser, unit-tests, `firestore.rules`-sikkerhedstests eller Playwright smoke-test fejler.
