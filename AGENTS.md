# AGENTS.md – AI-Grundlov & Arkitekturregler for SRM Ergometer Lab

Denne applikation er kritisk daglig infrastruktur for lærere og testledere. Alle AI-agenter og udviklere **SKAL** overholde nedenstående regler ved enhver ændring i kodebasen.

---

## 0. Entry-Point- & Modul-kort (Slå direkte op her!)

Læs kun de relevante moduler for din opgave – skan aldrig hele repoet eller `node_modules/` / `dist/`:

- **`src/types.js`** – Centrale `@typedef`-kontrakter (`ErgometerSample`, `ProtocolSummary`, `LocalTestRecord`, `FirestoreTestDocument`).
- **`src/domain/`** *(Ren logik, 0 DOM/Firebase)*:
  - `ergPhysics.js` – 25-punkts SRM-bremsemodel, feedforward-inversion, Rohloff 14-gear, ERG ro-bånd.
  - `physiologyMetrics.js` – Kuipers Wmax, Wingate Fatigue Index, trapez-energi, SRM binær frame/checksum.
  - `workoutParser.js` – Parsere for Intervals.icu tekst, `.zwo`, `.erg`, `.mrc` og kalibrerings-presets.
  - `fitEncoder.js` – Binær Garmin FIT CRC-16, lap-segmenter, CSV-serialisering.
- **`src/data/`** *(Firebase Auth, Firestore & cache)*:
  - `firebaseClient.js` – Initialisering af Firebase med offline-first `persistentLocalCache()`.
  - `authService.js` – Lærer-login/logout og `subscribeTeacherAuth` (altid med `unsubscribe()`).
  - `testRepository.js` – Filtrerede `getDocs`-opslag (`where` + `limit`) og chunked `sampleChunks`-gemning.
- **`src/ui/`** *(DOM & Sky-UI med tokens.css)*:
  - `cloudArchivePanel.js` – Sky-arkiv panel & lærerlogin under Tests-fanen.
  - `cloudSyncBadge.js` – Synkroniseringsstatus-badge.
- **`src/index.js`** – ES-modul indgangspunkt der eksponerer `window.SRM.harness` og booter Sky-UI.
- **`src/styles/tokens.css`** – Single Source of Truth for farver, spacing, radius, skygger og typografi.
- **`js/` (Legacy IIFE-moduler under udfasning til `src/`)**:
  - `utils.js`, `audio.js`, `ble_hr.js`, `storage.js`, `metrics.js`, `workout.js`, `charts.js`, `export.js`, `protocol.js`, `pwa.js`, `app.js`.
  - **VIGTIG ADVARSEL OM OVERGANGSFASEN:** Ved ændringer i forretningslogik (fysik, fysiologi, parser, eksport) må du **aldrig** kun rette i `src/domain/` uden at sikre, at `js/` faktisk kalder funktionen via `window.SRM.harness` (ingen ny duplikering).
- **`scripts/check-invariants.mjs`** – Maskinelt tjek af DOM-ID'er mod `index.html`, Design Tokens, versionssync og 600-linjers grænsen.

---

## 1. Streng 3-Lags Arkitektur (`src/domain` / `src/data` / `src/ui`)

Al ny og refaktoreret kode placeres i ES-moduler under `src/` med skarp ansvarsfordeling (håndhævet af `.fallowrc.json` og code review):

1. **`src/domain/` (Ren forretnings- og fysiklogik)**
   - Indeholder fysiske modeller (25-punkts SRM bremsemodel, Rohloff-udveksling), fysiologiske formler (Kuipers Wmax, Wingate Fatigue Index, trapez-energi), protokol-parsere og binære SRM/FIT-beregninger.
   - **FORBUDT i `src/domain/`:** Ingen `document`, `window`, `localStorage`, `navigator` eller `firebase/*` imports. Alt skal kunne testes direkte i Node med Vitest på få millisekunder.
2. **`src/data/` (Data, Persistens, IndexedDB & Firebase/Firestore)**
   - Al kommunikation med Firebase Auth, Cloud Firestore (`persistentLocalCache()`) og lokal IndexedDB.
   - **FORBUDT i `src/data/`:** Ingen direkte DOM-manipulation.
3. **`src/ui/` (DOM, Canvas-grafer, Event-handlers & Komponenter)**
   - Visning, brugerinteraktion og graf-rendering.
   - **FORBUDT i `src/ui/`:** Må **ALDRIG** importere direkte fra `firebase/*`. Gå altid gennem repository-funktioner i `src/data/`.

*(Bemærkning om eksisterende IIFE-filer i `js/`)*: Eksisterende produktionsmoduler i `js/` må **ikke** omskrives i ét stort bang. Ved fejlrettelser eller nye features flyttes ren logik gradvist ind i `src/domain/` med tilhørende Vitest-tests og eksponeres via `src/index.js` (`window.SRM.harness`), så eksisterende views forbliver 100% funktionsdygtige under migreringen.

---

## 2. Filstørrelse & Modularitet (600-linjers reglen)

- **Maksimum 600 linjer pr. fil i `src/`** (håndhæves maskinelt af `npm run check:invariants`).
- Lad aldrig nye eller refaktorerede moduler vokse over 600 linjer; udtræk et fokuseret under-modul med én klar opgave og tydelige JSDoc-typer.

---

## 3. Usynlig Typesikkerhed (Ren Vanilla JS + JSDoc + `tsc --noEmit`)

- Vi skriver **ren Vanilla JavaScript (`.js`)** – opret **aldrig** `.ts`-filer.
- Alle eksporterede funktioner i `src/` skal have komplette JSDoc-annotationer (`@param`, `@returns`).
- Alle Firestore-dokumenter og centrale datamodeller skal defineres med `@typedef` i `src/types.js` og refereres via `@typedef {import('../types.js').ModelNavn} ModelNavn`.
- `npm run typecheck` (`tsc -p jsconfig.json --noEmit`) skal bestå med **0 fejl**.

---

## 4. Design Tokens (`src/styles/tokens.css`)

- Brug **altid** CSS custom properties fra `src/styles/tokens.css` (`--color-*`, `--space-*`, `--radius-*`, `--text-*`, `--shadow-*`).
- **FORBUDT:** Ingen rå hex-farvekoder (`#38bdf8`, `#1e293b` osv.) eller tilfældige "magic pixel numbers" i `src/ui/` eller ny komponent-CSS (håndhæves af `npm run check:invariants`). Dette sikrer, at både Dark/Light Mode og Lab/SRM-skins fungerer konsistent.

---

## 5. Firestore-disciplin & Offline-robusthed

- **Offline-first:** Firestore skal altid initialiseres via `src/data/firebaseClient.js` med `persistentLocalCache()`.
- **Ingen ubegrænsede listeners:** Brug **aldrig** `onSnapshot` uden filtre på hele collections. Brug `getDocs` med eksplicitte `where(...)`-filtre og `limit(...)` som standard til lister og historik.
- **Oprydning:** Hvis `onSnapshot` undtagelsesvist bruges på ét enkelt aktivt dokument, **skal** `unsubscribe()` altid gemmes og kaldes ved view-skift/unmount.
- **Dokumentstørrelse (< 1 MB):** Gem aldrig tusindvis af rå 15 Hz samples direkte som array på selve oversigtsdokumentet i `ergometerTests` – gem det beregnede `summary`, `calibration` og `markers` på hoveddokumentet (og evt. rå samples i chunked subcollection eller Cloud Storage/FIT).

---

## 6. Obligatorisk Verifikation før Afslutning (`npm run verify`)

Før en opgave eller PR betragtes som færdig, **SKAL** følgende køres og bestå uden fejl:

```bash
npm run lint:fix && npm run verify
```

`npm run verify` kører i rækkefølge:
1. `npm run typecheck` (TypeScript JSDoc-kontrol)
2. `npm run lint` (Biome kodekvalitet & formatering)
3. `npm run audit:arch` (Fallow tjek for cirkulære imports, duplikering & arkitekturgrænser)
4. `npm run check:invariants` (DOM-ID-kontrakt mod `index.html`, Design Tokens, versionssync & 600-linjers regel)
5. `npm run test` (Vitest unit-tests af `src/domain/`)

Ved ændringer i `firestore.rules` eller UI-flows køres desuden `npm run test:rules` og `npm run test:e2e`. Intet deployes til GitHub Pages, før `.github/workflows/deploy.yml` er grøn!
