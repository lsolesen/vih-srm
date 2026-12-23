# SRM Ergometer Lab PWA (v9.24.0)

Browserbaseret laboratorie-PWA (Vanilla JS/CSS, 0 eksterne afhængigheder) til styring, kalibreringstjek og højpræcisions-dataopsamling på **SRM High Performance Ergometer** via Web Serial (`COM3`, 19200 baud).

## Højdepunkter i v9.24.0
- **Ro-bånd (ERG Deadband %) & Forsinkelsesfri Stand/Cadence-regulering**: Indstilleligt ERG Ro-bånd i `%` (standard `±5 %` i Fri ERG, valgbart `±3 % .. ±8 %`), hvor magnetbremsen låses helt roligt uden unødig mikro-jagt.
- **Hurtig Spin-up & Kadenceskift uden +150 W overshoot**: Svinghjuls-feedforward regner med live ufiltreret svinghjulsfart under acceleration, spin-up-loftet dækker nu op til `80 RPM` / `20s`, og ved stående tråd eller kadenceløft fryses `ergITrim` tæt på det lærte leje med 3 sekunders re-lås, så forsinket under-/overshoot undgås.
- **Tydeligt Mål-bånd på Live-grafen i Dark & Light Mode**: Dobbelt-kontrasteret grønt målbånd med stiplede øvre/nedre grænselinjer, glødende centerlinje og badge (`Mål 170 W (±5%)`), der matcher det valgte ERG Ro-bånd 1:1.
- **Passivt Zero-Offset Tjek kun i friktionsfri hvile**: Register `0x05` aflæses kun som gyldigt Zero-Offset når kranken og svinghjulet står stille (eller opdateres automatisk når pedalerne er ubelastede), så pedaltryk ved tilslutning ikke giver falske `ZERO_OFFSET_DRIFT`-advarsler.
