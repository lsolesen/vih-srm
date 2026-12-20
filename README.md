# SRM Ergometer Lab PWA (v9.13.0)

Browserbaseret laboratorie-PWA (Vanilla JS/CSS, 0 eksterne afhængigheder) til styring, kalibreringstjek og højpræcisions-dataopsamling på **SRM High Performance Ergometer** via Web Serial (`COM3`, 19200 baud).

## Højdepunkter i v9.13
- **Event-drevet Web Serial & Smart Brake Sync (`js/protocol.js`)**: Pakke-modtagelse uden timer-jitter og de-duplikering af bremsekommandoer (`0x23-0x25` sendes ved ændring + 900 ms watchdog-opfriskning), hvilket typisk løfter målehastigheden i ERG/Manuel til ~9-11 Hz og opretholder ~15-20 Hz i Turbo-mode (Sprint/Wingate/Fri).
- **O(1) Inkrementel Crash-Autosave (`js/storage.js`)**: Gemmer kun nye målinger i IndexedDB-chunks hvert 4. sekund (~8-15 KB pr. flush uanset testlængde).
- **Tidsvægtet Fysik & O(N) Glidende Vinduer (`js/metrics.js`)**: Trapez-integreret tidsvægtet gennemsnitseffekt, eksakte 1s/5s/6s rullende vinduer, Kuipers Wmax (MAP), Wingate Fatigue Index og trin-/blokoversigt inkl. stabil slutfase.
- **HiDPI / Retina Grafer & Tema-Cache (`js/charts.js`)**: Skalerer automatisk med `devicePixelRatio` i både almindelig visning og fuldskærms Rytter-skærm (`F`), med cachede CSS-temafarver og `requestAnimationFrame`-synkronisering.
- **Import & Protokoller (`js/workout.js`)**: Understøtter `.zwo`, `.erg`, `.mrc` og Intervals.icu tekstformat samt indbyggede kalibreringsskabeloner.

## Kørsel
- **GitHub Pages (HTTPS)** eller **lokalt** (`npx serve .` / `python3 -m http.server 8080`) i Chrome eller Edge.
