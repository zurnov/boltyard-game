// Settings → Controls rows for the look-feel settings (2026-11-15): the Precision curve, the custom
// curve's small-push share, and turn acceleration (on/off, extra speed, ramp time).

import { describe, expect, it } from 'vitest';
import { defaultPadPrefs } from '../../src/client/profile/padPrefs';
import { padSectionHtml } from '../../src/client/ui/settings/padSection';

const row = (html: string, key: string): string | undefined => html.match(new RegExp(`<label[^>]*data-row="p-${key}"[^>]*>`))?.[0];

describe('controller rows for the look feel', () => {
  it('the curve offers Precision first and selected by default', () => {
    const html = padSectionHtml({ ...defaultPadPrefs(), seen: true });
    expect(html).toMatch(/<option value="precision" selected>Precision<\/option>/);
    expect(html.indexOf('value="precision"')).toBeLessThan(html.indexOf('value="linear"'));
  });

  it('the custom curve rows show only with the custom curve', () => {
    expect(row(padSectionHtml({ ...defaultPadPrefs(), seen: true }), 'linearShare')).toContain(' hidden');
    expect(row(padSectionHtml({ ...defaultPadPrefs(), seen: true, curve: 'custom' }), 'linearShare')).not.toContain(' hidden');
  });

  it('turn acceleration: a toggle, on by default, with its extra speed and ramp time rows (hidden when off)', () => {
    const on = padSectionHtml({ ...defaultPadPrefs(), seen: true });
    expect(on).toMatch(/data-p="turnAccel" checked/);
    expect(row(on, 'turnAccelExtra')).not.toContain(' hidden');
    expect(row(on, 'turnAccelRamp')).not.toContain(' hidden');
    expect(on).toContain('+160°/s');
    expect(on).toContain('0.25 s');
    const off = padSectionHtml({ ...defaultPadPrefs(), seen: true, turnAccel: false });
    expect(row(off, 'turnAccelExtra')).toContain(' hidden');
    expect(row(off, 'turnAccelRamp')).toContain(' hidden');
  });
});
