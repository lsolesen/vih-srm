# AGENTS.md – AI-Grundlov & Arkitekturregler for SRM Ergometer Lab

Denne applikation er kritisk daglig infrastruktur for lærere og testledere. Alle AI-agenter og udviklere **SKAL** overholde nedenstående regler ved enhver ændring i kodebasen.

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

## 2. Usynlig Typesikkerhed (Ren Vanilla JS + JSDoc + `tsc --noEmit`)

- Vi skriver **ren Vanilla JavaScript (`.js`)** – opret **aldrig** `.ts`-filer.
- Alle eksporterede funktioner i `src/` skal have komplette JSDoc-annotationer (`@param`, `@returns`).
- Alle Firestore-dokumenter og centrale datamodeller skal defineres med `@typedef` i `src/types.js` og refereres via `@typedef {import('../types.js').ModelNavn} ModelNavn`.
- `npm run typecheck` (`tsc -p jsconfig.json --noEmit`) skal bestå med **0 fejl**.

---

## 3. Design Tokens (`src/styles/tokens.css`)

- Brug **altid** CSS custom properties fra `src/styles/tokens.css` (`--color-*`, `--space-*`, `--radius-*`, `--text-*`, `--shadow-*`).
- **FORBUDT:** Ingen rå hex-farvekoder (`#38bdf8`, `#1e293b` osv.) eller tilfældige "magic pixel numbers" i ny komponent-CSS eller inline styles. Dette sikrer, at både Dark/Light Mode og Lab/SRM-skins fungerer konsistent.

---

## 4. Firestore-disciplin & Offline-robusthed

- **Offline-first:** Firestore skal altid initialiseres via `src/data/firebaseClient.js` med `persistentLocalCache()`.
- **Ingen ubegrænsede listeners:** Brug **aldrig** `onSnapshot` uden filtre på hele collections. Brug `getDocs` med eksplicitte `where(...)`-filtre og `limit(...)` som standard til lister og historik.
- **Oprydning:** Hvis `onSnapshot` undtagelsesvist bruges på ét enkelt aktivt dokument, **skal** `unsubscribe()` altid gemmes og kaldes ved view-skift/unmount.
- **Dokumentstørrelse (< 1 MB):** Gem aldrig tusindvis af rå 15 Hz samples direkte som array på selve oversigtsdokumentet i `ergometerTests` – gem det beregnede `summary`, `calibration` og `markers` på hoveddokumentet (og evt. rå samples i chunked subcollection eller Cloud Storage/FIT).

---

## 5. Obligatorisk Verifikation før Afslutning (`npm run verify`)

Før en opgave eller PR betragtes som færdig, **SKAL** følgende køres og bestå uden fejl:

```bash
npm run verify
```

Dette kører i rækkefølge:
1. `npm run typecheck` (TypeScript JSDoc-kontrol)
2. `npm run lint` (Biome kodekvalitet & formatering)
3. `npm run audit:arch` (Fallow tjek for cirkulære imports, duplikering & arkitekturgrænser)
4. `npm run test` (Vitest unit-tests af `src/domain/`)

Ved ændringer i `firestore.rules` eller UI-flows køres desuden `npm run test:rules` og `npm run test:e2e`. Intet deployes til GitHub Pages, før `.github/workflows/deploy.yml` er grøn!
