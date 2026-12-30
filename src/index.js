/**
 * @file Primært ES-modul entrypoint for SRM Ergometer Lab PWA.
 */

import { saveActiveDraft } from './data/localTestDb.js';
import { initAppBoot } from './ui/appBoot.js';
import { initTeacherCloudUI } from './ui/cloudArchivePanel.js';

if (typeof window !== 'undefined') {
  const win = /** @type {any} */ (window);
  win.SRM = win.SRM || {};
  win.SRM.storage = { saveActiveDraft };
}

initAppBoot();
initTeacherCloudUI();
