/**
 * @file Centrale JSDoc-datamodeller for SRM Ergometer Lab PWA & Firestore Sync.
 * Bruges af TypeScript (`tsc --noEmit` med `checkJs: true`) til usynlig typesikkerhed i ren Vanilla JS.
 */

/**
 * @typedef {'ERG' | 'MANUAL' | 'FREE' | 'PERF'} ErgometerMode
 */

/**
 * @typedef {'GENERAL' | 'STEP_SUBMAX' | 'STEP_MAX' | 'WORKOUT' | 'PEAK_6S' | 'WINGATE_30' | 'ALLOUT_5M'} TestProtocolType
 */

/**
 * @typedef {'OK' | 'ADVARSEL' | 'FEJL'} QcStatus
 */

/**
 * @typedef {'ok' | 'warn' | 'bad'} QcSeverity
 */

/**
 * Snapshot af cyklens kalibreringsværdier (passivt aflæst eller fra indstillinger).
 * @typedef {Object} CalibrationSnapshot
 * @property {number} labelSlopeHzNm - Mærkat-slope på kranken i Hz/Nm (typisk 20.82).
 * @property {number} wattScale - Skalafaktor for rå 0x13 watt (standard 1.0).
 * @property {number} cadenceDivisor - Divisor for rå 0x14 kadence (standard 32).
 * @property {number} storedZeroOffsetHz - Gemt Zero Offset i register 0x01 (Hz).
 * @property {number} liveZeroOffsetHz - Ubelastet Zero Offset i register 0x05 (Hz, 0 hvis belastet ved opstart).
 */

/**
 * Enkelt rådatapunkt opsamlet fra SRM-ergometeret (~4–15 Hz).
 * @typedef {Object} ErgometerSample
 * @property {number} timestamp_ms - Unix-tidsstempel i millisekunder.
 * @property {string} elapsed_s - Forløbet optagetid i sekunder (formateret med 2 decimaler).
 * @property {number | string} step_elapsed_s - Tid inde i aktuelt trin/sprint (sekunder, eller '' i fri kørsel).
 * @property {ErgometerMode} mode - Aktiv bremsetilstand på måletidspunktet.
 * @property {number | string} target_watts - Mål-effekt i ERG-mode (eller '' i ikke-ERG).
 * @property {number | string} [target_cadence] - Valgt Mål-RPM (eller '' hvis slået fra).
 * @property {number} watts - Målt effekt i Watt (1 Hz SRM krankmåling).
 * @property {number} watts_rolling - Glattet effekt på skærmen (1s, 3s eller 5s tidsvægtet gns.).
 * @property {number} w_per_kg - Relativ effekt i W/kg.
 * @property {number} cadence_est - Kadence i RPM.
 * @property {number | string} hr_bpm - Puls i BPM (fra BLE eller '', hvis frakoblet).
 * @property {number} raw_0x13_a - Rå watt-værdi fra SRM register 0x13[0..1].
 * @property {number} raw_0x13_b_flywheel - Rå svinghjulshastighed (F) fra SRM register 0x13[2..3].
 * @property {number} raw_0x14_a - Rå kadence*32 fra SRM register 0x14[0..1].
 * @property {number} brake_0x23 - Aktuel magnetbremse-kommando (0..4095) sendt på 0x23.
 * @property {boolean} comms_ok - True hvis seriel pakke og checksum var gyldig.
 * @property {number | string} stage - Trin- eller sprintnummer (1..N eller '').
 * @property {string} marker - Evt. tidsmarkør sat på dette sample (f.eks. 'M1@45.2s').
 * @property {QcSeverity} qc_severity - Kvalitetsvurdering af netop dette sample.
 * @property {string} qc_flags - Pipe-separerede QC-flag (f.eks. 'PACKET_MISS|ERG_DEVIATION').
 */

/**
 * Tidsmarkør / split sat under en aktiv kørsel (med tasten M).
 * @typedef {Object} TestMarker
 * @property {string} elapsed_s - Tidspunkt i sekunder siden start.
 * @property {string} label - Markørnavn (f.eks. 'M1@120.0s').
 * @property {number} watts - Aktuel effekt ved markøren.
 * @property {number | null} [splitAvgW] - Tidsvægtet gennemsnitseffekt (W) i intervallet frem til denne markør.
 * @property {number | string} stage - Aktuelt trin ved markøren.
 */

/**
 * 5s eller 1s tidsblok i en Wingate- eller 6s Peak-profil.
 * @typedef {Object} SprintTimeBin
 * @property {string} label - Interval-etiket (f.eks. '0–5s').
 * @property {number} startS - Starttid i sekunder.
 * @property {number} endS - Sluttid i sekunder.
 * @property {number} avgW - Gennemsnitseffekt i blokken (W).
 * @property {number} wkg - Relativ effekt i blokken (W/kg).
 * @property {number} maxW - Højeste 1s watt i blokken (W).
 * @property {number} avgCad - Gennemsnitskadence i blokken (RPM).
 */

/**
 * Opsummering for ét enkelt trin (Trappe/Workout) eller én enkelt sprint i en serie.
 * @typedef {Object} StageSummary
 * @property {number | string} stage - Trin- eller sprintnummer.
 * @property {ErgometerMode} mode - Tilstand på trinnet.
 * @property {number} targetW - Mål-watt (0 hvis manuel/fri/sprint).
 * @property {number} brake - Maksimal/fast bremseværdi på trinnet (0..4095).
 * @property {string} targetLabel - Visningsetiket (f.eks. '160 W' eller 'Fast bremse 2500').
 * @property {number} avgW - Tidsvægtet gennemsnitseffekt på hele trinnet (W).
 * @property {number} steadyW - Gennemsnitseffekt i trinnets stabile slutfase (sidste 55%, W).
 * @property {number} peakW - Højeste watt på trinnet (W).
 * @property {number} [peakWkg] - Højeste relativ effekt (W/kg).
 * @property {number} [meanWkg] - Gennemsnitlig relativ effekt (W/kg).
 * @property {number} [timeToPeakS] - Tid fra sprint-trigger til Peak Power (sekunder).
 * @property {number} best1sW - Bedste 1s rullende effekt (W).
 * @property {number} best6sW - Bedste 6s rullende effekt (W).
 * @property {number} avgCad - Tidsvægtet gennemsnitskadence (RPM).
 * @property {number} maxCad - Højeste kadence på trinnet (RPM).
 * @property {number} avgHr - Gennemsnitspuls i BPM (0 hvis ingen pulsdata).
 * @property {number} durationS - Reelt målt varighed af trinnet i sekunder.
 * @property {number} samples - Antal rå samples på trinnet.
 */

/**
 * Beregnet fysiologisk protokol-opsummering for en hel testgang.
 * @typedef {Object} ProtocolSummary
 * @property {TestProtocolType} testType - Testtype.
 * @property {number} athleteWeight - Ryttervægt i kg.
 * @property {number} totalKj - Samlet mekanisk arbejde i kilojoule (kJ).
 * @property {number} best1sW - Bedste 1-sekunds effekt (W).
 * @property {number} best5sW - Bedste 5-sekunders effekt (W).
 * @property {number} best6sW - Bedste 6-sekunders effekt (W).
 * @property {number} maxCadence - Maksimal kadence (RPM).
 * @property {number} meanWatts - Tidsvægtet gennemsnitseffekt (W).
 * @property {number} meanWkg - Tidsvægtet relativ effekt (W/kg).
 * @property {number} peakWatts - Absolut højeste effektmåling (W).
 * @property {number} peakWkg - Relativ spidseffekt (W/kg).
 * @property {number} timeToPeakS - Tid til Peak Power i sekunder.
 * @property {number} [wmax] - Kuipers Wmax / MAP ved Max-trappetest (W).
 * @property {number} [wmaxWkg] - Relativ Wmax (W/kg).
 * @property {number} [estVo2MaxMlKg] - Estimeret VO2max ud fra Wmax (mL/kg/min).
 * @property {number} [wingatePeak5s] - Højeste 5s snit i 30s Wingate (W).
 * @property {number} [wingateMin5s] - Laveste 5s snit i sidste halvdel af Wingate (W).
 * @property {number} [powerDropW] - Effektfald fra Peak 5s til Min 5s (W).
 * @property {number} [powerDropWkg] - Relativt effektfald (W/kg).
 * @property {number} [fatigueRateWs] - Udmattelseshastighed i W/s.
 * @property {number} [fatigueIndexPct] - Wingate Fatigue Index i procent (%).
 * @property {number} [firstHalfW] - Gennemsnit i 1. halvdel af 5-min All-Out (W).
 * @property {number} [secondHalfW] - Gennemsnit i 2. halvdel af 5-min All-Out (W).
 * @property {number} [splitDiffPct] - Pacing-forskel mellem 1. og 2. halvdel (%).
 * @property {SprintTimeBin[]} [timeBins] - Tidsblokke til Wingate/6s graf.
 * @property {StageSummary[]} stages - Liste over trin- eller sprint-opsummeringer.
 */

/**
 * Komplet lokal test-record (som gemt i IndexedDB og eksporteret til JSON/FIT).
 * @typedef {Object} LocalTestRecord
 * @property {number | null} [id] - Auto-increment nøgle i lokal IndexedDB.
 * @property {string} name - Navn på testgang / atlet.
 * @property {TestProtocolType} testType - Testprotokol.
 * @property {number} athleteWeight - Ryttervægt i kg.
 * @property {number} ftpWatts - Sat FTP i Watt på testtidspunktet.
 * @property {CalibrationSnapshot} calibration - Kalibreringsdata fra SRM.
 * @property {number} createdAt - Starttidspunkt (Unix ms).
 * @property {number} durationS - Samlet varighed i sekunder.
 * @property {number} avgWatts - Afrundet gennemsnitseffekt (W).
 * @property {number} peakWatts - Peak effekt (W).
 * @property {number} sampleCount - Antal opsamlede rå samples.
 * @property {TestMarker[]} markers - Tidsmarkører sat under kørslen.
 * @property {QcStatus} qcStatus - Overordnet QC-status ('OK' | 'ADVARSEL' | 'FEJL').
 * @property {number} qcWarnings - Antal advarselspakker under optagelsen.
 * @property {string[]} qcFlags - Unikke QC-flag observeret under testen.
 * @property {ProtocolSummary} summary - Fysiologisk opsummering.
 * @property {ErgometerSample[]} samples - Fuld rå tidsserie.
 */

/**
 * Firestore dokument-model for `schools/{schoolId}/ergometerTests/{testId}`.
 * Rå højfrekvente samples gemmes enten komprimeret i en subcollection (`sampleChunks`)
 * eller lokalt/Cloud Storage, så selve hoveddokumentet altid holder sig langt under Firestores 1 MB grænse
 * og kan hentes lynhurtigt i lærernes oversigter med `getDocs` + `where`-filtre.
 *
 * @typedef {Object} FirestoreTestDocument
 * @property {string} schoolId - Skolens/afdelingens ID (bruges i security rules multi-tenancy).
 * @property {string} createdByUid - Firebase Auth UID på læreren, der optog testen.
 * @property {string} teacherName - Visningsnavn på læreren.
 * @property {string} name - Navn på testgang / elev / atlet.
 * @property {string} [classGroup] - Hold eller klasse (f.eks. 'Idræt B - Vinter 2026') til filtrerede opslag.
 * @property {TestProtocolType} testType - Testprotokol.
 * @property {number} athleteWeightKg - Ryttervægt i kg (30..250).
 * @property {number} ftpWatts - Sat FTP i Watt.
 * @property {number} createdAtMs - Starttidspunkt i Unix ms (indekseret til sortering/dato-filtre).
 * @property {number} durationS - Testens varighed i sekunder.
 * @property {number} avgWatts - Tidsvægtet gennemsnitseffekt (W).
 * @property {number} peakWatts - Peak effekt (W).
 * @property {number} sampleCount - Antal datapunkter i råserien.
 * @property {QcStatus} qcStatus - Kvalitetskontrol-status.
 * @property {string[]} qcFlags - Liste af QC-flag.
 * @property {CalibrationSnapshot} calibration - SRM-kalibrering ved optagelse.
 * @property {ProtocolSummary} summary - Færdigberegnede nøgletal, trin og Wingate-blokke.
 * @property {TestMarker[]} markers - Markører og split-gennemsnit.
 * @property {number} schemaVersion - Skemaversion (startende ved 1).
 */

/**
 * Firestore brugerprofil for en lærer i `users/{uid}`.
 * @typedef {Object} FirestoreTeacherProfile
 * @property {string} uid - Firebase Auth UID.
 * @property {string} email - Lærerens arbejdsmail.
 * @property {string} displayName - Navn.
 * @property {string} schoolId - Tilknyttet skole/afdeling.
 * @property {'teacher' | 'admin'} role - Rolle i laboratoriet.
 */

/**
 * Konfiguration til trappetest-beregninger i `src/domain/`.
 * @typedef {Object} StepTestConfig
 * @property {number} startW - Startbelastning i Watt (f.eks. 100).
 * @property {number} incW - Stigning pr. trin i Watt (f.eks. 30).
 * @property {number} durS - Varighed pr. trin i sekunder (f.eks. 180).
 */

/**
 * Gemte laboratorie-indstillinger i localStorage (srm_settings_v8).
 * @typedef {Record<string, string | number | boolean>} LabSettings
 */

export {};
