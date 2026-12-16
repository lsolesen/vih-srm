# SRM Ergometer Lab (PWA)

Modulær, offline-kompatibel Progressive Web App (Vanilla HTML, CSS og JS – nul build-step) til styring og testoptagelse på **SRM High Performance Ergometer** via **Web Serial API** (`COM3`, `19200 baud`).

## Filstruktur
- `index.html` – Semantisk HTML-struktur og PWA-metadata
- `manifest.webmanifest` – PWA-manifest med relative stier til GitHub Pages
- `sw.js` – Offline-first Service Worker (stale-while-revalidate caching)
- `.nojekyll` – Sikrer ren statisk hosting på GitHub Pages
- `css/styles.css` – Alle UI-, fuldskærms- og `@media print`-rapportstyles
- `js/utils.js` – Hjælpefunktioner og global fejlfangst
- `js/audio.js` – Web Audio API lyd-cues (nedtælling og trinskift)
- `js/storage.js` – `IndexedDB` testarkiv, 4-sekunders crash-kladder og `localStorage` indstillinger
- `js/metrics.js` – Beregning af Kuipers $W_{\text{max}}$ (MAP), 30s Wingate, 6s Peak Power og 5-min All-Out
- `js/charts.js` – Live Canvas-graf, måltolerance-indikator og grafisk trappeprofil
- `js/export.js` – Eksport til `.csv`, Garmin `.tcx`, A4 PDF/Print-rapport og fuld `.json` database-backup
- `js/protocol.js` – Binær SRM seriel protokol (`9-byte TX / 10-byte RX`), blød ERG-bremseregulering, ~15 Hz Sprint Turbo-polling, passivt Zero-Offset QC-tjek og Simulator
- `js/app.js` – Hovedlogik, testprotokoller, tastaturgenveje og PWA-installation
- `icons/` – App-ikoner i SVG og PNG (`64x64`, `192x192`, `512x512`, `maskable`)

## Sådan lægger du den på GitHub Pages
1. Opret et nyt repository på GitHub og upload alle filer og mapper fra denne ZIP-fil til roden af repositoriet.
2. Gå til **Settings → Pages** på GitHub, vælg **Deploy from a branch** (`main` / `/ (root)`) og klik **Save**.
3. Åbn din nye `https://<brugernavn>.github.io/<repo-navn>/`-adresse i **Google Chrome** eller **Microsoft Edge** på laboratorie-PC'en, og klik på **⬇ Installer App** i topbaren for at installere den som offline skrivebords-app.
