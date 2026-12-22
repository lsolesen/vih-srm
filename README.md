# SRM Ergometer Lab PWA (v9.21.0)

Browserbaseret laboratorie-PWA (Vanilla JS/CSS, 0 eksterne afhængigheder) til styring, kalibreringstjek og højpræcisions-dataopsamling på **SRM High Performance Ergometer** via Web Serial (`COM3`, 19200 baud).

## Højdepunkter i v9.21.0
- **Widescreen PC Split-Cockpit (0 scroll på brede skærme)**: På skærme `>= 1180px` vises Live Graf, Trappe/Protokol, Sprint-analyse og QC i en sticky hovedkolonne (~62 %), mens Styring og Optagelse ligger samlet i en sidekolonne (~38 %) med 1-klik skift mellem **Venstre ⇄ Højre** placering.
- **25-Punkts Tvær-Gears Fysikmodel (Gear 9–14)**: Kalibreret på 25 steady-state plateauer (72–350 W, `F = 6.789..14.168`), inkl. mekanisk svinghjuls-egenmodstand og magnetbremsens dødbånd (`B_dead ≈ 423`), RMSE ~4,4 W.
- **Opdelt ERG-Arkitektur (`FREE_ERG` vs. `STEP_PROTOCOL`)**: Fælles fysikkerne med kalibreret svinghjulsinerti, tovejs I-frysning ved hurtig kadenceændring og bremsegulv `480`, men særskilt rolig Fri ERG-profil (beskyttet mod kortvarigt stående tråd) og skarp Trappe/Protokol-profil (direkte 2s step-feedforward ved trinskift uden overshoot + 20s QC opstarts-grace).
- **Rohloff-Gear & Dynamisk Manuel Bremse i alle tilstande**: Kontinuerlig `F/RPM`-detektion i ERG, Manuel, Fri og Sprint forankret på `Gear 12 = 132,25` (konfigurerbar i Indstillinger), samt live gear-badge og dynamiske watt-estimater på *Manuel bremse*.
- **6s Peak & 30s Wingate Før-/Efter-buffer & Interaktiv Sammenligning**: Viser `-0,8s` indrulning på grafen, optager `+1,5s` efter-buffer til SRM'ens 1 Hz slutpakke, ekskluderer før-bremse trigger-pakken fra 6s/30s snit, skifter automatisk hovedkortet til **Rå 1s live-watt** under aktiv sprint, viser klik-faner til **Sprint #1 / #2 / Overlay** samt **Forrige/Næste & 2-test sammenligning** under *Tests*.
