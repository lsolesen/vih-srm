# SRM Ergometer Lab PWA (v9.15.0)

Browserbaseret laboratorie-PWA (Vanilla JS/CSS, 0 eksterne afhængigheder) til styring, kalibreringstjek og højpræcisions-dataopsamling på **SRM High Performance Ergometer** via Web Serial (`COM3`, 19200 baud).

## Højdepunkter i v9.15
- **Binær `.FIT` Eksport (FIT Protocol 2.0) & Struktureret `.JSON` (`js/export.js`)**: Erstatter legacy TCX med native binær `.FIT`-eksport (inkl. CRC-16, automatiske Laps pr. trin/markør og Developer Fields til millisekund `elapsed_s`, `target_power`, `brake_0x23`, `flywheel_0x13b`, `srm_slope` og `zero_offset`) samt struktureret enkelt-test `.JSON` (`srm-ergometer-lab-test/v1`) og `.CSV`.
- **Event-drevet Web Serial & Smart Brake Sync (`js/protocol.js`)**: Pakke-modtagelse uden timer-jitter og de-duplikering af bremsekommandoer (`0x23-0x25` sendes ved ændring + 900 ms watchdog-opfriskning).
- **O(1) Inkrementel Crash-Autosave (`js/storage.js`)**: Gemmer kun nye målinger i IndexedDB-chunks hvert 4. sekund.
- **Tidsvægtet Fysik & O(N) Glidende Vinduer (`js/metrics.js`)**: Trapez-integreret tidsvægtet gennemsnitseffekt, eksakte 1s/5s/6s rullende vinduer, Kuipers Wmax (MAP), Wingate Fatigue Index og trin-/blokoversigt inkl. stabil slutfase.
- **HiDPI / Retina Grafer & Tema-Cache (`js/charts.js`)**: Skalerer automatisk med `devicePixelRatio` i både almindelig visning og fuldskærms Rytter-skærm (`F`).
