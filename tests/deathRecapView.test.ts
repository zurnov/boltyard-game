// Issue #80: what the death recap card says (src/client/ui/battle/deathRecapView.ts).
import { describe, expect, it } from 'vitest';
import type { DeathRecap } from '../src/client/match/deathRecap';
import { deathRecapHtml } from '../src/client/ui/battle/deathRecapView';

const recap: DeathRecap = {
  killer: { id: 2, name: 'Rusty <b>', team: 'blue', durability: 0.416, frame: 'Stilt' },
  weapon: { id: 'thumper', name: 'Thumper' },
  damage: [
    { sourceId: 2, source: 'Rusty <b>', team: 'blue', weaponId: 'thumper', weapon: 'Thumper', amount: 194.6 },
    { sourceId: null, source: 'The arena', team: null, weaponId: 'hazard', weapon: 'Hazard ground', amount: 12.2 },
  ],
  total: 206.8,
  tip: 'Their Thumper lobs over cover: keep moving.',
  broke: ['Left Rivet', 'Head', 'Body'],
};

/** The card's text with tags removed and spaces collapsed. */
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

describe('death recap card (issue #80)', () => {
  it('says who destroyed you, their frame and weapon, and how much durability they have left', () => {
    const t = text(deathRecapHtml(recap));
    expect(t).toContain('Destroyed by Rusty &lt;b&gt; Stilt · Thumper');
    expect(t).toContain('Their durability 42%');
  });

  it('lists the last 10 s of damage in whole numbers with the total, the break order and the tip', () => {
    const t = text(deathRecapHtml(recap));
    expect(t).toContain('Last 10 s Rusty &lt;b&gt; · Thumper 195 The arena · Hazard ground 12 Total 207');
    expect(t).toContain('Left Rivet → Head → Body');
    expect(t).toContain('Their Thumper lobs over cover: keep moving.');
    expect(t).toContain('Any key to close');
  });

  it('shows at most five lines and folds the rest into Others', () => {
    const damage = [60, 50, 40, 30, 20, 10, 5].map((amount, i) => ({ sourceId: i + 2, source: `Bot${i}`, team: 'blue' as const, weaponId: 'rivet', weapon: 'Rivet', amount }));
    const t = text(deathRecapHtml({ ...recap, damage, total: 215 }));
    expect(t).toContain('Bot4 · Rivet 20 Others 15 Total 215');
    expect(t).not.toContain('Bot5');
  });

  it('marks the weapon with its icon and the killer with team colour', () => {
    const html = deathRecapHtml(recap);
    expect(html).toMatch(/<svg[^>]*class="dr-ico"/);
    expect(html).toContain('class="dr-who t-blue"');
  });

  it('names what did it when no robot gets the kill, and says when the killer is wrecked too', () => {
    expect(text(deathRecapHtml({ ...recap, killer: null, weapon: { id: 'hazard', name: 'Hazard ground' } }))).toContain('Destroyed by Hazard ground');
    expect(text(deathRecapHtml({ ...recap, killer: { ...recap.killer!, durability: 0 } }))).toContain('Their durability 0% (wrecked)');
  });
});
