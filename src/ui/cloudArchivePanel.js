/**
 * @file Lærernes Sky-arkiv UI (Hold-filtrering, Login & Automatisk synkronisering).
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM + tokens.css variabler. Ingen direkte `firebase/*` imports!
 */

import { signInTeacher, signOutTeacher, subscribeTeacherAuth } from '../data/authService.js';
import { fetchSchoolTestsFiltered, saveFullTestToSchoolCloud } from '../data/testRepository.js';

/** @typedef {import('../types.js').FirestoreTeacherProfile} FirestoreTeacherProfile */

/** @type {FirestoreTeacherProfile | null} */
let activeTeacher = null;
/** @type {(() => void) | null} */
let authUnsubscribe = null;

/**
 * Sikrer sikker tekst-escaping til HTML-udskrift.
 * @param {string} str
 * @returns {string}
 */
function esc(str) {
  return String(str || '').replace(/[&<>"']/g, (c) => {
    const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    return map[c] || c;
  });
}

/**
 * Initialiserer Lærer-status, Hold-input i optagekortet og Sky-arkiv panelet under "Tests"-visningen.
 * @param {{ getDefaultSchoolId?: () => string }} [opts]
 * @returns {() => void} Cleanup-funktion der afmelder auth-listener.
 */
export function initTeacherCloudUI(opts = {}) {
  if (authUnsubscribe) authUnsubscribe();
  const getSchool = opts.getDefaultSchoolId || (() => 'vih-lab');

  // Tilføj valgfrit Hold/Klasse-felt under Navn på testgang i optagelseskortet (hvis ikke allerede til stede)
  const nameInput = document.getElementById('testNameInput');
  if (nameInput?.parentElement && !document.getElementById('classGroupInput')) {
    const grpWrap = document.createElement('div');
    grpWrap.className = 'field';
    grpWrap.style.marginBottom = 'var(--space-2)';
    grpWrap.innerHTML = `
      <label for="classGroupInput">Hold / Klasse (valgfri – til Sky-arkiv)</label>
      <input id="classGroupInput" class="wide" type="text" placeholder="F.eks. Idræt B - Vinter 2026" />
    `;
    nameInput.parentElement.insertAdjacentElement('afterend', grpWrap);
  }

  const testsView = document.getElementById('viewTests');
  if (!testsView) return () => {};

  const existing = document.getElementById('schoolCloudArchiveBox');
  if (existing) existing.remove();

  const panel = document.createElement('details');
  panel.id = 'schoolCloudArchiveBox';
  panel.style.marginBottom = 'var(--space-3)';
  panel.style.padding = 'var(--space-3)';
  panel.style.background = 'var(--color-card-sunken)';
  panel.style.border = '1px solid var(--color-border)';
  panel.style.borderRadius = 'var(--radius-md)';

  panel.innerHTML = `
    <summary style="cursor:pointer; font-weight:700; color:var(--color-watt); display:flex; justify-content:space-between; align-items:center;">
      <span>☁ Skolens Sky-arkiv (Firestore – delte lærertests)</span>
      <span id="cloudAuthBadge" style="font-size:var(--text-xs); color:var(--color-text-muted);">Lokal tilstand</span>
    </summary>
    <div style="margin-top:var(--space-3); display:flex; flex-wrap:wrap; gap:var(--space-2); align-items:center; justify-content:space-between;">
      <div id="cloudLoginRow" style="display:flex; flex-wrap:wrap; gap:var(--space-2); align-items:center;">
        <input id="cloudEmailInp" type="email" placeholder="Lærer e-mail" style="padding:var(--space-1) var(--space-2); font-size:var(--text-sm);" />
        <input id="cloudPassInp" type="password" placeholder="Adgangskode" style="padding:var(--space-1) var(--space-2); font-size:var(--text-sm);" />
        <button id="cloudLoginBtn" type="button" class="btn-primary" style="padding:var(--space-1) var(--space-3); font-size:var(--text-sm);">Log ind</button>
      </div>
      <div id="cloudFilterRow" style="display:none; flex-wrap:wrap; gap:var(--space-2); align-items:center;">
        <input id="cloudClassFilter" type="text" placeholder="Filtrér hold (f.eks. Idræt B)" style="padding:var(--space-1) var(--space-2); font-size:var(--text-sm);" />
        <select id="cloudTypeFilter" style="padding:var(--space-1) var(--space-2); font-size:var(--text-sm);">
          <option value="">Alle testtyper</option>
          <option value="STEP_SUBMAX">Submax-trappe</option>
          <option value="STEP_MAX">Max-trappe (Wmax)</option>
          <option value="WINGATE_30">30s Wingate</option>
          <option value="PEAK_6S">6s Peak Power</option>
          <option value="ALLOUT_5M">5-min All-Out</option>
        </select>
        <button id="cloudFetchBtn" type="button" class="btn-primary" style="padding:var(--space-1) var(--space-3); font-size:var(--text-sm);">Hent fra sky</button>
        <button id="cloudLogoutBtn" type="button" style="padding:var(--space-1) var(--space-2); font-size:var(--text-xs);">Log ud</button>
      </div>
    </div>
    <div id="cloudResultsWrap" style="margin-top:var(--space-2); font-size:var(--text-sm); color:var(--color-text-muted);"></div>
  `;

  testsView.insertBefore(panel, testsView.firstChild);

  const badgeEl = /** @type {HTMLElement} */ (panel.querySelector('#cloudAuthBadge'));
  const loginRow = /** @type {HTMLElement} */ (panel.querySelector('#cloudLoginRow'));
  const filterRow = /** @type {HTMLElement} */ (panel.querySelector('#cloudFilterRow'));
  const resultsWrap = /** @type {HTMLElement} */ (panel.querySelector('#cloudResultsWrap'));

  authUnsubscribe = subscribeTeacherAuth((profile) => {
    activeTeacher = profile;
    if (profile) {
      badgeEl.textContent = `${profile.displayName} (${profile.schoolId})`;
      badgeEl.style.color = 'var(--color-cadence)';
      loginRow.style.display = 'none';
      filterRow.style.display = 'flex';
    } else {
      badgeEl.textContent = 'Lokal tilstand (log ind for sky-deling)';
      badgeEl.style.color = 'var(--color-text-muted)';
      loginRow.style.display = 'flex';
      filterRow.style.display = 'none';
    }
  }, getSchool());

  const loginBtn = panel.querySelector('#cloudLoginBtn');
  if (loginBtn) {
    loginBtn.addEventListener('click', async () => {
      const email = /** @type {HTMLInputElement} */ (panel.querySelector('#cloudEmailInp')).value;
      const pass = /** @type {HTMLInputElement} */ (panel.querySelector('#cloudPassInp')).value;
      try {
        await signInTeacher(email, pass);
        resultsWrap.textContent = 'Logget ind – klik "Hent fra sky" for at se skolens tests.';
      } catch (err) {
        resultsWrap.textContent = `Login-fejl: ${err instanceof Error ? err.message : String(err)}`;
      }
    });
  }

  const logoutBtn = panel.querySelector('#cloudLogoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', () => {
      signOutTeacher();
    });
  }

  const fetchBtn = panel.querySelector('#cloudFetchBtn');
  if (fetchBtn) {
    fetchBtn.addEventListener('click', async () => {
      if (!activeTeacher) return;
      const classGroup = /** @type {HTMLInputElement} */ (
        panel.querySelector('#cloudClassFilter')
      ).value.trim();
      const typeVal = /** @type {HTMLSelectElement} */ (panel.querySelector('#cloudTypeFilter'))
        .value;
      resultsWrap.textContent = 'Henter filtrerede testgange...';
      const rows = await fetchSchoolTestsFiltered({
        schoolId: activeTeacher.schoolId,
        classGroup: classGroup || undefined,
        testType: /** @type {any} */ (typeVal || undefined),
        maxResults: 50,
      });
      if (rows.length === 0) {
        resultsWrap.textContent = 'Ingen testgange matchede filteret.';
        return;
      }
      resultsWrap.innerHTML = rows
        .map(
          (r) =>
            `<div style="padding:var(--space-1) 0; border-bottom:1px solid var(--color-border); display:flex; justify-content:space-between;">
              <span><strong style="color:var(--color-text);">${esc(r.name)}</strong> (${esc(r.testType)}) ${r.classGroup ? `• <em>${esc(r.classGroup)}</em>` : ''}</span>
              <span>Gns ${r.avgWatts} W • Peak ${r.peakWatts} W • ${esc(r.teacherName)}</span>
            </div>`
        )
        .join('');
    });
  }

  return () => {
    if (authUnsubscribe) authUnsubscribe();
  };
}

/**
 * Synkroniserer en netop afsluttet lokal test til skolens Firestore, hvis en lærer er logget ind.
 * @param {import('../types.js').LocalTestRecord} record
 * @param {string} [classGroup]
 * @returns {Promise<string | null>}
 */
export async function syncRecordIfTeacherSignedIn(record, classGroup = '') {
  if (!activeTeacher) return null;
  const grpInp = /** @type {HTMLInputElement | null} */ (
    document.getElementById('classGroupInput')
  );
  const grp = classGroup || (grpInp ? grpInp.value.trim() : '');
  return saveFullTestToSchoolCloud(record, {
    schoolId: activeTeacher.schoolId,
    uid: activeTeacher.uid,
    teacherName: activeTeacher.displayName,
    classGroup: grp,
  });
}
