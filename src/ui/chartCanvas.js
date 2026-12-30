/**
 * @file Fælles canvas-opsætning (DPR-skalering) og tema-palet til alle grafer.
 * ARKITEKTUR-GRÆNSE (src/ui/): Ingen domæne- eller datakald, kun CSS-tokens og rgb()-fallbacks.
 */

/** @type {Record<string, string> | null} */
let paletteCache = null;

export function invalidateThemeCache() {
  paletteCache = null;
}

/** @returns {Record<string, string>} */
export function getPalette() {
  if (paletteCache) return paletteCache;
  let cs = null;
  try {
    cs = typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  } catch {
    cs = null;
  }
  /**
   * @param {string} name
   * @param {string} fb
   */
  const pick = (name, fb) => {
    if (!cs) return fb;
    const v = cs.getPropertyValue(name).trim();
    return v || fb;
  };
  paletteCache = {
    gridLine: pick('--grid-line', 'rgb(30, 41, 59)'),
    mutedStrong: pick('--muted-strong', 'rgb(100, 116, 139)'),
    muted: pick('--muted', 'rgb(148, 163, 184)'),
    targetLine: pick('--target-line', 'rgba(248, 250, 252, 0.75)'),
    text: pick('--text', 'rgb(248, 250, 252)'),
    border: pick('--border', 'rgb(71, 85, 105)'),
    watt: pick('--watt', 'rgb(56, 189, 248)'),
    cad: pick('--cad', 'rgb(74, 222, 128)'),
    hr: pick('--hr', 'rgb(251, 113, 133)'),
    warn: pick('--warn', 'rgb(245, 158, 11)'),
    bad: pick('--bad', 'rgb(239, 68, 68)'),
  };
  return paletteCache;
}

/**
 * @param {HTMLCanvasElement} targetCanvas
 * @param {number} fallbackW
 * @param {number} fallbackH
 */
export function prepareCanvas(targetCanvas, fallbackW, fallbackH) {
  const ctx = targetCanvas.getContext('2d');
  if (!ctx) return null;
  const cssW = targetCanvas.clientWidth;
  const cssH = targetCanvas.clientHeight;
  if (cssW > 40 && cssH > 30) {
    const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2.5);
    const physW = Math.round(cssW * dpr);
    const physH = Math.round(cssH * dpr);
    if (targetCanvas.width !== physW || targetCanvas.height !== physH) {
      targetCanvas.width = physW;
      targetCanvas.height = physH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w: cssW, h: cssH };
  }
  const fw = targetCanvas.width || fallbackW || 1140;
  const fh = targetCanvas.height || fallbackH || 290;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return { ctx, w: fw, h: fh };
}
