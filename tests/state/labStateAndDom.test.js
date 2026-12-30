import { describe, expect, it } from 'vitest';
import { createInitialLabState } from '../../src/state/labState.js';
import { isAudioEnabled, setAudioEnabled } from '../../src/ui/audio.js';
import { escapeHtml, formatTime } from '../../src/ui/dom.js';

describe('labState & UI-hjælpere', () => {
  it('opretter en frisk LabState med sikre standardværdier', () => {
    const s = createInitialLabState();
    expect(s.mode).toBe('ERG');
    expect(s.targetWatts).toBe(120);
    expect(s.recording).toBe(false);
    expect(s.samples).toEqual([]);
    expect(s.qc.pollOk).toBe(0);
  });

  it('formaterer tid som mm:ss og escaper HTML sikkert', () => {
    expect(formatTime(0)).toBe('00:00');
    expect(formatTime(125.9)).toBe('02:05');
    expect(formatTime(-5)).toBe('00:00');
    expect(escapeHtml('<script>"test" & 1</script>')).toBe(
      '&lt;script&gt;&quot;test&quot; &amp; 1&lt;/script&gt;'
    );
  });

  it('skifter lydstatus rent i audio-modulet', () => {
    setAudioEnabled(false);
    expect(isAudioEnabled()).toBe(false);
    setAudioEnabled(true);
    expect(isAudioEnabled()).toBe(true);
  });
});
