# Vanilla JS + Firestore AI Harness (Drop-in Pakke)

Denne pakke giver dig et hurtigt, ensartet sikkerhedsnet (harness) til dine AI-byggede Vanilla JS + HTML + Firestore webapps.

## Sådan tager du den i brug i en eksisterende app (3 trin)

1. **Pak ZIP-filen ud** direkte i rodmappen på din app.
2. **Kør setup-scriptet** i terminalen:
   ```bash
   node setup-harness.mjs
   ```
   *(Scriptet opdaterer din `package.json` sikkert uden at overskrive eksisterende scripts, og opretter en `package.json`, hvis der ikke findes én i forvejen.)*
3. **Installér dev-værktøjerne** (kun én gang pr. app):
   ```bash
   npm install -D typescript @biomejs/biome fallow vitest
   ```

## Daglig brug

Kør hele dit sikkerhedsnet med én kommando:
```bash
npm run verify
```

Enkeltkommandoer:
- `npm run typecheck` – Tjekker JSDoc-typer og stavefejl i JS uden at kræve TypeScript-filer.
- `npm run lint` – Tjekker kodekvalitet og formatering med Biome (`npm run lint:fix` retter automatisk).
- `npm run audit` – Finder død kode, ubrugte eksports og duplikering med Fallow.
- `npm test` – Kører unit-tests med Vitest.
