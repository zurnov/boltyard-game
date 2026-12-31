// Dev-only component sheet (src/client/ui/theme/sample.html, issue #28): every .by-* component
// and state, the colour tokens and fonts read live from the theme, and the shared screen pieces
// (lobby seats, PLAY tiles, a party invite, the match loading screen), so the skin can be
// reviewed in one place. Screenshotted by check:ui (scripts/ui-loop.mjs) and scripts/shots/hud.mjs.
import '../style.css';
import '../garage/garage.css';
import '../garage/party.css';
import '../../net/online.css';
import { ICONS } from '../hud/icons';

const root = document.getElementById('sample')!;
/** A tile picture in a theme colour (`c` is a CSS colour, e.g. `var(--by-accent)`). */
const gear = (c: string): string =>
  `<div class="demo-tile-img" style="color: ${c}"><svg viewBox="0 0 64 64" width="70%" height="70%">${ICONS.wrench}</svg></div>`;

/** The theme's colour tokens, read from the loaded style sheets so a new token shows up by itself. */
function colourTokens(): [string, string][] {
  const out = new Map<string, string>();
  for (const sheet of [...document.styleSheets]) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue;
    }
    for (const r of [...rules]) {
      if (!(r instanceof CSSStyleRule) || r.selectorText !== ':root') continue;
      for (const name of [...r.style]) {
        const v = r.style.getPropertyValue(name).trim();
        if (name.startsWith('--by-') && /^#[0-9a-f]{3,8}$/i.test(v)) out.set(name, v);
      }
    }
  }
  return [...out];
}

const seat = (team: 'red' | 'blue', body: string, kind = 'human', extra = ''): string =>
  `<li class="net-seat net-seat--${kind} ${extra}" data-team="${team}">${body}</li>`;

root.innerHTML = `
<div class="top">
  <span class="by-chip by-chip--credits">12,450</span>
  <span class="by-chip by-chip--level">Lv 14</span>
  <button class="by-btn by-btn--battle">Play</button>
  <div class="by-tabs"><button class="by-tab is-active">Robot</button><button class="by-tab">Store</button><button class="by-tab">Missions <span class="by-tab__count">2</span></button></div>
</div>
<div class="wrap">
  <div class="by-panel" data-sheet="tokens">
    <div class="by-panel__title">Colour tokens</div>
    <div class="sw-grid" data-swatches></div>
  </div>
  <div class="by-panel" data-sheet="type">
    <div class="by-panel__title">Type</div>
    <div class="by-title by-title--sm">Display: Lilita One</div>
    <p class="by-sub">--by-font-display: headings, buttons, tabs, chips and numbers. Uppercase for titles and buttons.</p>
    <p>Body: Nunito 700. --by-font-body for sentences, labels and captions. Sentence case, short sentences.</p>
    <p class="by-sub">Rule: one primary action per screen. The garage's is PLAY (.by-btn--battle); a dialog's is its one .by-btn--primary; everything else is a plain or ghost button.</p>
  </div>
  <div class="by-panel">
    <div class="by-panel__title">Buttons</div>
    <div class="row"><button class="by-btn">Default</button><button class="by-btn by-btn--primary">Primary</button><button class="by-btn by-btn--danger">Danger</button><button class="by-btn by-btn--ghost">Ghost</button></div>
    <div class="row"><button class="by-btn is-pressed">Pressed</button><button class="by-btn is-active">Active</button><button class="by-btn" disabled>Disabled</button><button class="by-btn by-btn--primary" disabled>Disabled</button></div>
    <div class="row"><button class="by-btn by-btn--sm">Small</button><button class="by-btn by-btn--lg by-btn--primary">Large</button><button class="by-btn by-btn--icon">+</button><span class="by-kbd">Q</span><span class="by-kbd">Tab</span><span class="by-badge">3</span></div>
    <div class="row"><div class="by-tabs by-tabs--sub"><button class="by-tab is-active">Build robot</button><button class="by-tab">Workbench</button><button class="by-tab">Upgrade</button><button class="by-tab" disabled>Paint</button></div></div>
  </div>
  <div class="by-panel">
    <div class="by-panel__title by-panel__title--hazard">Inventory</div>
    <div class="grid3">
      <div class="by-tile">${gear('var(--by-accent)')}<div class="by-tile__name">Default</div></div>
      <div class="by-tile is-selected">${gear('var(--by-credits)')}<div class="by-tile__name">Selected</div></div>
      <div class="by-tile is-inuse">${gear('var(--by-good)')}<span class="by-tile__stamp">In use</span><div class="by-tile__name">In use</div></div>
      <div class="by-tile is-locked"><div class="by-tile__img">${gear('var(--by-silver)')}</div><span class="by-tile__lock">Lv 12</span><div class="by-tile__name">Locked</div></div>
      <div class="by-tile is-new">${gear('var(--by-energy)')}<span class="by-tile__badge">NEW</span><div class="by-tile__name">New</div></div>
      <div class="by-tile is-empty"></div>
    </div>
  </div>
  <div class="by-panel">
    <div class="by-panel__title">Robot stats</div>
    <div class="by-stat"><span class="by-stat__label">Durability</span><span class="by-stat__value">812</span></div>
    <div class="by-stat"><span class="by-stat__label">Weight / limit</span><span class="by-stat__value is-bad">172 / 160</span></div>
    <div class="by-stat"><span class="by-stat__label">Speed</span><span class="by-stat__value">10.5 m/s</span></div>
    <div class="by-stat"><span class="by-stat__label">Class</span><span class="by-dots"><i class="is-on"></i><i class="is-on"></i><i></i></span></div>
    <div class="by-stat"><span class="by-stat__label">Class (text)</span><span class="by-dots">●●●</span></div>
    <div class="by-stat"><span class="by-stat__label">Rank</span><span class="by-chip by-chip--rank">3</span></div>
    <hr class="by-divider" />
    <div class="by-bar"><div class="by-bar__fill by-bar__fill--good" style="width: 82%"></div></div><br />
    <div class="by-bar"><div class="by-bar__fill by-bar__fill--warn" style="width: 48%"></div></div><br />
    <div class="by-bar"><div class="by-bar__fill by-bar__fill--bad" style="width: 18%"></div></div><br />
    <div class="by-bar by-bar--thick"><div class="by-bar__fill by-bar__fill--energy" style="width: 64%"></div><span class="by-bar__label">ENERGY 128 / 200</span></div><br />
    <div class="by-bar by-bar--thin"><div class="by-bar__fill by-bar__fill--xp" style="width: 40%"></div></div><br />
    <div class="by-bar"><div class="by-bar__fill" style="width: 70%"></div></div>
  </div>
  <div class="by-panel">
    <div class="by-panel__title">Lists and chips</div>
    <div class="row"><span class="by-chip">Plain</span><span class="by-chip by-chip--good">+120</span><span class="by-chip by-chip--bad">-40</span><span class="by-chip by-chip--warn">Low ammo</span></div>
    <div class="by-list">
      <div class="by-row by-row--head"><span style="flex:1">Module</span><span>Damage</span><span>Cost</span></div>
      <div class="by-row"><span style="flex:1">Chassis</span><span>12%</span><span class="by-num">48</span></div>
      <div class="by-row is-selected"><span style="flex:1">Body</span><span>40%</span><span class="by-num">220</span></div>
      <div class="by-row"><span style="flex:1">Head</span><span>0%</span><span class="by-num">0</span></div>
      <div class="by-row is-dim"><span style="flex:1">Weapon (lost)</span><span>—</span><span class="by-num">—</span></div>
    </div>
  </div>
  <div class="by-panel by-panel--plain">
    <div class="by-panel__title">Inputs</div>
    <div class="row"><input class="by-input" value="Patch" /><select class="by-select"><option>Normal</option><option>Hard</option></select></div>
    <div class="row"><input class="by-input" placeholder="Disabled" disabled /></div>
    <div class="row"><input type="range" class="by-range" value="60" /></div>
    <div class="row"><label class="by-toggle"><input type="checkbox" checked /><span class="by-toggle__track"></span>Auto-repair</label><label class="by-toggle"><input type="checkbox" /><span class="by-toggle__track"></span>Auto-resupply</label></div>
    <div class="by-panel by-panel--inset">Inset well <span class="by-sub">for previews and lists</span></div>
  </div>
  <div class="by-panel">
    <div class="by-panel__title">Titles</div>
    <div class="by-title by-title--xl">Victory</div>
    <div class="by-title">Workbench</div>
    <div class="by-title by-title--sm">Small title</div>
    <div class="by-sub">Small caption text under a heading.</div>
    <div class="relbox"><div class="by-tooltip" style="left: 0; top: 10px"><div class="by-tooltip__title">Hammerdrill</div>Medium rapid barrel. 9.7 damage, 3 shots/s.</div>
    <span class="by-stamp" style="position:absolute; right: 10px; bottom: 10px">Sold</span></div>
  </div>
  <div class="by-panel" style="height: 300px; padding: 0; overflow: hidden">
    <div class="by-modal" style="position: absolute"><div class="by-modal__box"><div class="by-modal__title">Sell part?</div>Sell Rivet for <span class="by-chip by-chip--credits">60</span><div class="by-modal__actions"><button class="by-btn by-btn--ghost">Cancel</button><button class="by-btn by-btn--danger">Sell</button></div></div></div>
  </div>
  <div class="by-panel relbox" style="height: 200px">
    <div class="by-panel__title">Toasts</div>
    <div class="by-toast" style="bottom: 110px">Module saved</div>
    <div class="by-toast by-toast--good" style="bottom: 60px">Upgrade complete</div>
    <div class="by-toast by-toast--bad" style="bottom: 10px">Not enough credits</div>
  </div>
  <div class="by-panel" data-sheet="lobby" style="grid-column: 1 / -1">
    <div class="by-panel__title">Lobby seats</div>
    <div class="net-teams">
      <section class="net-team net-team--red">
        <div class="net-team__head"><div class="net-team__name">Red team</div><div class="net-team__count">1 player · 3 robots</div></div>
        <ol class="net-team__seats">
          ${seat('red', '<span class="net-av">K</span><div class="net-seat__text"><div class="net-seat__name"><span class="net-seat__nm">Kestrel</span><span class="net-guest">Guest · unverified</span></div><div class="net-seat__sub">Lv 4 · Patch</div></div><span class="net-ready-pill">Not ready</span>', 'human', 'net-lobby__player')}
          ${seat('red', '<span class="net-av net-av--bot"></span><div class="net-seat__text"><div class="net-seat__name">Bot</div><div class="net-seat__sub net-skill net-skill--normal">Normal skill</div></div>', 'bot')}
          ${seat('red', '<span class="net-av net-av--empty"></span><div class="net-seat__text"><div class="net-seat__name">Empty seat</div><div class="net-seat__sub">a bot fills it (mixed skills)</div></div>', 'empty')}
        </ol>
      </section>
      <section class="net-team net-team--blue">
        <div class="net-team__head"><div class="net-team__name">Blue team</div><div class="net-team__count">1 player · 2 robots</div></div>
        <ol class="net-team__seats">
          ${seat('blue', '<span class="net-av">R</span><div class="net-seat__text"><div class="net-seat__name"><span class="net-seat__nm">Rich Pilot</span><span class="net-verified">✓</span><span class="net-crown"></span><span class="net-you">You</span></div><div class="net-seat__sub">Lv 30 · Host · Octopus <span class="net-rank">4</span></div></div><span class="net-ready-pill is-ready">✓ Ready</span>', 'human', 'net-lobby__player is-you')}
          ${seat('blue', '<span class="net-av net-av--empty"></span><div class="net-seat__text"><div class="net-seat__name">Empty seat</div><div class="net-seat__sub">a bot fills it (mixed skills)</div></div>', 'empty')}
        </ol>
      </section>
    </div>
  </div>
  <div class="by-panel" data-sheet="play" style="grid-column: span 2">
    <div class="by-panel__title">PLAY tiles</div>
    <div class="g-play__tiles">
      <button class="by-panel g-play__tile g-play__tile--quick is-default"><span class="g-play__icon" aria-hidden="true">⚡</span><b class="g-play__name">Quick match</b><span class="by-sub g-play__detail">5v5 quick play. Starts within about 20 s.</span></button>
      <button class="by-panel g-play__tile"><span class="g-play__icon" aria-hidden="true">🌐</span><b class="g-play__name">Lobbies</b><span class="by-sub g-play__detail">Create a lobby or join one.</span></button>
      <button class="by-panel g-play__tile"><span class="g-play__icon" aria-hidden="true">🚩</span><b class="g-play__name">Practice</b><span class="by-sub g-play__detail">Offline, against bots.</span></button>
      <button class="by-panel g-play__tile" disabled><span class="g-play__icon" aria-hidden="true">🎯</span><b class="g-play__name">Test Yard</b><span class="by-sub g-play__detail">Disabled state.</span><span class="g-play__reason">Why it is off</span></button>
    </div>
  </div>
  <div class="by-panel relbox" data-sheet="party" style="height: 170px">
    <div class="by-panel__title">Party invite</div>
    <div class="inv-toasts" style="position: absolute; right: 16px; bottom: 12px">
      <div class="inv-toast is-live" role="status"><div class="inv-toast__text">Kestrel invites you to their party</div><div class="inv-toast__row"><span class="by-sub inv-toast__time">24 s</span><button class="by-btn by-btn--sm by-btn--primary">Join</button><button class="by-btn by-btn--sm by-btn--ghost">Dismiss</button></div></div>
    </div>
  </div>
  <div class="by-panel" data-sheet="loading" style="grid-column: 1 / -1; height: 340px; padding: 0; overflow: hidden">
    <div class="by-loading"><div class="by-loading__box">
      <div class="by-loading__head"><div class="by-loading__title"><div class="by-loading__mode">Team Deathmatch</div><div class="by-loading__map">Foundry</div><div class="by-loading__goal">Destroy the enemy robots.</div></div></div>
      <div class="by-loading__teams">
        <div class="by-loading__team is-red"><div class="by-loading__th">Red team</div><ul><li class="by-loading__row is-you"><span class="by-loading__nm">Rich Pilot</span><span class="by-loading__tag is-you">You</span><span class="by-loading__st is-ready">Ready</span></li><li class="by-loading__row is-bot"><span class="by-loading__nm">Lighthouse</span><span class="by-loading__tag">Bot</span></li></ul></div>
        <div class="by-loading__team is-blue"><div class="by-loading__th">Blue team</div><ul><li class="by-loading__row"><span class="by-loading__nm">Kestrel</span><span class="by-loading__st is-loading">Loading…</span></li></ul></div>
      </div>
      <div class="by-loading__track"><div class="by-loading__bar" style="transform: scaleX(0.6)"></div></div>
      <div class="by-loading__label">Building the arena…</div>
    </div></div>
  </div>
</div>`;

const swatches = root.querySelector<HTMLElement>('[data-swatches]')!;
swatches.innerHTML = colourTokens()
  .map(([name, v]) => `<div class="sw"><span class="sw__chip" style="background: var(${name})"></span><span class="sw__name">${name.slice(5)}</span><span class="by-sub">${v}</span></div>`)
  .join('');
