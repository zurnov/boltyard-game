// Issue #80: what the death recap card says. Pure markup, no DOM (tested in Node); the card on
// screen is deathRecapCard.ts and the model comes from src/client/match/deathRecap.ts.

import { findPart } from '../../../shared/catalog';
import { RECAP_WINDOW, type DeathRecap } from '../../match/deathRecap';
import { esc } from '../format';
import { familyIcon, icon, ICONS } from '../hud/icons';

/** Icon name for what dealt the blow: the barrel's family, a device's own icon, or a skull. */
function weaponIcon(id: string): string {
  const p = findPart(id);
  if (p?.category === 'barrel') return familyIcon(p.family, p.energy);
  if (p?.category === 'device' && ICONS[p.id]) return p.id;
  return 'skull';
}

/** Damage lines shown; the rest are summed into one "Others" line (the total still counts them). */
const MAX_ROWS = 5;

const teamCls =(team: string | null): string => (team ? ` t-${team}` : '');

/** The card's inner markup for a recap. */
export function deathRecapHtml(r: DeathRecap): string {
  const who = r.killer ? `<b class="dr-who${teamCls(r.killer.team)}">${esc(r.killer.name)}</b>` : '';
  const pct = r.killer ? Math.round(r.killer.durability * 100) : 0;
  const others = r.damage.slice(MAX_ROWS).reduce((s, d) => s + d.amount, 0);
  const rows =
    r.damage
      .slice(0, MAX_ROWS)
      .map((d) => `<div class="dr-row"><span><span class="dr-src${teamCls(d.team)}">${esc(d.source)}</span> · ${esc(d.weapon)}</span><b>${Math.round(d.amount)}</b></div>`)
      .join('') + (others > 0 ? `<div class="dr-row"><span>Others</span><b>${Math.round(others)}</b></div>` : '');
  return `
    <div class="by-panel__title dr-title">Destroyed by ${who}
      <span class="dr-weapon">${r.killer ? `${esc(r.killer.frame)} · ` : ''}${icon(weaponIcon(r.weapon.id), 'dr-ico')}${esc(r.weapon.name)}</span></div>
    ${r.killer ? `<div class="dr-dur"><span>Their durability</span> <b>${pct}%${pct <= 0 ? ' (wrecked)' : ''}</b><i class="dr-bar"><i style="width:${pct}%"></i></i></div>` : ''}
    ${rows ? `<div class="dr-list"><div class="dr-h">Last ${RECAP_WINDOW} s</div>${rows}<div class="dr-row dr-total"><span>Total</span><b>${Math.round(r.total)}</b></div></div>` : ''}
    ${r.broke.length ? `<div class="dr-broke"><div class="dr-h">Modules lost</div>${r.broke.map(esc).join(' → ')}</div>` : ''}
    <div class="dr-tip">${esc(r.tip)}</div>
    <div class="by-sub dr-close">Any key to close</div>`;
}
