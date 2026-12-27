/**
 * @file UI-statusindikator for Cloud/Firestore-synkronisering (valgfrit modul til lærernes topbar).
 * ARKITEKTUR-GRÆNSE (src/ui/): Kun DOM/UI-kode. Må ALDRIG importere `firebase/*` direkte.
 */

import { getFirebaseServices } from '../data/firebaseClient.js';

/**
 * Renderer en lille status-pille (kun med CSS custom properties fra `tokens.css`),
 * hvis et container-element findes i DOM'en.
 * @param {HTMLElement | null} container - Målelement i DOM'en.
 * @returns {void}
 */
export function mountCloudSyncBadge(container) {
  if (!container) return;
  const services = getFirebaseServices();
  const badge = document.createElement('span');
  badge.className = 'cloud-sync-pill';
  badge.style.padding = 'var(--space-1) var(--space-2)';
  badge.style.borderRadius = 'var(--radius-pill)';
  badge.style.fontSize = 'var(--text-xs)';
  badge.style.border = '1px solid var(--color-border)';

  if (services) {
    badge.textContent = 'Sky-arkiv aktivt';
    badge.style.background = 'var(--color-ok-subtle)';
    badge.style.color = 'var(--color-cadence)';
  } else {
    badge.textContent = 'Lokal DB (Offline-klar)';
    badge.style.background = 'var(--color-card-sunken)';
    badge.style.color = 'var(--color-text-muted)';
  }

  container.replaceChildren(badge);
}
