# AGENTS.md – Koderegler & Sikkerhedsnet

Denne fil er grundloven for al AI-assisteret udvikling i dette projekt. Læs og følg disse regler ved **hver** opgave.

## 1. Arbejdsform (Små, sikre skridt)
- Omskriv **aldrig** hele appen på én gang. Lav små, afgrænsede og reversible ændringer.
- Hvis datamodeller, Firestore-collections eller brugerflows er uklare: **Stop og spørg** i stedet for at gætte.
- Efter enhver kodeændring **skal** du køre `npm run verify` og rette eventuelle fejl, før du melder opgaven færdig.

## 2. Arkitektur (3-lags opdeling)
Hold koden opdelt i tre klare lag for al ny eller refaktoreret kode:
- `src/domain/` – Ren forretningslogik (beregninger, validering, formatering). **Ingen** DOM-kald (`document`/`window`) og **ingen** direkte Firebase-imports.
- `src/data/` – Al kommunikation med Firestore og Firebase Auth.
- `src/ui/` – DOM-rendering, event listeners og UI-komponenter. Må **ikke** kalde Firestore direkte; skal gå gennem `src/data/`.

## 3. Typesikkerhed i Vanilla JS (JSDoc)
- Vi skriver ren Vanilla JS (ingen `.ts`-filer), men bruger TypeScript som statisk tjekker (`tsc -p jsconfig.json --noEmit`).
- Definér centrale Firestore-dokumenter og datamodeller med JSDoc `@typedef` (f.eks. i `src/types.js`).
- Alle eksporterede funktioner skal have JSDoc `@param` og `@returns`.

## 4. Firestore & Sikkerhed
- Aktivér `persistentLocalCache()` ved Firestore-initialisering, så appen starter hurtigt og tåler ustabilt Wi-Fi.
- **Undgå ubegrænsede `onSnapshot`-listeners** på hele collections. Brug `getDocs` med tydelige `where()`/`limit()`-filtre som standard.
- Når `onSnapshot` er nødvendig (f.eks. live samskrivning), **skal** den returnerede `unsubscribe()`-funktion altid kaldes, når visningen lukkes.
- Overhold mindste privilegiums princip i `firestore.rules`. Log aldrig persondata (PII) til konsollen.
- Beskyt mod menneskelige fejl: Brug soft-delete (f.eks. `archivedAt`) eller bekræftelsesdialog ved sletning af vigtige data.

## 5. UI & Design Tokens
- Brug CSS-variabler fra `src/styles/tokens.css` (`--color-*`, `--space-*`, `--radius-*`, `--font-*`).
- Undgå løse hex-koder og tilfældige pixel-værdier ("magic numbers") i nye CSS-regler.
- Sørg for tydelige loading-, fejl- og tom-tilstande samt god kontrast og tastaturnavigation.
