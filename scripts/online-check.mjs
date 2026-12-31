// Online end-to-end check (Stage 6): `npm run check:online`.
//
// Starts the production server entry (server/serve.ts under tsx, pilot accounts on in a temp
// DATA_DIR) on a free port with a short lobby, and a Vite dev server that passes /ws, /api and
// /config.json through to it (so the page sees "its own" server with accounts, as in
// production). Then it opens THREE headless Chrome pages (separate browser profiles) that join
// quick play (Alpha and Charlie by the ?online=1&lobby=quick deep link, Bravo through PLAY ->
// Quick match, issue #18):
//   Alpha, Bravo — humans driven by the autoplay bot brain, whose InputFrames go over the
//                  socket exactly like keyboard input (?autoplay=1)
//   Charlie      — also joins; issue #26: mid-match its socket is killed, the connection banner
//                  must show within 1 s and the page reconnect by itself to the same robot (the
//                  banner then clears); then its page is reloaded mid-match (disconnect test: a bot
//                  must take the robot over and the match must go on); issue #25: the reloaded page
//                  then rejoins the same robot from the garage's Rejoin battle button (#26; stored
//                  once, not finished offline), and closes
//   Echo         — issue #25: opens the game during the match and presses Quick match: with no
//                  lobby waiting it takes over a living bot in that match (kill feed says so)
// Issue #68: Papa, a raw-socket pilot that says it plays with a controller and sends frames with
// the "pad drove this frame" bit, joins the same quick-play room: Alpha's lobby and Esc-menu
// scoreboard must mark Papa, and only Papa, with the controller mark.
// Issue #31: Alpha first creates the pilot account "Alpha" and joins through the page's own
// server, so its socket is bound to the account (verified mark in the lobby and on the
// scoreboard). Bravo and Charlie are guests on the direct address; Charlie asks for the name
// "alpha" and must fly as "Guest-alpha", told why.
// Death recap (#80): 30 s in, Bravo stops firing and walks at the nearest enemy so that it is
// destroyed; whoever of Alpha and Bravo dies must get a recap naming the killer and weapon of the
// robotDestroyed event the page got, the card, and a kill cam of at most 3 s that never runs while
// the robot lives (if the match ends within 2 min of disarming with nobody dead, it is only logged).
// Passes (exit 0) when Alpha and Bravo both reach the results screen of the SAME match with
// the same winner and the same per-robot scores, Charlie's robot kept being driven after the
// disconnect, and neither page logged a console error or warning.
// Esc menu (#21): Alpha opens it mid-match (quick play: "Menu", never "paused", scoreboard, no
// invite, the battle keeps ticking); afterwards Delta creates a custom 1v1 lobby, starts it and
// checks the room code and that Copy invite copies the room's invite link.
// Session in the garage (#19): before starting, Delta goes Back to garage (the seat is kept, the
// garage chip shows the room), picks the second robot (the seat shows it within ~1 s), opens
// the lobby from the chip again, and the match then plays that robot. Issue #119: before
// reopening, Delta's lobby socket is killed with the panel still closed (a raw-socket player,
// Kilo, keeps the room open): the chip says "Reconnecting… attempt n of 3" and Delta is back in
// the same room within ~11 s, still held in the garage; Kilo then leaves.
// Moderation (#38): other players' lobby seats show Mute / Block / Report (Bravo mutes
// Guest-alpha and the choice is stored in the browser); in the battle Alpha reports Bravo from the
// Esc menu's board, and DATA_DIR/moderation/reports.jsonl then holds exactly that report.
// After the match (#20): Alpha's and Bravo's results offer Queue again and Garage; Alpha's Queue
// again lands in a new quick-play lobby in one click (then leaves it), Bravo's Garage disconnects.
// Delta (autoplay) plays its custom 1v1 to the end, its results offer Back to lobby, which shows
// the same room with the same settings, and starts a SECOND match in that room (then leaves it).
// Server-paid rewards (#39): Alpha's results show the reward the server paid its pilot account
// (marked as paid by the server), its account's match history lists that match with the same
// credits, and its garage Stats list it; Bravo (a guest) is still paid by its own browser.
// Parties (#120): last, Foxtrot (a pilot account) makes a party from the garage's party strip;
// Golf (a guest) and Hotel (another account) join by its ?party=CODE link; all three strips show the
// same members; party chat shows a Party tag; Hotel goes into the Test Yard and back and is still in
// the party; two raw sockets fill it to five and a sixth is refused; making parties / new codes over
// the limit is refused; Foxtrot's Leave makes Golf (the longest-tenured) the leader; Golf's New code
// reaches Hotel and Golf removes Hotel; /privacy says parties are memory only; the log names no one.
// Drops and tabs (#122): Golf reloads its tab in the garage, then mid-way through an online quick
// match (Foxtrot, the leader, queues the party: #121), and both times comes back in the party as
// the same member; a ?party= link opened in a second tab of Golf's browser is joined through the
// first tab, and the second connects nothing.
// Balance telemetry (#83): telemetry is on (DATA_DIR/telemetry); every match played to its end
// leaves a match end record listing what each robot did, with a player's robot marked human, a
// signed-in pilot's carrying its account id, and no pilot name anywhere in the robots.
// Party queues together (#121): Lima leads a party with Mike and November (all guests: the address has
// used up its new accounts for the hour; the account path is in tests/partyQueueServer.test.ts);
// November in the Test Yard holds it ("Waiting for November (Practice)" on Lima's strip and PLAY;
// Mike's Quick match says Lima leads); Lima's Quick match seats all three on one team (the others
// are pulled from the garage), a solo player lands on the other team, the chip shows "Party 3/5";
// after the match only Lima has Queue again, and it seats all three on one team again.
// Signed-in network drop (#127): Vite's /ws proxy runs through a TCP pass-through that can kill the
// network under one page (its sockets cut on the page's side, no close frame; the server still holds
// them). India (a fresh browser signed in to the account Hotel) alone in its custom lobby, panel
// closed, loses the network and must be back in the same room within ~11 s (the server replaces
// the stale socket and holds the empty lobby); then mid-battle it loses it again and must fly the
// same robot again within 15 s.
// Screenshots: shots/online/{lobby,battle-alpha,battle-bravo,results-alpha,results-bravo,esc-menu-quick,esc-menu-custom,garage-session-chip,lobby-robot-swap,results-quick-after,results-custom-after,lobby-after-match,stats-matches,party-strip,party-after-leave,party-queue-chip,party-results-member,party-queue-again}.png
// Usage: node scripts/online-check.mjs [maxSeconds=480]
import { chromium } from 'playwright-core';
import { gpuArgs } from './chrome-gpu.ts';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { connect as netConnect, createServer as netServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const maxSeconds = Number(process.argv[2] ?? 480);
const out = 'shots/online';
mkdirSync(out, { recursive: true });

const freePort = () =>
  new Promise((res) => {
    const s = netServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => res(p));
    });
  });

const port = await freePort();
const serverLog = [];
// The production entry with accounts on (issue #31) in a temp folder; any page origin may open
// the socket (the guests connect straight to this port, Alpha through Vite's proxy). No CPU check
// on new rooms (issue #54, MAX_ROOM_CPU=0): the browsers share this machine and make room ticks
// cost several times what they do on a server, and this checks features, not capacity.
const dataDir = mkdtempSync(join(tmpdir(), 'boltyard-online-'));
const env = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, STATIC_DIR: join(dataDir, 'no-static'), LOBBY_SECONDS: '10', TELEMETRY_DAYS: '1', ALLOWED_ORIGINS: '*', MAX_ROOM_CPU: '0' };
for (const k of ['JOIN_CODE', 'LOG_DIR', 'ACCOUNTS_REQUIRED', 'TRUST_PROXY']) delete env[k];
const srv = spawn(process.execPath, ['--import', 'tsx', 'server/serve.ts'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
srv.stdout.on('data', (d) => {
  for (const l of String(d).split('\n').filter(Boolean)) {
    serverLog.push(l);
    console.log('  [server]', l);
  }
});
srv.stderr.on('data', (d) => console.log('  [server:err]', String(d).trim()));
await new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('server did not start')), 20000);
  const iv = setInterval(() => {
    if (serverLog.some((l) => l.includes('[boltyard] serving'))) {
      clearTimeout(t);
      clearInterval(iv);
      res();
    }
  }, 100);
});

// Issue #127: Vite's /ws proxy goes through this plain TCP pass-through, which can drop the network
// under a page the way a real one goes: every socket of a browser context whose user agent carries
// a tag is cut on the page's side only (the page sees 1006, no close frame), while the server's
// side is left open and silent, so the server still holds the dead socket until it times out.
const tcpLinks = new Set();
const netGate = netServer((down) => {
  const up = netConnect(port, '127.0.0.1');
  const link = { ua: '', head: '', down, up, cut: false };
  tcpLinks.add(link);
  down.on('data', (d) => {
    if (link.cut) return;
    if (!link.ua && link.head.length < 8192) {
      link.head += d.toString('latin1');
      link.ua = /\r\nuser-agent:[ \t]*([^\r\n]*)/i.exec(link.head)?.[1] ?? '';
    }
    up.write(d);
  });
  up.on('data', (d) => {
    if (!link.cut) down.write(d);
  });
  down.on('close', () => {
    if (!link.cut) up.destroy();
  });
  up.on('close', () => {
    down.destroy();
    tcpLinks.delete(link);
  });
  down.on('error', () => undefined);
  up.on('error', () => undefined);
});
await new Promise((res) => netGate.listen(0, '127.0.0.1', res));
const gatePort = netGate.address().port;
/** #127: the network under the pages whose user agent carries `tag` dies; returns how many sockets were cut. */
const dropNetwork = (tag) => {
  let n = 0;
  for (const l of tcpLinks) {
    if (l.cut || !l.ua.includes(tag)) continue;
    l.cut = true;
    l.down.end();
    n++;
  }
  return n;
};

const { createServer } = await import('vite');
const http = `http://127.0.0.1:${port}`;
const proxy = { '/ws': { target: `ws://127.0.0.1:${gatePort}`, ws: true }, '/api': http, '/config.json': http };
const vite = await createServer({ server: { port: 0, strictPort: false, hmr: false, watch: null, proxy }, logLevel: 'warn' });
await vite.listen();
const base = vite.resolvedUrls?.local?.[0] ?? `http://localhost:${vite.config.server.port}/`;
const ws = `ws://127.0.0.1:${port}/ws`;
console.log('vite', base, 'server', ws);

const status = async () => (await fetch(`http://127.0.0.1:${port}/status`)).json();

/**
 * Runs in the page (#80): records the robotDestroyed event of the local robot as the page gets it,
 * the death recap card's text, the longest kill cam and whether one ever ran while the robot lived.
 */
function deathWatch() {
  const g = window.__game.game;
  const w = (window.__death = { event: null, card: null, killCamMax: 0, killCamWhileAlive: false });
  const handle = g.handleEvents.bind(g);
  g.handleEvents = (events) => {
    for (const e of events) if (e.type === 'robotDestroyed' && e.robotId === g.localId) w.event ??= { killerId: e.killerId, weaponId: e.weaponId };
    return handle(events);
  };
  let since = null;
  const tick = () => {
    const me = g.world?.getRobot(g.localId);
    if (g.killCam) {
      if (me?.alive) w.killCamWhileAlive = true;
      since ??= performance.now();
      w.killCamMax = Math.max(w.killCamMax, (performance.now() - since) / 1000);
    } else since = null;
    const card = document.querySelector('.dr-card');
    if (!w.card && card && card.style.display !== 'none') w.card = card.textContent.replace(/\s+/g, ' ').trim();
    // every frame for the page's life: a reconnect passes through other states mid-match
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Runs in the page: what the battle's Esc menu shows (#21). */
function escMenuView() {
  const q = (s) => document.querySelector(s);
  const pause = q('.g-pause');
  return {
    open: !!pause && getComputedStyle(pause).display !== 'none',
    title: q('.g-pause .by-modal__title')?.textContent ?? null,
    line: q('.g-pause__line')?.textContent ?? null,
    warn: !!q('.g-pause__line--warn'),
    text: pause?.innerText ?? '',
    buttons: [...document.querySelectorAll('.g-pause button')].map((b) => b.textContent),
    room: q('.g-pause__room b')?.textContent ?? null,
    boardRows: document.querySelectorAll('.g-pause__board tbody tr').length,
    // #31: scoreboard rows with the verified-account mark
    verifiedRows: [...document.querySelectorAll('.g-pause__board tbody tr')].filter((tr) => tr.querySelector('.board-verified')).map((tr) => tr.querySelector('td')?.textContent ?? ''),
    // #24: the multiplayer columns — headers, ping / BOT per row, the player's own row, and that 5v5 fits
    board: (() => {
      const b = q('.g-pause__board');
      if (!b) return null;
      const cols = [...b.querySelectorAll('thead tr')][0];
      return {
        title: b.querySelector('h3')?.textContent ?? '',
        headers: [...b.querySelectorAll('.tn')].map((e) => e.textContent),
        columns: cols ? [...cols.querySelectorAll('th')].map((th) => th.textContent) : [],
        rows: [...b.querySelectorAll('tbody tr')].map((tr) => ({ name: tr.querySelector('td')?.textContent ?? '', ping: tr.querySelector('.board-ping')?.textContent ?? null, bot: tr.classList.contains('bot'), you: !!tr.querySelector('.board-you'), pad: !!tr.querySelector('.pad-mark') })),
        // nothing wider than its place: each team table inside its column, the menu without a sideways scroll
        overflow: [...b.querySelectorAll('table')].some((t) => t.scrollWidth > t.parentElement.clientWidth + 1) || (q('.g-pause__box')?.scrollWidth ?? 0) > (q('.g-pause__box')?.clientWidth ?? 0) + 1,
      };
    })(),
    controls: q('.g-controls')?.textContent ?? '',
    // issue #22: the keys are shown in the lobby (read there, below), never first during an online battle
    controlsSeen: window.__game.profile.data.flags.controlsSeen === true,
  };
}

/** Failures for an online Esc menu: never "paused", the scoreboard inside, invite only in a custom room. */
function escMenuFailures(name, v, room) {
  const f = [];
  if (!v) return [`${name}: Esc menu not checked`];
  if (!v.open) f.push(`${name}: Esc did not open the menu`);
  if (v.title !== 'Menu') f.push(`${name}: Esc menu title is ${JSON.stringify(v.title)}, not "Menu"`);
  if (/pause/i.test(v.text)) f.push(`${name}: the online Esc menu says "paused": ${JSON.stringify(v.text)}`);
  if (v.boardRows < 2) f.push(`${name}: no scoreboard in the Esc menu (${v.boardRows} rows)`);
  if (v.ticking === false) f.push(`${name}: the online battle stopped under the Esc menu`);
  if (room === null && (v.room !== null || v.buttons.includes('Copy invite'))) f.push(`${name}: quick play offers an invite`);
  if (room !== null && (v.room !== room || !v.buttons.includes('Copy invite'))) f.push(`${name}: custom room ${room} shows room ${v.room}, buttons ${v.buttons.join('|')}`);
  // #24: a Ping column; every team header names its kills (as the headline or after the objective); one "You" row; it all fits at 1280×720
  const b = v.board;
  if (!b) return [...f, `${name}: no scoreboard to read`];
  if (!b.columns.includes('Ping')) f.push(`${name}: the online scoreboard has no Ping column: ${b.columns.join('|')}`);
  if (b.headers.length !== 2 || !b.headers.every((h) => /\d+ kills?/.test(h))) f.push(`${name}: scoreboard team headers ${JSON.stringify(b.headers)}`);
  if (b.rows.filter((r) => r.you).length !== 1) f.push(`${name}: scoreboard "You" rows: ${JSON.stringify(b.rows.filter((r) => r.you))}`);
  if (b.rows.some((r) => r.bot !== (r.ping === 'BOT'))) f.push(`${name}: a bot row without BOT in its ping cell (or the reverse): ${JSON.stringify(b.rows)}`);
  if (b.overflow) f.push(`${name}: the Esc menu's scoreboard does not fit at 1280×720`);
  if (room !== null && !b.title.includes(`Room ${room}`)) f.push(`${name}: the scoreboard title ${JSON.stringify(b.title)} lacks the room code`);
  if (room === null && /Room /.test(b.title)) f.push(`${name}: quick play's scoreboard shows a room code: ${JSON.stringify(b.title)}`);
  return f;
}

let exitCode = 1;
const failures = [];
/** Pilot codes of the accounts the check makes (name -> code). */
const pilotCodes = {};
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: [...gpuArgs(), '--enable-gpu', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'] });
try {
  const pages = {};
  const errors = { Alpha: [], Bravo: [], Charlie: [] };
  for (const name of ['Alpha', 'Bravo', 'Charlie']) {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') errors[name].push(`[${m.type()}] ${m.text()}`);
    });
    page.on('pageerror', (e) => errors[name].push(`[pageerror] ${e.message}`));
    if (name === 'Alpha') {
      // #31: Alpha makes the pilot account "Alpha" on the page's own server, then joins through
      // it (no ?server=, no ?name=): the socket is bound to the account by its session token.
      await page.goto(new URL('/?autoplay=1', base).href);
      await page.waitForFunction(() => window.__game?.account?.enabled === true, null, { timeout: 90000 });
      const made = await page.evaluate(() => window.__game.account.create('Alpha'));
      if (!made.ok) throw new Error(`Alpha could not create the account: ${JSON.stringify(made)}`);
      await page.goto(new URL('/?online=1&lobby=quick&autoplay=1', base).href);
    } else {
      // Guests on the direct address. Bravo comes in the way a player does (issue #18): PLAY,
      // then Quick match (below). Charlie asks for the registered name "alpha" (#31).
      const deepLink = name === 'Bravo' ? '' : 'online=1&lobby=quick&';
      const pilot = name === 'Charlie' ? 'alpha' : name;
      await page.goto(new URL(`/?${deepLink}autoplay=1&name=${pilot}&server=${encodeURIComponent(ws)}`, base).href);
    }
    pages[name] = page;
  }
  const { Alpha: A, Bravo: B, Charlie: C } = pages;

  // Bravo: PLAY opens with Quick match the default tile (?server= names a server); it connects
  // and joins quick play straight from the connect screen — the browser is never shown.
  await B.waitForSelector('[data-action="play"]:not([disabled])', { timeout: 60000 });
  await B.click('[data-action="play"]');
  const focused = await B.evaluate(() => document.activeElement?.getAttribute('data-play'));
  if (focused !== 'quick') failures.push(`PLAY menu default is "${focused}", expected Quick match`);
  await B.evaluate(() => {
    window.__sawBrowser = false;
    new MutationObserver(() => {
      const b = document.querySelector('.net-browser');
      if (b && !b.hidden) window.__sawBrowser = true;
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  });
  await B.click('[data-play="quick"]');
  await B.waitForSelector('.net-lobby:not([hidden])', { timeout: 30000 });
  if (await B.evaluate(() => window.__sawBrowser)) failures.push('Quick match showed the lobby browser on the way to the lobby');
  else console.log('Bravo: PLAY -> Quick match went straight to the lobby');

  // Issue #68: Papa, a raw-socket pilot who says it last played with a controller (hello.input) and
  // sends frames with the "pad drove this frame" bit, joins the same quick-play room (Bravo's join
  // made it). It answers `start` with `loaded` so the room waits only for the pages.
  const helloB = await B.evaluate(() => window.__game.game.onlineHello());
  const papa = { got: [], seq: 1, timer: null, ws: new WebSocket(ws) };
  papa.ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    papa.got.push(m.t);
    if (m.t === 'rooms' && !papa.got.includes('lobby')) papa.ws.send(JSON.stringify({ t: 'quick' }));
    if (m.t === 'start') {
      papa.ws.send(JSON.stringify({ t: 'loaded' }));
      clearInterval(papa.timer);
      papa.timer = setInterval(() => papa.ws.readyState === 1 && papa.ws.send(JSON.stringify({ t: 'in', f: [[papa.seq++, 0, 0, 0, 0, 128, 0]] })), 100);
      papa.timer.unref?.();
    }
    // the match is over: Papa goes (the later checks count the server's clients)
    if (m.t === 'end') {
      clearInterval(papa.timer);
      papa.ws.close();
    }
  };
  papa.ws.onopen = () => papa.ws.send(JSON.stringify({ t: 'hello', v: 7, name: 'Papa', loadout: helloB.loadout, level: 1, input: 'pad' }));

  // Lobby: all four in the same room.
  await A.waitForFunction(() => document.querySelectorAll('.net-lobby__player').length >= 4, null, { timeout: 30000 });
  await A.screenshot({ path: `${out}/lobby.png` });
  console.log('lobby:', await A.evaluate(() => document.querySelector('.net-lobby')?.textContent));
  // #31: who the lobby shows as a verified account and who as a guest; #68: who plays with a controller.
  const seats = await A.evaluate(() =>
    [...document.querySelectorAll('.net-lobby__player')].map((li) => ({ name: li.querySelector('.net-seat__nm')?.textContent ?? '', verified: !!li.querySelector('.net-verified'), guest: !!li.querySelector('.net-guest'), pad: !!li.querySelector('.pad-mark') })),
  );
  console.log('lobby seats:', JSON.stringify(seats));
  const seat = (n) => seats.find((s) => s.name === n);
  if (!seat('Papa')?.pad || seats.some((s) => s.pad && s.name !== 'Papa')) failures.push(`#68: the lobby does not mark exactly the controller pilot Papa: ${JSON.stringify(seats)}`);
  if (!seat('Alpha')?.verified || seat('Alpha')?.guest) failures.push(`the account pilot Alpha is not shown as verified in the lobby: ${JSON.stringify(seats)}`);
  if (!seat('Bravo')?.guest || seat('Bravo')?.verified) failures.push(`the guest Bravo is not tagged as a guest: ${JSON.stringify(seats)}`);
  if (!seat('Guest-alpha')?.guest || seats.some((s) => s.name.toLowerCase() === 'alpha' && s.name !== 'Alpha')) failures.push(`the guest who asked for "alpha" is not shown as Guest-alpha: ${JSON.stringify(seats)}`);
  if (seats.filter((s) => s.verified).length !== 1) failures.push(`exactly one verified seat expected: ${JSON.stringify(seats)}`);
  // #38: other players' seats carry Mute / Block / Report, your own does not. Bravo mutes the
  // guest Guest-alpha: the seat says so and the choice is kept in this browser's settings.
  const modButtons = await A.evaluate(() =>
    [...document.querySelectorAll('.net-lobby__player')].map((li) => ({ name: li.querySelector('.net-seat__nm')?.textContent ?? '', acts: [...li.querySelectorAll('.net-seat__mod [data-net]')].map((b) => b.dataset.net).join(',') })),
  );
  console.log('lobby moderation buttons:', JSON.stringify(modButtons));
  for (const m of modButtons) {
    if (m.name === 'Alpha' ? m.acts !== '' : m.acts !== 'mute,block,report') failures.push(`lobby seat buttons for ${m.name} on Alpha's page: "${m.acts}"`);
  }
  let muteCheck = null;
  try {
    await B.click('.net-lobby__player:has(.net-seat__nm:text-is("Guest-alpha")) [data-net="mute"]', { timeout: 3000 });
    muteCheck = await B.evaluate(() => {
      const li = [...document.querySelectorAll('.net-lobby__player')].find((x) => x.querySelector('.net-seat__nm')?.textContent === 'Guest-alpha');
      const keys = Object.keys(localStorage).filter((k) => /profile/i.test(k));
      const stored = keys.map((k) => localStorage.getItem(k) ?? '').join(' ');
      return { badge: li?.querySelector('.net-muted')?.textContent ?? null, stored: /"muted":\[[^\]]*"guest-alpha"/.test(stored) };
    });
  } catch (e) {
    muteCheck = { error: String(e).slice(0, 200) };
  }
  console.log('Bravo mutes Guest-alpha:', JSON.stringify(muteCheck));
  if (!muteCheck || muteCheck.badge !== 'Muted' || !muteCheck.stored) failures.push(`muting in the lobby did not show or was not kept: ${JSON.stringify(muteCheck)}`);
  const charlieNotice = await C.evaluate(() => document.querySelector('.net-lobby')?.textContent ?? '');
  if (!/registered pilot/.test(charlieNotice)) failures.push(`Charlie was not told why the name "alpha" became Guest-alpha: ${JSON.stringify(charlieNotice.slice(0, 300))}`);

  // Issue #23: the loading screen lists both rosters and the objective, shows who is still loading,
  // and the room holds the countdown until everyone has loaded. Charlie's CPU runs 4x slower while
  // the match loads, so the others wait for him; every player then gets the whole countdown.
  for (const p of [A, B, C]) {
    await p.evaluate(() => {
      const seen = (window.__loadSeen = { rows: 0, goal: '', waits: [], statuses: [], first: null, loadMs: null, shownAt: null });
      const look = () => {
        const el = document.querySelector('.by-loading');
        if (el) {
          seen.shownAt ??= performance.now();
          seen.rows = Math.max(seen.rows, el.querySelectorAll('.by-loading__team li').length);
          seen.goal ||= el.querySelector('.by-loading__goal')?.textContent ?? '';
          const w = el.querySelector('.by-loading__wait')?.textContent ?? '';
          if (w && !seen.waits.includes(w.replace(/\d+ s$/, 'N s'))) seen.waits.push(w.replace(/\d+ s$/, 'N s'));
          for (const li of el.querySelectorAll('li[data-status]')) if (li.dataset.status && !seen.statuses.includes(li.dataset.status)) seen.statuses.push(li.dataset.status);
        }
        const g = window.__game;
        // The countdown as this player first sees it: once the first snapshot is applied.
        if (!seen.first && g?.state === 'match' && g.world && (g.game.netDebug?.stats.snapshots ?? 0) > 0) {
          seen.first = { phase: g.world.mode.phase, timer: Math.round(g.world.mode.timer * 10) / 10 };
          seen.loadMs = seen.shownAt === null ? null : Math.round(performance.now() - seen.shownAt);
        }
        if (!seen.first) setTimeout(look, 50);
      };
      look();
    });
  }
  const throttle = await C.context().newCDPSession(C);
  await throttle.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  for (const p of [A, B, C]) await p.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 60000 });
  await C.waitForFunction(() => !!window.__loadSeen.first, null, { timeout: 10000 }).catch(() => {});
  await throttle.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  for (const p of [A, B]) await p.waitForFunction(() => !!window.__loadSeen.first, null, { timeout: 10000 }).catch(() => {});
  const loadSeen = {};
  for (const [n, p] of Object.entries({ Alpha: A, Bravo: B, Charlie: C })) loadSeen[n] = await p.evaluate(() => window.__loadSeen);
  console.log('#23 loading screens:', JSON.stringify(loadSeen));
  for (const [n, s] of Object.entries(loadSeen)) {
    if (s.rows !== 10 || s.goal.length < 10) failures.push(`#23: ${n}'s loading screen showed ${s.rows} roster lines and objective ${JSON.stringify(s.goal)}`);
    const late = s.waits.some((w) => /bot flies your robot/.test(w));
    // Everyone gets the whole countdown (5 s), less a snapshot or two, unless the room had to start without them.
    if (!late && !(s.first?.phase === 'countdown' && s.first.timer >= 3.5)) failures.push(`#23: ${n} came into the battle at ${JSON.stringify(s.first)}, not at the start of the countdown`);
  }
  if (![loadSeen.Alpha, loadSeen.Bravo].some((s) => s.waits.some((w) => /^Waiting for 1 player/.test(w)) && s.statuses.includes('loading') && s.statuses.includes('ready'))) {
    failures.push('#23: neither Alpha nor Bravo was shown "Waiting for 1 player…" with the others\' ready / loading marks while Charlie loaded');
  }
  const info = async (p) =>
    p.evaluate(() => {
      const g = window.__game;
      const w = g.world;
      if (!w) return { state: g.state };
      const alive = (t) => w.robots.filter((r) => r.alive && r.team === t).length;
      const nd = g.game.netDebug;
      if (nd) window.__lastNet = { ...nd.stats, big: nd.stats.big.map((b) => b.slice(1)) };
      return { state: g.state, id: g.localId, tick: w.tick, phase: w.mode.phase, alive: `${alive('red')}v${alive('blue')}`, timer: Math.round(w.mode.timer), corr: nd ? +nd.stats.maxCorrection.toFixed(3) : null, under: nd?.stats.interpUnderruns };
    });
  const charlieId = (await info(C)).id;
  console.log('robot ids', (await info(A)).id, (await info(B)).id, charlieId);
  // #80: if Alpha's or Bravo's robot is destroyed, the death recap names the killer and weapon of the
  // robotDestroyed event the page received, the card shows, and the kill cam lasts at most 3 s and
  // never runs while the robot is alive. Watched every frame; checked after the match.
  for (const p of [A, B]) await p.evaluate(deathWatch);
  const quickRoom = (await status()).rooms.find((r) => r.kind === 'quick')?.id ?? null;

  // Every system line Alpha's kill feed shows during the match (rows fade after a few seconds).
  await A.evaluate(() => {
    window.__sys = [];
    const note = () => {
      for (const e of document.querySelectorAll('.feed-row.sys')) if (!window.__sys.includes(e.textContent)) window.__sys.push(e.textContent);
    };
    new MutationObserver(note).observe(document.body, { subtree: true, childList: true });
  });
  const sysLines = () => A.evaluate(() => window.__sys.join(' | '));
  // #25 late joiner: Echo opens the game during the match and presses Quick match (deep link);
  // with no lobby waiting, Echo takes over a living bot in this match (its first 60 s).
  let echoPage = null;
  let echoCheck = null;
  const errorsE = [];
  const echoOpening = (async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const E = await ctx.newPage();
    E.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errorsE.push(`[${m.type()}] ${m.text()}`));
    E.on('pageerror', (e) => errorsE.push(`[pageerror] ${e.message}`));
    await E.goto(new URL(`/?online=1&lobby=quick&autoplay=1&name=Echo&server=${encodeURIComponent(ws)}`, base).href);
    echoPage = E;
  })().catch((e) => (echoCheck = { error: String(e).slice(0, 300) }));

  const t0 = Date.now();
  let shot = false;
  let closedC = false;
  let charlieCheck = null;
  let rejoinCheck = null;
  let killCheck = null;
  let chatCheck = null;
  let quickMenu = null;
  let disarmedAt = null;
  let endedAt = null;
  let last = {};
  while ((Date.now() - t0) / 1000 < maxSeconds) {
    await new Promise((r) => setTimeout(r, 3000));
    const a = await info(A);
    const b = await info(B);
    last = { a, b };
    console.log(JSON.stringify(last));
    const secs = (Date.now() - t0) / 1000;
    if (!shot && a.phase === 'active' && secs > 18) {
      await A.screenshot({ path: `${out}/battle-alpha.png` });
      await B.screenshot({ path: `${out}/battle-bravo.png` });
      shot = true;
      // Chat: Enter opens the line, Tab switches to ALL, Enter sends; markup stays text.
      await A.keyboard.press('Enter');
      await A.keyboard.type('hello <b>everyone</b>');
      await A.keyboard.press('Tab');
      await A.screenshot({ path: `${out}/chat-alpha.png` });
      await A.keyboard.press('Enter');
      await new Promise((r) => setTimeout(r, 1200));
      chatCheck = await B.evaluate(() => {
        const rows = [...document.querySelectorAll('.feed-row')];
        const row = rows.find((e) => e.textContent.includes('hello'));
        return { text: row?.textContent ?? null, parsedTags: row ? row.querySelectorAll('b').length : -1 };
      });
      await B.screenshot({ path: `${out}/chat-bravo.png` });
      console.log('chat on Bravo:', JSON.stringify(chatCheck));
      // #21: Esc online opens a menu (the battle goes on), with the scoreboard; quick play has no invite.
      await A.keyboard.press('Escape');
      await A.waitForTimeout(400);
      quickMenu = await A.evaluate(escMenuView);
      await A.screenshot({ path: `${out}/esc-menu-quick.png` });
      const tick0 = await A.evaluate(() => window.__game.world.tick);
      await A.waitForTimeout(600);
      quickMenu.ticking = (await A.evaluate(() => window.__game.world.tick)) > tick0;
      // #38: the online board has Mute / Report for the other pilots; Alpha reports Bravo.
      quickMenu.reportButtons = await A.evaluate(() => [...document.querySelectorAll('.g-pause [data-action="report"]')].map((b) => b.dataset.pilot));
      try {
        await A.click('.g-pause [data-action="report"][data-pilot="Bravo"]', { timeout: 3000 });
        await A.click('.net-report [data-reason="cheating"]', { timeout: 3000 });
        await A.waitForFunction(() => [...document.querySelectorAll('.feed-row')].some((e) => /report was sent/i.test(e.textContent)), null, { timeout: 5000 });
        quickMenu.reported = true;
      } catch (e) {
        quickMenu.reported = String(e).slice(0, 200);
      }
      await A.click('.g-pause [data-action="resume"]');
      console.log('Esc menu (quick play):', JSON.stringify(quickMenu));
    }
    if (disarmedAt === null && a.phase === 'active' && secs > 30) {
      // #80: Bravo stops firing and walks at the nearest enemy it can see (its own autoplay paths it
      // for 2 s whenever it is stuck), so it is destroyed: its death recap and kill cam run online.
      disarmedAt = secs;
      await B.evaluate(() => {
        const g = window.__game.game;
        const brain = g.localBrain;
        if (!brain) return;
        let stuck = 0;
        let unstick = 0;
        g.localBrain = {
          think: (w) => {
            const out = { ...brain.think(w), fireL: false, fireR: false };
            const me = w.getRobot(g.localId);
            let foe = null;
            let best = Infinity;
            for (const r of w.robots) {
              const d = Math.hypot(r.pos[0] - me.pos[0], r.pos[2] - me.pos[2]);
              if (r.alive && r.team !== me.team && r.effects.veil <= 0 && d < best) [foe, best] = [r, d];
            }
            if (!foe || best < 6) return out;
            stuck = Math.hypot(me.vel[0], me.vel[2]) < 0.5 ? stuck + 1 / 60 : 0;
            if (stuck > 1) [stuck, unstick] = [0, 2];
            if (unstick > 0) return (unstick -= 1 / 60), out;
            return { ...out, aimYaw: Math.atan2(foe.pos[0] - me.pos[0], foe.pos[2] - me.pos[2]), aimPitch: 0, moveX: 0, moveY: 1, sprint: true };
          },
        };
      });
    }
    if (a.phase === 'ended' && endedAt === null) endedAt = secs;
    if (!closedC && a.phase === 'active' && secs > 24) {
      // #26: Charlie's socket is killed mid-battle (closed without a status, as a dropped network
      // looks): the connection banner shows within 1 s, the page reconnects by itself and flies the
      // same robot again, and the banner clears once snapshots flow.
      try {
        await C.evaluate(() => {
          const t0 = performance.now();
          const seen = (window.__banner = { firstMs: null, kinds: [], texts: [] });
          window.__oldDriver = window.__game.game.driver;
          window.__bannerWatch = setInterval(() => {
            const b = document.querySelector('.net-banner');
            if (!b || b.hidden) return;
            seen.firstMs ??= Math.round(performance.now() - t0);
            if (!seen.kinds.includes(b.dataset.kind)) seen.kinds.push(b.dataset.kind);
            const t = b.querySelector('.net-banner__text')?.textContent ?? '';
            if (!seen.texts.includes(t)) seen.texts.push(t);
          }, 50);
          window.__game.game.driver.client.ws.close();
        });
        await C.waitForFunction(() => {
          const g = window.__game;
          return g.state === 'match' && g.game.driver && g.game.driver !== window.__oldDriver && !g.game.driver.lost && g.game.driver.stats.snapshots > 0;
        }, null, { timeout: 30000 });
        await new Promise((r) => setTimeout(r, 1500));
        const back = (await status()).rooms.find((r) => r.id === quickRoom)?.robots.find((r) => r.id === charlieId);
        killCheck = await C.evaluate(() => {
          clearInterval(window.__bannerWatch);
          const b = document.querySelector('.net-banner');
          return { ...window.__banner, after: b && !b.hidden ? b.dataset.kind : 'none', id: window.__game.localId, stored: window.__game.profile.data.pendingBattles.length };
        });
        killCheck.piloted = back?.piloted;
        await C.screenshot({ path: `${out}/battle-after-reconnect.png` });
      } catch (e) {
        killCheck = { error: String(e).slice(0, 300), banner: await C.evaluate(() => window.__banner).catch(() => null) };
      }
      console.log('killed socket, reconnect (#26):', JSON.stringify(killCheck));
      const st = await status();
      const before = st.rooms[0]?.robots.find((r) => r.id === charlieId);
      // #25: Charlie's page is reloaded (to the address without the quick-play deep link), which
      // drops the connection like a closed tab; Charlie comes back below.
      console.log('reloading Charlie; server says', JSON.stringify(before));
      void C.goto(new URL(`/?autoplay=1&name=alpha&server=${encodeURIComponent(ws)}`, base).href).catch(() => undefined);
      closedC = true;
      await new Promise((r) => setTimeout(r, 1500));
      const s1 = (await status()).rooms[0]?.robots.find((r) => r.id === charlieId);
      await new Promise((r) => setTimeout(r, 4000));
      const s2 = (await status()).rooms[0]?.robots.find((r) => r.id === charlieId);
      const moved = s1 && s2 ? Math.hypot(s1.pos[0] - s2.pos[0], s1.pos[2] - s2.pos[2]) : 0;
      const sys = await A.evaluate(() => [...document.querySelectorAll('.feed-row.sys')].map((e) => e.textContent).join(' | '));
      charlieCheck = { piloted: s2?.piloted, alive: s2?.alive, moved: +moved.toFixed(2), sys };
      console.log('after disconnect:', JSON.stringify(charlieCheck));
      // #25: the reloaded page knows it can rejoin (and holds the stored battle instead of finishing
      // it offline); rejoining flies the same robot again, and the battle stays stored once.
      try {
        await C.waitForFunction(() => window.__game?.game?.rejoinHint?.() != null, null, { timeout: 45000 });
        const hint = await C.evaluate(() => {
          const g = window.__game.game;
          const h = g.rejoinHint();
          return { room: h.room, msLeft: h.msLeft, held: g.heldOnline.size, background: g.background.length };
        });
        // #26: the garage offers it as Rejoin battle under PLAY, counting down; pressing it rejoins.
        await C.waitForSelector('[data-action="rejoin"]', { state: 'visible', timeout: 10000 });
        hint.button = await C.evaluate(() => document.querySelector('[data-action="rejoin"]')?.textContent ?? '');
        await C.screenshot({ path: `${out}/garage-rejoin.png` });
        await C.click('[data-action="rejoin"]');
        await C.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 30000 });
        await new Promise((r) => setTimeout(r, 2000));
        const back = (await status()).rooms.find((r) => r.id === quickRoom)?.robots.find((r) => r.id === charlieId);
        rejoinCheck = {
          hint,
          id: await C.evaluate(() => window.__game.localId),
          piloted: back?.piloted,
          stored: await C.evaluate(() => window.__game.profile.data.pendingBattles.length),
          background: await C.evaluate(() => window.__game.game.background.length),
          feed: await sysLines(),
        };
      } catch (e) {
        rejoinCheck = { error: String(e).slice(0, 300) };
      }
      console.log('rejoin after reload (#25):', JSON.stringify(rejoinCheck));
      await C.context().close();
    }
    if (!echoCheck && echoPage) {
      const e = await echoPage.evaluate(() => ({ state: window.__game?.state, id: window.__game?.localId, robot: window.__game?.world?.getRobot(window.__game.localId)?.name ?? null }));
      if (e.state === 'match') {
        await new Promise((r) => setTimeout(r, 1500));
        const st = (await status()).rooms.find((r) => r.id === quickRoom);
        echoCheck = { ...e, room: st ? quickRoom : null, piloted: st?.robots.find((r) => r.id === e.id)?.piloted, feed: await sysLines() };
        console.log('late joiner (#25):', JSON.stringify(echoCheck));
        await echoPage.context().close();
      }
    }
    if (a.state === 'results' && b.state === 'results') break;
  }
  // A late joiner that never got a seat is let go before the after-match checks count clients.
  await echoOpening;
  if (echoPage && !echoCheck) {
    echoCheck = { error: 'no seat', state: await echoPage.evaluate(() => window.__game?.state).catch(() => null) };
    await echoPage.context().close();
  }

  const results = async (p) =>
    p.evaluate(() => {
      const r = window.__game.game.lastResults;
      return r && { outcome: r.outcome, winner: r.winner, reason: r.reason, rows: r.rows.map((x) => `${x.id}:${x.name}:${x.team}:${x.kills}:${x.damage}:${x.alive}`) };
    });
  await A.screenshot({ path: `${out}/results-alpha.png` });
  await B.screenshot({ path: `${out}/results-bravo.png` });
  const ra = await results(A);
  const rb = await results(B);
  console.log('results Alpha', JSON.stringify(ra));
  console.log('results Bravo', JSON.stringify(rb));
  // #80: the death recap and kill cam of whichever of Alpha and Bravo was destroyed.
  let recapsSeen = 0;
  for (const [n, p] of [['Alpha', A], ['Bravo', B]]) {
    const d = await p.evaluate(() => ({ ...window.__death, recap: window.__game.game.lastRecap && { killer: window.__game.game.lastRecap.killer?.id ?? null, weapon: window.__game.game.lastRecap.weapon.id, rows: window.__game.game.lastRecap.damage.length } }));
    console.log(`#80 death recap (${n}):`, JSON.stringify(d));
    if (d.killCamWhileAlive) failures.push(`#80: ${n}'s kill cam ran while its robot was alive`);
    if (d.killCamMax > 3.25) failures.push(`#80: ${n}'s kill cam lasted ${d.killCamMax.toFixed(2)} s (at most 3 s)`);
    if (!d.event) continue;
    recapsSeen++;
    if (!d.recap || d.recap.killer !== d.event.killerId || d.recap.weapon !== d.event.weaponId) failures.push(`#80: ${n}'s recap does not name the killer and weapon of its robotDestroyed event: ${JSON.stringify(d)}`);
    if (!/^Destroyed by/.test(d.card ?? '')) failures.push(`#80: ${n}'s death recap card did not show: ${JSON.stringify(d.card)}`);
  }
  if (!recapsSeen) {
    // A match can end soon after Bravo is disarmed (an objective, the last enemy): then it is only logged.
    const ranOn = disarmedAt === null ? 0 : (endedAt ?? (Date.now() - t0) / 1000) - disarmedAt;
    if (ranOn > 120) failures.push(`#80: Bravo stopped firing for ${Math.round(ranOn)} s and was never destroyed: the recap was not exercised online`);
    else console.log(`#80: neither Alpha nor Bravo was destroyed (the match ended ${Math.round(ranOn)} s after Bravo stopped firing); the recap was not exercised online`);
  }
  // #24: the results tables mark the bots (the fill bots, never Alpha or Bravo) — and Charlie
  // ("Guest-alpha"), who disconnected mid-match so that a bot flew the robot.
  const resultBots = await A.evaluate(() => [...document.querySelectorAll('.g-results .g-res__row')].filter((row) => row.querySelector('.g-res__bot')).map((row) => (row.querySelector('.g-res__name')?.textContent ?? '').replace(/^MVP\s*/, '')));
  console.log('results Alpha BOT rows', JSON.stringify(resultBots));
  if (!resultBots.length || resultBots.some((n) => /^(Alpha|Bravo)\b/.test(n))) failures.push(`results BOT marks: ${JSON.stringify(resultBots)}`);
  if (closedC && !resultBots.some((n) => n.startsWith('Guest-alpha'))) failures.push(`results do not mark the pilot who left (Guest-alpha) as BOT: ${JSON.stringify(resultBots)}`);
  // #39: the server paid Alpha's pilot account; its results show that reward; Bravo's browser paid Bravo.
  const payA = await A.evaluate(async () => {
    const r = window.__game.game.lastResults;
    const hist = await window.__game.account.recentMatches();
    return {
      paidByServer: r?.paidByServer === true,
      credits: r?.reward?.credits ?? null,
      xp: r?.reward?.xp ?? null,
      marked: !!document.querySelector('.g-results .g-res__rewards[data-paid="server"]'),
      history: hist ? hist.map((m) => ({ mode: m.match.mode, credits: m.you.credits, outcome: m.you.outcome })) : null,
    };
  });
  const payB = await B.evaluate(() => {
    const r = window.__game.game.lastResults;
    return { paidByServer: r?.paidByServer === true, credits: r?.reward?.credits ?? null };
  });
  console.log('#39 rewards: Alpha', JSON.stringify(payA), 'Bravo', JSON.stringify(payB));
  if (!payA.paidByServer || !(payA.credits > 0) || !payA.marked) failures.push(`#39: Alpha's results do not show the server's reward: ${JSON.stringify(payA)}`);
  if (payA.history?.length !== 1 || payA.history[0].credits !== payA.credits || payA.history[0].outcome !== ra?.outcome) failures.push(`#39: Alpha's match history does not list the match with what it paid: ${JSON.stringify(payA)}`);
  if (payB.paidByServer || !(payB.credits > 0)) failures.push(`#39: Bravo (a guest) should be paid by its own browser: ${JSON.stringify(payB)}`);
  for (const [n, p] of [['Alpha', A], ['Bravo', B]]) {
    const st = await p.evaluate(() => window.__lastNet ?? null);
    if (st) console.log(`${n} prediction (autoplay pilot): ${st.corrections} corrections, mean ${(st.sumCorrection / Math.max(1, st.corrections)).toFixed(3)} m, max ${st.maxCorrection.toFixed(3)} m, max visual step ${st.maxCorrectionStep.toFixed(3)} m/frame, interpolation underrun frames ${st.interpUnderruns}, snapshots ${st.snapshots}; last big [m, replayed]: ${JSON.stringify(st.big)}`);
  }

  // #20, quick play: the results offer Queue again (first) and Garage; Queue again is one click
  // into a new quick-play lobby; Garage disconnects. Alpha then leaves that lobby before it starts.
  /** Runs in the page: the results screen's buttons ("action" or "action:off") and its line. */
  const resultsChoices = (p) =>
    p.evaluate(() => ({
      buttons: [...document.querySelectorAll('.g-results [data-choice]')].map((b) => `${b.dataset.choice}${b.disabled ? ':off' : ''}`),
      line: document.querySelector('.g-results .g-res__line')?.textContent ?? null,
    }));
  let quickAfter = null;
  if (ra && rb) {
    try {
      for (const p of [A, B]) await p.waitForSelector('.g-results [data-choice="queue"]:not([disabled])', { timeout: 15000 });
      quickAfter = { alpha: await resultsChoices(A), bravo: await resultsChoices(B) };
      await A.screenshot({ path: `${out}/results-quick-after.png` });
      await A.click('.g-results [data-choice="queue"]');
      await A.waitForFunction(() => getComputedStyle(document.querySelector('.net-modal')).display !== 'none' && !document.querySelector('.net-lobby').hidden, null, { timeout: 15000 });
      const st = await status();
      quickAfter.newRoom = st.rooms.find((r) => r.kind === 'quick' && r.state === 'lobby' && r.humans === 1)?.id ?? null;
      quickAfter.oldRoomGone = !st.rooms.some((r) => r.id === quickRoom);
      await B.click('.g-results [data-choice="garage"]');
      await B.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 10000 });
      quickAfter.bravoChip = await B.evaluate(() => !document.querySelector('.net-chip')?.hidden);
      await A.click('[data-net="leave"]');
      await A.waitForSelector('.net-browser:not([hidden])', { timeout: 10000 });
      await A.click('.net-browser [data-net="close"]');
      await A.waitForTimeout(1500);
      quickAfter.clientsLeft = (await status()).clients;
      console.log('after quick play (#20):', JSON.stringify(quickAfter));
    } catch (err) {
      failures.push(`#20 quick play after the match: ${err.message ?? err}`);
    }
    // #39: back in the garage, Alpha's Stats list the online match the server recorded.
    try {
      await A.evaluate(() => window.__game.game.garage.show('stats'));
      await A.waitForSelector('[data-matches="1"]', { timeout: 10000 });
      await A.screenshot({ path: `${out}/stats-matches.png` });
      console.log('#39 Stats:', await A.evaluate(() => document.querySelector('.g-matches .g-matches__row[data-match]')?.textContent?.replace(/\s+/g, ' ').trim()));
    } catch (err) {
      failures.push(`#39: Alpha's Stats do not list the online match: ${err.message ?? err}`);
    }
  }

  // #21, custom room: Delta alone creates a 1v1 lobby (a bot fills the other seat), starts it and
  // opens the Esc menu: the room code is shown and Copy invite copies that room's invite link.
  // #20: Delta (autoplay) then plays it to the end, goes Back to lobby and starts a second match there.
  let customMenu = null;
  let customRoom = null;
  let sessionCheck = null;
  let twoMatches = null;
  const errorsD = [];
  try {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
    const D = await ctx.newPage();
    D.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errorsD.push(`[${m.type()}] ${m.text()}`));
    D.on('pageerror', (e) => errorsD.push(`[pageerror] ${e.message}`));
    // The rich profile has a second complete robot (Octopus on platform 2) for the robot swap (#19).
    // Autoplay: the 1v1 must end (one life each) for the second match in the same room (#20).
    await D.goto(new URL(`/?online=1&name=Delta&profile=rich&autoplay=1&server=${encodeURIComponent(ws)}`, base).href);
    await D.click('[data-net="create"]', { timeout: 30000 });
    await D.waitForSelector('.net-code-chip b', { timeout: 15000 });
    await D.click('[data-net="set"][data-k="teamSize"][data-v="1"]');
    await D.waitForFunction(() => /1v1/.test(document.querySelector('.net-lhead__map')?.textContent ?? ''), null, { timeout: 10000 });
    customRoom = await D.textContent('.net-code-chip b');
    // #19: Back to garage keeps the seat; the chip beside PLAY shows the room; picking another
    // robot in the garage reaches the seat within a second; the chip opens the lobby again.
    sessionCheck = { seatBefore: await D.textContent('.net-seat.is-you .net-seat__sub'), seatIcon: await D.evaluate(() => !!document.querySelector('.net-seat.is-you img.net-av--robot')) };
    await D.click('[data-net="hide"]');
    await D.waitForSelector('.net-chip:not([hidden])', { timeout: 5000 });
    Object.assign(sessionCheck, await D.evaluate(() => ({ panelShown: getComputedStyle(document.querySelector('.net-modal')).display !== 'none', chip: document.querySelector('.net-chip')?.innerText.replace(/\s+/g, ' ') ?? '' })));
    const room0 = (await status()).rooms.find((r) => r.id === customRoom);
    sessionCheck.serverKeptSeat = room0?.state === 'lobby' && room0.humans === 1;
    await D.screenshot({ path: `${out}/garage-session-chip.png` });
    const t0swap = Date.now();
    await D.click('[data-action="slot"][data-v="1"]');
    sessionCheck.swapped = await D.waitForFunction(() => /Octopus/.test(document.querySelector('.net-seat.is-you .net-seat__sub')?.textContent ?? ''), null, { timeout: 5000 }).then(
      () => true,
      () => false,
    );
    sessionCheck.swapMs = Date.now() - t0swap;
    // #119: Delta's lobby socket is killed while its panel is closed. A second player (a raw
    // socket, Kilo) keeps the room open meanwhile (an empty lobby closes after 1 s). The chip
    // must say "Reconnecting… attempt n of 3" and Delta be back in the same room within ~11 s,
    // still held in the garage; then Kilo leaves and Delta is the host again.
    try {
      const helloD = await D.evaluate(() => window.__game.game.onlineHello());
      const kilo = new WebSocket(ws);
      const kiloGot = [];
      kilo.onmessage = (e) => kiloGot.push(JSON.parse(e.data));
      kilo.onopen = () => kilo.send(JSON.stringify({ t: 'hello', v: 7, name: 'Kilo', loadout: helloD.loadout, level: 1 }));
      const kiloWait = async (pred, ms = 10000) => {
        for (const t0 = Date.now(); Date.now() - t0 < ms; await new Promise((r) => setTimeout(r, 20))) if (kiloGot.some(pred)) return;
        throw new Error(`Kilo: no answer (${JSON.stringify(kiloGot.slice(-3)).slice(0, 300)})`);
      };
      await kiloWait((m) => m.t === 'rooms');
      kilo.send(JSON.stringify({ t: 'join', room: customRoom }));
      await kiloWait((m) => m.t === 'lobby');
      await D.waitForFunction(() => /2 players/.test(document.querySelector('.net-chip')?.innerText ?? ''), null, { timeout: 5000 });
      await D.evaluate(() => {
        const t0 = performance.now();
        const seen = (window.__chipWatch = { statuses: [], texts: [], backMs: null });
        window.__chipTimer = setInterval(() => {
          const chip = document.querySelector('.net-chip');
          const st = chip?.hidden ? '(hidden)' : (chip?.querySelector('.net-chip__status')?.textContent ?? '');
          const tx = chip?.hidden ? '(hidden)' : (chip?.querySelector('.net-chip__room')?.textContent ?? '');
          if (!seen.statuses.includes(st)) seen.statuses.push(st);
          if (!seen.texts.includes(tx)) seen.texts.push(tx);
          const s = window.__game.game.onlineFlow.session;
          if (seen.backMs === null && s.phase === 'lobby') seen.backMs = Math.round(performance.now() - t0);
        }, 50);
        window.__game.game.onlineFlow.client.ws.close();
      });
      await D.waitForFunction(() => window.__chipWatch.backMs !== null, null, { timeout: 15000 });
      await D.waitForTimeout(300);
      const back = await D.evaluate(() => {
        clearInterval(window.__chipTimer);
        const f = window.__game.game.onlineFlow;
        return { ...window.__chipWatch, room: f.session.lobby?.room ?? null, held: f.session.held, panelShown: getComputedStyle(document.querySelector('.net-modal')).display !== 'none', chip: document.querySelector('.net-chip')?.innerText.replace(/\s+/g, ' ') ?? '' };
      });
      const roomBack = (await status()).rooms.find((r) => r.id === customRoom);
      kilo.close();
      await D.waitForFunction(() => {
        const l = window.__game.game.onlineFlow.session.lobby;
        return !!l && l.host === l.you && /1 player/.test(document.querySelector('.net-chip')?.innerText ?? '');
      }, null, { timeout: 10000 });
      sessionCheck.reconnect = { ...back, serverHumans: roomBack?.humans ?? null, serverState: roomBack?.state ?? null };
    } catch (e) {
      sessionCheck.reconnect = { error: String(e).slice(0, 300), watch: await D.evaluate(() => window.__chipWatch).catch(() => null) };
    }
    console.log('held seat reconnects (#119):', JSON.stringify(sessionCheck.reconnect));
    await D.click('.net-chip__open');
    await D.waitForFunction(() => getComputedStyle(document.querySelector('.net-modal')).display !== 'none' && !document.querySelector('.net-lobby').hidden, null, { timeout: 5000 });
    sessionCheck.seatAfter = await D.textContent('.net-seat.is-you .net-seat__sub');
    sessionCheck.chipHiddenWhileOpen = await D.evaluate(() => document.querySelector('.net-chip').hidden);
    await D.waitForTimeout(400); // the panel's fade-in
    await D.screenshot({ path: `${out}/lobby-robot-swap.png` });
    console.log('session kept in the garage (#19):', JSON.stringify(sessionCheck));
    // issue #22: the controls card sits inside the lobby panel before the match starts
    const lobbyKeys = await D.evaluate(() => document.querySelector('.net-modal .net-box > .net-extra .g-lobbykeys')?.textContent ?? '');
    await D.click('[data-net="start"]');
    await D.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 90000 });
    sessionCheck.battleRobot = await D.evaluate(() => window.__game.world.getRobot(window.__game.localId)?.loadout.name ?? null);
    await D.waitForTimeout(1500);
    await D.evaluate(() => {
      const c = navigator.clipboard;
      const write = c.writeText.bind(c);
      window.__copied = [];
      c.writeText = (t) => (window.__copied.push(t), write(t));
    });
    await D.keyboard.press('Escape');
    await D.waitForTimeout(400);
    customMenu = { ...(await D.evaluate(escMenuView)), lobbyKeys };
    await D.click('.g-pause [data-action="invite"]');
    await D.waitForTimeout(500);
    Object.assign(
      customMenu,
      await D.evaluate(() => ({
        copied: window.__copied,
        copyButton: document.querySelector('.g-pause [data-action="invite"]')?.textContent,
        copyMsg: document.querySelector('.g-pause__copymsg')?.textContent,
        page: location.origin + location.pathname,
      })),
    );
    await D.screenshot({ path: `${out}/esc-menu-custom.png` });
    console.log('Esc menu (custom room):', JSON.stringify(customMenu));
    // #20: back to the battle, played to its end; the results offer Back to lobby, which shows the
    // same room and settings; the host starts a second match in it without entering a code.
    await D.click('.g-pause [data-action="resume"]');
    await D.waitForFunction(() => window.__game.state === 'results', null, { timeout: 300000 });
    await D.waitForSelector('.g-results [data-choice="lobby"]:not([disabled])', { timeout: 15000 });
    twoMatches = { results: await resultsChoices(D) };
    await D.screenshot({ path: `${out}/results-custom-after.png` });
    const roomBack = (await status()).rooms.find((r) => r.id === customRoom);
    twoMatches.serverBack = roomBack ? `${roomBack.state}:${roomBack.humans}` : null;
    await D.click('.g-results [data-choice="lobby"]');
    await D.waitForFunction(() => getComputedStyle(document.querySelector('.net-modal')).display !== 'none' && !document.querySelector('.net-lobby').hidden, null, { timeout: 10000 });
    twoMatches.code = await D.textContent('.net-code-chip b');
    twoMatches.size = await D.textContent('.net-lhead__map');
    twoMatches.seat = await D.textContent('.net-seat.is-you .net-seat__sub');
    await D.waitForTimeout(400); // the panel's fade-in
    await D.screenshot({ path: `${out}/lobby-after-match.png` });
    await D.click('[data-net="start"]');
    await D.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 90000 });
    const second = (await status()).rooms.find((r) => r.id === customRoom);
    twoMatches.second = second ? `${second.state}:${second.humans}` : null;
    twoMatches.secondRobot = await D.evaluate(() => window.__game.world.getRobot(window.__game.localId)?.loadout.name ?? null);
    console.log('two matches in one room (#20):', JSON.stringify(twoMatches));
    await D.waitForTimeout(1000);
    await D.keyboard.press('Escape');
    await D.waitForTimeout(400);
    await D.click('.g-pause [data-action="leave"]');
    await D.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 15000 });
    customMenu.leftToGarage = true;
    await ctx.close();
  } catch (err) {
    failures.push(`custom-room Esc menu scenario: ${err.message ?? err}`);
  }
  // #120 party by link: Foxtrot (a pilot account) makes a party in the garage; Golf (a guest) and
  // Hotel (another account) join by the ?party=CODE link. The strip shows the same three members
  // everywhere; party chat carries a Party tag; Hotel goes into the Test Yard and back and is still
  // in the party; two raw sockets fill it to five and a sixth is refused; a raw socket over the
  // invite limit is refused; Foxtrot's Leave makes Golf (the longest-tenured) the leader; /privacy
  // says parties are memory only.
  let partyCheck = null;
  const errorsP = { Foxtrot: [], Golf: [], Hotel: [] };
  const rawSockets = [];
  try {
    const open = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(base).origin });
      const p = await ctx.newPage();
      p.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errorsP[name].push(`[${m.type()}] ${m.text()}`));
      p.on('pageerror', (e) => errorsP[name].push(`[pageerror] ${e.message}`));
      return p;
    };
    const signUp = async (p, name, link = '') => {
      await p.goto(new URL('/', base).href);
      await p.waitForFunction(() => window.__game?.account?.enabled === true, null, { timeout: 90000 });
      const made = await p.evaluate((n) => window.__game.account.create(n), name);
      if (!made.ok) throw new Error(`${name} could not create the account: ${JSON.stringify(made)}`);
      // #127 signs in to one of these later (new accounts are capped at 3 an hour per address).
      pilotCodes[name] = await p.evaluate(() => window.__game.account.pilotCode);
      await p.goto(new URL(`/${link}`, base).href);
    };
    const strip = (p) =>
      p.evaluate(() => {
        const s = document.querySelector('.party-strip');
        return {
          state: s?.dataset.state ?? null,
          hidden: s?.hidden ?? null,
          title: s?.querySelector('.party-strip__title')?.textContent ?? null,
          code: s?.querySelector('.party-code')?.textContent ?? null,
          members: [...(s?.querySelectorAll('.party-member') ?? [])].map((li) => ({ name: li.querySelector('.party-member__name')?.textContent ?? '', leader: li.classList.contains('is-leader'), you: li.classList.contains('is-you'), ok: !!li.querySelector('.party-member__ok') })),
          lines: [...(s?.querySelectorAll('.party-line') ?? [])].map((l) => ({ tag: l.querySelector('.party-tag')?.textContent ?? null, text: l.textContent })),
        };
      });
    const F = await open('Foxtrot');
    await signUp(F, 'Foxtrot');
    await F.waitForSelector('.party-strip__make:not([disabled])', { timeout: 60000 });
    await F.click('.party-strip__make');
    await F.waitForSelector('.party-strip[data-state="party"] .party-code', { timeout: 15000 });
    const made = await strip(F);
    const code = made.code;
    await F.click('.party-strip__copy');
    await F.waitForTimeout(300);
    const copied = await F.evaluate(() => navigator.clipboard.readText().catch(() => null));
    const G = await open('Golf');
    await G.goto(new URL(`/?party=${code}&name=Golf`, base).href);
    await G.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 2, null, { timeout: 60000 });
    const H = await open('Hotel');
    await signUp(H, 'Hotel', `?party=${code}`);
    for (const p of [F, G, H]) await p.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 3, null, { timeout: 60000 });
    partyCheck = { code, copied, made, foxtrot: await strip(F), golf: await strip(G), hotel: await strip(H) };
    // Party chat: Golf says hello; it shows on Foxtrot's strip with the Party tag.
    await G.fill('.party-strip__input', 'hello party <b>!</b>');
    await G.press('.party-strip__input', 'Enter');
    await F.waitForFunction(() => [...document.querySelectorAll('.party-line')].some((l) => l.textContent.includes('hello party')), null, { timeout: 10000 });
    partyCheck.chat = (await strip(F)).lines.find((l) => l.text.includes('hello party')) ?? null;
    partyCheck.chatTags = await F.evaluate(() => document.querySelectorAll('.party-line b b, .party-line__from + b').length);
    await F.screenshot({ path: `${out}/party-strip.png` });
    // Hotel leaves the garage for the Test Yard and comes back: still in the party.
    await H.click('[data-action="testyard"]');
    await H.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 90000 });
    partyCheck.stripHiddenInBattle = await H.evaluate(() => getComputedStyle(document.querySelector('.party-strip')).display === 'none' || document.querySelector('.g-root').style.display === 'none');
    await H.waitForTimeout(1500);
    await H.evaluate(() => window.__game.game.leaveBattle());
    await H.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 30000 });
    await H.waitForTimeout(500);
    partyCheck.hotelBack = await strip(H);
    // #122: Golf (a guest: the party token is in the tab's sessionStorage) reloads the garage, then
    // goes into an online quick match and reloads mid-match: both times the page comes back in
    // the party, as the same member, with Foxtrot still leading.
    const backInParty = async (label) => {
      await G.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 3 && !document.querySelector('.party-strip .party-member.is-away'), null, { timeout: 30000 });
      partyCheck[label] = await strip(G);
    };
    await G.reload();
    await backInParty('golfReloadGarage');
    // #121: a member never queues alone, so Foxtrot (the leader) queues the party: PLAY -> Quick
    // match pulls Golf and Hotel into the same online match.
    await F.waitForFunction(() => /Everyone is ready/.test(document.querySelector('.party-strip__wait')?.textContent ?? ''), null, { timeout: 15000 });
    await F.click('[data-action="play"]');
    await F.click('[data-play="quick"]');
    await G.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 90000 });
    await G.waitForTimeout(1000);
    partyCheck.golfInMatchBeforeReload = await G.evaluate(() => window.__game.state);
    // The reload lands in the garage (Rejoin battle is offered there), not in a new quick lobby.
    await G.evaluate(() => history.replaceState(null, '', '/?name=Golf'));
    await G.reload();
    await backInParty('golfReloadMatch');
    await G.waitForFunction(() => window.__game?.state === 'garage', null, { timeout: 30000 });
    // Foxtrot and Hotel leave that match the same way (a reload: their play sockets close), back in the garage and the party.
    for (const p of [F, H]) {
      await p.waitForFunction(() => window.__game?.state === 'match', null, { timeout: 60000 });
      await p.evaluate(() => history.replaceState(null, '', '/'));
      await p.reload();
      await p.waitForFunction(() => window.__game?.state === 'garage' && document.querySelectorAll('.party-strip .party-member').length === 3 && !document.querySelector('.party-strip .party-member.is-away'), null, { timeout: 60000 });
    }
    partyCheck.foxtrotAfterReloads = await strip(F);
    // Two raw sockets fill the party to five; a sixth is refused.
    const raw = (name) =>
      new Promise((res, rej) => {
        const s = new WebSocket(ws);
        const got = [];
        s.onmessage = (e) => got.push(JSON.parse(e.data));
        s.onopen = () => s.send(JSON.stringify({ t: 'hello', v: 7, name, idle: true }));
        s.onerror = () => rej(new Error(`${name}: socket error`));
        rawSockets.push(s);
        const wait = (pred, ms = 5000) =>
          new Promise((ok, no) => {
            const t0 = Date.now();
            const iv = setInterval(() => {
              const m = got.find(pred);
              if (m) return clearInterval(iv), ok(m);
              if (Date.now() - t0 > ms) return clearInterval(iv), no(new Error(`${name}: no answer (${JSON.stringify(got.slice(-3))})`));
            }, 20);
          });
        const sock = { s, got, wait, send: (m) => s.send(JSON.stringify(m)) };
        wait((m) => m.t === 'party').then(() => res(sock), rej);
      });
    const india = await raw('India');
    india.send({ t: 'party', op: 'join', code });
    await india.wait((m) => m.t === 'party' && m.view);
    const juliet = await raw('Juliet');
    juliet.send({ t: 'party', op: 'join', code });
    await juliet.wait((m) => m.t === 'party' && m.view?.members.length === 5);
    const kilo = await raw('Kilo');
    kilo.send({ t: 'party', op: 'join', code });
    partyCheck.sixth = await kilo.wait((m) => m.t === 'denied');
    await F.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 5, null, { timeout: 10000 });
    partyCheck.fullTitle = (await strip(F)).title;
    // Invites over the limit: Kilo makes parties and new codes until refused.
    let refusedAt = null;
    for (let i = 1; i <= 12 && refusedAt === null; i++) {
      kilo.got.length = 0;
      kilo.send({ t: 'party', op: i === 1 ? 'create' : 'code' });
      const m = await kilo.wait((x) => (x.t === 'party' && x.view) || x.t === 'denied');
      if (m.t === 'denied') refusedAt = { n: i, code: m.code, message: m.message };
    }
    partyCheck.inviteLimit = refusedAt;
    // #122: a closed socket keeps its place for 5 minutes, so the raw pilots leave first.
    for (const s of rawSockets.splice(0)) {
      s.send(JSON.stringify({ t: 'party', op: 'leave' }));
      s.close();
    }
    await F.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 3, null, { timeout: 10000 });
    // Foxtrot leaves: Golf, the longest-tenured, leads now.
    await F.click('.party-strip__more');
    await F.click('.party-strip [data-party="leave"]');
    await F.waitForSelector('.party-strip[data-state="none"]', { timeout: 10000 });
    await G.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 2, null, { timeout: 10000 });
    partyCheck.afterLeave = { golf: await strip(G), hotel: await strip(H) };
    // Golf, now leading, makes a new code (Hotel's strip shows it) and removes Hotel.
    await G.click('.party-strip__more');
    await G.click('.party-strip [data-party="code"]');
    for (const p of [G, H]) await p.waitForFunction((old) => document.querySelector('.party-code')?.textContent !== old, code, { timeout: 10000 });
    partyCheck.newCode = { golf: (await strip(G)).code, hotel: (await strip(H)).code };
    await G.click('.party-member:has(.party-member__name:text-is("Hotel")) [data-party="kick"]');
    await H.waitForSelector('.party-strip[data-state="none"]', { timeout: 10000 });
    await G.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 1, null, { timeout: 10000 });
    partyCheck.kicked = { golf: await strip(G), hotelToast: await H.evaluate(() => [...document.querySelectorAll('.by-toast, .g-toast, [class*="toast"]')].map((t) => t.textContent).join(' | ')) };    const privacy = await (await fetch(`${http}/privacy`)).text();
    partyCheck.serverParties = (await status()).parties;
    partyCheck.privacy = /Parties[^.]*memory only/i.test(privacy.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
    partyCheck.logs = serverLog.filter((l) => l.includes('[party'));
    await G.screenshot({ path: `${out}/party-after-leave.png` });
    // #122: a ?party= link opened in a second tab of Golf's browser is joined through the first
    // tab (BroadcastChannel); the second tab connects no party socket of its own.
    const lima = await raw('Lima');
    lima.send({ t: 'party', op: 'create' });
    const limaCode = (await lima.wait((m) => m.t === 'party' && m.view)).view.code;
    const G2 = await G.context().newPage();
    G2.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errorsP.Golf.push(`[tab 2 ${m.type()}] ${m.text()}`));
    G2.on('pageerror', (e) => errorsP.Golf.push(`[tab 2 pageerror] ${e.message}`));
    await G2.goto(new URL(`/?party=${limaCode}&name=Golf`, base).href);
    const joinedThere = await lima.wait((m) => m.t === 'party' && m.view?.members.length === 2, 30000);
    await G.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 2, null, { timeout: 10000 });
    await G2.waitForTimeout(800);
    partyCheck.secondTab = {
      lima: joinedThere.view.members.map((m) => m.name),
      golfTab1: await strip(G),
      tab2: await strip(G2),
      tab2Toast: await G2.evaluate(() => [...document.querySelectorAll('.by-toast, .g-toast, [class*="toast"]')].map((t) => t.textContent).join(' | ')),
    };
    for (const s of rawSockets.splice(0)) {
      s.send(JSON.stringify({ t: 'party', op: 'leave' }));
      s.close();
    }
    console.log('#120 party by link:', JSON.stringify(partyCheck));
    for (const p of [F, G, H]) await p.context().close();
  } catch (err) {
    failures.push(`#120 party scenario: ${err.message ?? err}`);
    for (const s of rawSockets) s.close();
  }
  if (!partyCheck) failures.push('#120: the party check did not run');
  else {
    const c = partyCheck;
    const roster = (s) => s?.members.map((m) => `${m.leader ? '*' : ''}${m.name}${m.ok ? '+' : ''}`).join(',');
    if (!/^[0-9A-Z]{6}$/.test(c.code ?? '')) failures.push(`#120: the party code is ${JSON.stringify(c.code)}`);
    if (c.copied !== `${new URL(base).origin}/?party=${c.code}`) failures.push(`#120: Copy invite copied ${JSON.stringify(c.copied)}`);
    for (const [n, s] of [['Foxtrot', c.foxtrot], ['Golf', c.golf], ['Hotel', c.hotel]]) {
      if (roster(s) !== '*Foxtrot+,Golf,Hotel+') failures.push(`#120: ${n}'s strip shows ${roster(s)}, expected *Foxtrot+,Golf,Hotel+`);
      if (s.members.filter((m) => m.you).length !== 1 || !s.members.find((m) => m.you)?.name.startsWith(n)) failures.push(`#120: ${n}'s strip marks ${JSON.stringify(s.members.filter((m) => m.you))} as you`);
      if (s.code !== c.code || s.title !== 'Party 3/5') failures.push(`#120: ${n}'s strip: ${s.title}, code ${s.code}`);
    }
    if (!c.chat || c.chat.tag !== 'Party' || !c.chat.text.includes('Golf:') || !c.chat.text.includes('hello party <b>!</b>') || c.chatTags !== 0) failures.push(`#120: party chat on Foxtrot's strip: ${JSON.stringify(c.chat)} (${c.chatTags} parsed tags)`);
    if (!c.stripHiddenInBattle) failures.push('#120: the party strip showed over the Test Yard');
    if (roster(c.hotelBack) !== '*Foxtrot+,Golf,Hotel+') failures.push(`#120: after the Test Yard Hotel's strip shows ${roster(c.hotelBack)}`);
    if (c.sixth?.code !== 'party-full') failures.push(`#120: the sixth pilot was answered ${JSON.stringify(c.sixth)}`);
    if (c.fullTitle !== 'Party 5/5') failures.push(`#120: a full party's strip says ${c.fullTitle}`);
    if (c.inviteLimit?.n !== 11 || c.inviteLimit.code !== 'party-limit') failures.push(`#120: invites over the limit: ${JSON.stringify(c.inviteLimit)}`);
    for (const [n, s] of [['Golf', c.afterLeave?.golf], ['Hotel', c.afterLeave?.hotel]]) if (roster(s) !== '*Golf,Hotel+') failures.push(`#120: after Foxtrot left, ${n}'s strip shows ${roster(s)}, expected Golf leading`);
    if (c.serverParties !== 1) failures.push(`#120: the server has ${c.serverParties} parties, expected 1`);
    if (!/^[0-9A-Z]{6}$/.test(c.newCode?.golf ?? '') || c.newCode.golf === c.code || c.newCode.hotel !== c.newCode.golf) failures.push(`#120: New code: ${JSON.stringify(c.newCode)} (old ${c.code})`);
    if (roster(c.kicked?.golf) !== '*Golf' || !/removed you/.test(c.kicked?.hotelToast ?? '')) failures.push(`#120: after Golf removed Hotel: ${JSON.stringify(c.kicked)}`);
    if (!c.privacy) failures.push('#120: /privacy does not say parties are memory only');
    if ((c.logs ?? []).some((l) => l.includes(c.code) || /Foxtrot|Golf|Hotel/.test(l))) failures.push(`#120: the server log names a party code or pilot: ${JSON.stringify(c.logs)}`);
    // #122: reloads keep the party; a link in a second tab joins through the first.
    for (const k of ['golfReloadGarage', 'golfReloadMatch']) {
      const s = c[k];
      if (roster(s) !== '*Foxtrot+,Golf,Hotel+' || !s.members.find((m) => m.you)?.name.startsWith('Golf')) failures.push(`#122: after ${k === 'golfReloadGarage' ? 'a reload in the garage' : 'a reload mid-match'} Golf's strip shows ${roster(s)} (you: ${JSON.stringify(s?.members.filter((m) => m.you))})`);
    }
    if (c.golfInMatchBeforeReload !== 'match') failures.push(`#122: Golf was not in a match before the mid-match reload (${c.golfInMatchBeforeReload})`);
    if (roster(c.foxtrotAfterReloads) !== '*Foxtrot+,Golf,Hotel+') failures.push(`#122: after Golf's reloads Foxtrot's strip shows ${roster(c.foxtrotAfterReloads)}`);
    const t2 = c.secondTab;
    if (!t2 || t2.lima.join(',') !== 'Lima,Golf' || roster(t2.golfTab1) !== '*Lima,Golf' || t2.tab2.state !== 'none' || !/other tab/.test(t2.tab2Toast)) failures.push(`#122: a link in a second tab: ${JSON.stringify(t2 && { lima: t2.lima, tab1: roster(t2.golfTab1), tab2: t2.tab2.state, toast: t2.tab2Toast })}`);
  }
  for (const [n, e] of Object.entries(errorsP)) if (e.length) failures.push(`${n} console issues:\n  ${e.join('\n  ')}`);
  // #121 party queues together: Lima makes a party; Mike and November (all guests) join by its
  // link. November goes into the Test Yard: Lima's strip and PLAY say "Waiting for
  // November (Practice)", and Mike's Quick match says Lima leads. Back in the garage, Lima's PLAY ->
  // Quick match seats all three on one team of one room (Mike and November are pulled from the
  // garage); a solo player's Quick match goes to the other team; the garage chip carries the party
  // badge. After the match only Lima is offered Queue again; it seats all three on one team again.
  let queueCheck = null;
  const errorsQ = { Lima: [], Mike: [], November: [] };
  try {
    const openQ = async (name) => {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const p = await ctx.newPage();
      p.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errorsQ[name].push(`[${m.type()}] ${m.text()}`));
      p.on('pageerror', (e) => errorsQ[name].push(`[pageerror] ${e.message}`));
      return p;
    };
    const [L, M, N] = [await openQ('Lima'), await openQ('Mike'), await openQ('November')];
    // A guest leader (this address has used up its new accounts for the hour; the account path is
    // covered by tests/partyQueueServer.test.ts).
    await L.goto(new URL('/?name=Lima&autoplay=1', base).href);
    await L.waitForSelector('.party-strip__make:not([disabled])', { timeout: 60000 });
    await L.click('.party-strip__make');
    await L.waitForSelector('.party-strip[data-state="party"] .party-code', { timeout: 15000 });
    const code = await L.textContent('.party-code');
    await M.goto(new URL(`/?party=${code}&name=Mike&autoplay=1`, base).href);
    await M.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 2, null, { timeout: 60000 });
    await N.goto(new URL(`/?party=${code}&name=November&autoplay=1`, base).href);
    for (const p of [L, M, N]) await p.waitForFunction(() => document.querySelectorAll('.party-strip .party-member').length === 3, null, { timeout: 60000 });
    const marks = (p) => p.evaluate(() => [...document.querySelectorAll('.party-member')].map((li) => `${li.querySelector('.party-member__name')?.textContent}:${li.dataset.ready === 'true' ? 'ready' : li.dataset.state}`).join(','));
    const waitLine = (p) => p.evaluate(() => document.querySelector('.party-strip__wait')?.textContent ?? null);
    const quickTile = async (p) => {
      await p.click('[data-action="play"]');
      await p.waitForSelector('[data-play="quick"]', { timeout: 10000 });
      const t = await p.evaluate(() => {
        const b = document.querySelector('[data-play="quick"]');
        return { disabled: !!b?.disabled, reason: b?.querySelector('.g-play__reason')?.textContent ?? null };
      });
      await p.click('[data-play-close]');
      return t;
    };
    queueCheck = { code, marksBefore: await marks(L) };
    // November goes into the Test Yard: the party waits for them.
    await N.click('[data-action="testyard"]');
    await N.waitForFunction(() => window.__game?.state === 'match' && window.__game.world, null, { timeout: 90000 });
    await L.waitForSelector('.party-member[data-state="practice"]', { timeout: 10000 });
    queueCheck.marksPractice = await marks(L);
    queueCheck.waitPractice = await waitLine(L);
    queueCheck.limaTilePractice = await quickTile(L);
    queueCheck.mikeTile = await quickTile(M);
    await N.evaluate(() => window.__game.game.leaveBattle());
    await N.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 30000 });
    await L.waitForFunction(() => /Everyone is ready/.test(document.querySelector('.party-strip__wait')?.textContent ?? ''), null, { timeout: 10000 });
    queueCheck.waitReady = await waitLine(L);
    // A quick match still in its first minute (the #122 step's) would take the party in by
    // backfill (#25), which is right but not what this scenario looks at: wait until none is.
    for (let i = 0; i < 120; i++) {
      const open = (await status()).rooms.some((r) => r.kind === 'quick' && (r.state === 'lobby' || r.state === 'starting' || (r.state === 'running' && r.tick < 75 * 60)));
      if (!open) break;
      await L.waitForTimeout(1000);
    }
    // Lima's PLAY -> Quick match takes the whole party.
    await L.click('[data-action="play"]');
    await L.click('[data-play="quick"]');
    for (const p of [L, M, N]) await p.waitForFunction(() => !document.querySelector('.net-lobby')?.hidden && document.querySelectorAll('.net-lobby__player').length >= 3, null, { timeout: 30000 });
    const seated = (p) =>
      p.evaluate(() => {
        const out = {};
        for (const t of ['red', 'blue']) for (const n of document.querySelectorAll(`.net-team--${t} .net-seat__nm`)) out[n.textContent] = t;
        return out;
      });
    queueCheck.first = { lima: await seated(L), mike: await seated(M), november: await seated(N) };
    // The garage chip carries the party badge (the quick lobby starts on its own in a few seconds).
    await L.click('[data-net="hide"]');
    await L.waitForSelector('.net-chip:not([hidden])', { timeout: 5000 });
    queueCheck.chip = await L.evaluate(() => document.querySelector('.net-chip')?.innerText.replace(/\s+/g, ' ') ?? '');
    await L.screenshot({ path: `${out}/party-queue-chip.png` });
    // A solo player's Quick match: the same room, the other team.
    const loadout = await L.evaluate(() => window.__game.profile.loadout);
    queueCheck.solo = await new Promise((res) => {
      const s = new WebSocket(ws);
      const done = (v) => (clearTimeout(timer), s.close(), res(v));
      const timer = setTimeout(() => done({ error: 'no lobby' }), 8000);
      s.onopen = () => s.send(JSON.stringify({ t: 'hello', v: 7, name: 'Oscar', loadout, level: 1 }));
      s.onmessage = (e) => {
        const m = JSON.parse(e.data);
        if (m.t === 'rooms') s.send(JSON.stringify({ t: 'quick' }));
        if (m.t === 'lobby') {
          const team = ['red', 'blue'].find((t) => m.lobby.teams[t].some((x) => x.kind === 'human' && x.id === m.lobby.you));
          done({ room: m.lobby.room, team });
        }
      };
      s.onerror = () => done({ error: 'socket error' });
    });
    queueCheck.firstRoom = (await status()).rooms.find((r) => r.kind === 'quick' && r.humans >= 3)?.id ?? null;
    // The match, played to its end by the three autoplay pilots and the bots.
    for (const p of [L, M, N]) await p.waitForFunction(() => window.__game.state === 'results', null, { timeout: 420000 });
    await L.waitForSelector('.g-results [data-choice="queue"]:not([disabled])', { timeout: 15000 });
    await M.waitForFunction(() => /leads your party/.test(document.querySelector('.g-results .g-res__line')?.textContent ?? ''), null, { timeout: 15000 });
    queueCheck.results = { lima: await resultsChoices(L), mike: await resultsChoices(M), november: await resultsChoices(N) };
    await M.screenshot({ path: `${out}/party-results-member.png` });
    // Lima's Queue again: all three seated together again (the members leave their results by themselves).
    await L.click('.g-results [data-choice="queue"]');
    for (const p of [L, M, N]) await p.waitForFunction(() => window.__game.state === 'garage' && !document.querySelector('.net-lobby')?.hidden && document.querySelectorAll('.net-lobby__player').length >= 3, null, { timeout: 30000 });
    queueCheck.again = { lima: await seated(L), mike: await seated(M), november: await seated(N) };
    queueCheck.againRoom = (await status()).rooms.find((r) => r.kind === 'quick' && r.state === 'lobby' && r.humans === 3)?.id ?? null;
    await L.screenshot({ path: `${out}/party-queue-again.png` });
    console.log('#121 party queues together:', JSON.stringify(queueCheck));
    for (const p of [L, M, N]) await p.context().close();
  } catch (err) {
    failures.push(`#121 party queue scenario: ${err.message ?? err}`);
  }
  if (!queueCheck) failures.push('#121: the party queue check did not run');
  else {
    const q = queueCheck;
    const oneTeam = (s) => !!s && ['Lima', 'Mike', 'November'].every((n) => s[n] && s[n] === s.Lima);
    if (q.marksBefore !== 'Lima:ready,Mike:ready,November:ready') failures.push(`#121: ready marks before: ${q.marksBefore}`);
    if (q.marksPractice !== 'Lima:ready,Mike:ready,November:practice') failures.push(`#121: marks with November in the Test Yard: ${q.marksPractice}`);
    if (q.waitPractice !== 'Waiting for November (Practice)') failures.push(`#121: Lima's strip says ${JSON.stringify(q.waitPractice)}`);
    if (!q.limaTilePractice?.disabled || q.limaTilePractice.reason !== 'Waiting for November (Practice)') failures.push(`#121: Lima's Quick match while November practises: ${JSON.stringify(q.limaTilePractice)}`);
    if (!q.mikeTile?.disabled || !/Lima leads your party/.test(q.mikeTile.reason ?? '')) failures.push(`#121: Mike's Quick match: ${JSON.stringify(q.mikeTile)}`);
    if (!/Everyone is ready/.test(q.waitReady ?? '')) failures.push(`#121: with everyone back Lima's strip says ${JSON.stringify(q.waitReady)}`);
    for (const [n, s] of Object.entries(q.first ?? {})) if (!oneTeam(s)) failures.push(`#121: after Lima's Quick match ${n}'s lobby shows ${JSON.stringify(s)}, expected the party on one team`);
    if (!/Party 3\/5/.test(q.chip ?? '')) failures.push(`#121: the garage chip says ${JSON.stringify(q.chip)}, expected a Party 3/5 badge`);
    if (q.solo?.error || q.solo?.room !== q.firstRoom || q.solo?.team === q.first?.lima?.Lima) failures.push(`#121: the solo player landed ${JSON.stringify(q.solo)} (party room ${q.firstRoom}, party team ${q.first?.lima?.Lima})`);
    if (JSON.stringify(q.results?.lima?.buttons) !== JSON.stringify(['queue', 'garage'])) failures.push(`#121: Lima's results offer ${JSON.stringify(q.results?.lima)}`);
    for (const n of ['mike', 'november']) {
      const r = q.results?.[n];
      if (JSON.stringify(r?.buttons) !== JSON.stringify(['garage']) || !/Lima leads your party/.test(r?.line ?? '')) failures.push(`#121: ${n}'s results: ${JSON.stringify(r)}, expected Garage only and a line that Lima leads`);
    }
    for (const [n, s] of Object.entries(q.again ?? {})) if (!oneTeam(s)) failures.push(`#121: after Queue again ${n}'s lobby shows ${JSON.stringify(s)}`);
    if (!q.againRoom || q.againRoom === q.firstRoom) failures.push(`#121: Queue again: room ${q.againRoom} (first ${q.firstRoom})`);
  }
  for (const [n, e] of Object.entries(errorsQ)) if (e.length) failures.push(`${n} console issues:\n  ${e.join('\n  ')}`);
  // #127: India (a fresh browser signed in to the pilot account Hotel, through the page's own
  // server) sits alone in its custom lobby with the panel closed when the network under the page
  // dies: no close reaches the server, which still holds the dead socket. India must be back in the
  // same room by itself within ~11 s (the reconnect replaces the stale socket; the empty lobby is
  // held meanwhile). Then mid-battle the network dies again: the page reconnects by itself and
  // flies the same robot.
  const dropPilot = 'Hotel';
  const replacedCount = () => serverLog.filter((l) => l.includes(`dropping ${dropPilot} `) && l.includes('another tab or device')).length;
  let dropCheck = null;
  const errorsI = [];
  try {
    const probe = await browser.newContext();
    const ua = await (await probe.newPage()).evaluate(() => navigator.userAgent);
    await probe.close();
    const tag = 'boltyard-netdrop-india';
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, userAgent: `${ua} ${tag}` });
    const I = await ctx.newPage();
    I.on('console', (m) => (m.type() === 'error' || m.type() === 'warning') && errorsI.push(`[${m.type()}] ${m.text()}`));
    I.on('pageerror', (e) => errorsI.push(`[pageerror] ${e.message}`));
    // Signed in to Hotel's account (Hotel's own pages are closed by now): new accounts are capped at
    // 3 an hour per address, and the check has made three.
    await I.goto(new URL('/', base).href);
    await I.waitForFunction(() => window.__game?.account?.enabled === true, null, { timeout: 90000 });
    if (!pilotCodes.Hotel) throw new Error('no pilot code kept for the account Hotel');
    const signed = await I.evaluate(([n, c]) => window.__game.account.login(n, c), [dropPilot, pilotCodes.Hotel]);
    if (!signed.ok) throw new Error(`India could not sign in to ${dropPilot}: ${JSON.stringify(signed)}`);
    await I.goto(new URL('/?online=1&autoplay=1', base).href);
    await I.click('[data-net="create"]', { timeout: 60000 });
    await I.waitForSelector('.net-code-chip b', { timeout: 15000 });
    await I.click('[data-net="set"][data-k="teamSize"][data-v="1"]');
    await I.waitForFunction(() => /1v1/.test(document.querySelector('.net-lhead__map')?.textContent ?? ''), null, { timeout: 10000 });
    const room = await I.textContent('.net-code-chip b');
    dropCheck = { room, verified: await I.evaluate(() => !!document.querySelector('.net-seat.is-you .net-verified')) };
    await I.click('[data-net="hide"]');
    await I.waitForSelector('.net-chip:not([hidden])', { timeout: 5000 });
    await I.evaluate(() => {
      const t0 = performance.now();
      const seen = (window.__dropWatch = { statuses: [], backMs: null });
      window.__dropTimer = setInterval(() => {
        const chip = document.querySelector('.net-chip');
        const st = chip?.hidden ? '(hidden)' : (chip?.querySelector('.net-chip__status')?.textContent ?? '');
        if (!seen.statuses.includes(st)) seen.statuses.push(st);
        if (seen.backMs === null && window.__game.game.onlineFlow.session.phase === 'lobby' && seen.statuses.some((s) => /Reconnecting/.test(s))) seen.backMs = Math.round(performance.now() - t0);
      }, 50);
    });
    const replacedBefore = replacedCount();
    dropCheck.lobbyCut = dropNetwork(tag);
    await I.waitForFunction(() => window.__dropWatch.backMs !== null, null, { timeout: 20000 });
    await I.waitForTimeout(300);
    const lobbyBack = await I.evaluate(() => {
      clearInterval(window.__dropTimer);
      const f = window.__game.game.onlineFlow;
      return { ...window.__dropWatch, room: f.session.lobby?.room ?? null, held: f.session.held, chip: document.querySelector('.net-chip')?.innerText.replace(/\s+/g, ' ') ?? '' };
    });
    const srvRoom = (await status()).rooms.find((r) => r.id === room);
    dropCheck.lobby = { ...lobbyBack, serverState: srvRoom?.state ?? null, serverHumans: srvRoom?.humans ?? null, replaced: replacedCount() - replacedBefore };
    console.log('signed-in network drop in a solo lobby (#127):', JSON.stringify(dropCheck.lobby));
    // The battle: started from the lobby; once snapshots flow, the network dies again.
    await I.click('.net-chip__open');
    await I.waitForFunction(() => getComputedStyle(document.querySelector('.net-modal')).display !== 'none' && !document.querySelector('.net-lobby').hidden, null, { timeout: 5000 });
    await I.click('[data-net="start"]');
    await I.waitForFunction(() => window.__game?.state === 'match' && window.__game.game.driver?.stats.snapshots > 0, null, { timeout: 90000 });
    await I.waitForTimeout(3000);
    const robot = await I.evaluate(() => {
      window.__dropDriver = window.__game.game.driver;
      window.__dropT0 = performance.now();
      return window.__game.localId;
    });
    const replacedMid = replacedCount();
    dropCheck.battleCut = dropNetwork(tag);
    await I.waitForFunction(() => {
      const g = window.__game;
      return g.state === 'match' && g.game.driver && g.game.driver !== window.__dropDriver && !g.game.driver.lost && g.game.driver.stats.snapshots > 0;
    }, null, { timeout: 30000 });
    const battleBack = await I.evaluate(() => ({ ms: Math.round(performance.now() - window.__dropT0), id: window.__game.localId, oldLost: window.__dropDriver.lost, oldClose: window.__dropDriver.closeCode }));
    await I.waitForTimeout(1000);
    const piloted = (await status()).rooms.find((r) => r.id === room)?.robots.find((r) => r.id === robot)?.piloted;
    dropCheck.battle = { robot, ...battleBack, piloted, replaced: replacedCount() - replacedMid };
    console.log('signed-in network drop mid-battle (#127):', JSON.stringify(dropCheck.battle));
    await ctx.close();
  } catch (err) {
    failures.push(`#127 signed-in network drop scenario: ${err.message ?? err}`);
    console.log('#127 drop check so far:', JSON.stringify(dropCheck));
  }
  if (dropCheck?.lobby) {
    const d = dropCheck;
    const l = d.lobby;
    if (!d.verified) failures.push('#127: India is not seated as a verified account (the drop would not test a signed-in pilot)');
    if (!(d.lobbyCut >= 1)) failures.push(`#127: the network drop cut ${d.lobbyCut} socket(s) under India's page`);
    if (l.backMs === null || l.backMs > 11500) failures.push(`#127: after the network drop India was back in the lobby after ${l.backMs} ms (within ~11 s expected)`);
    if (l.room !== d.room || l.serverState !== 'lobby' || l.serverHumans !== 1) failures.push(`#127: after the drop India is in ${l.room} (server: ${l.serverState}, ${l.serverHumans} humans), expected ${d.room} with 1`);
    if (!l.held || !l.chip.includes(`Room ${d.room}`) || !/1 player/.test(l.chip)) failures.push(`#127: after the drop the garage shows ${JSON.stringify({ held: l.held, chip: l.chip })}`);
    if (l.replaced !== 1) failures.push(`#127: the server let India's stale lobby socket go ${l.replaced} time(s) as replaced, expected once (not by the 15 s timeout)`);
    const b = d.battle;
    if (!b) failures.push('#127: the mid-battle network drop did not run');
    else {
      if (!(d.battleCut >= 1)) failures.push(`#127: the mid-battle drop cut ${d.battleCut} socket(s)`);
      if (b.id !== b.robot || b.piloted !== true) failures.push(`#127: after the mid-battle drop India flies ${b.id} (was ${b.robot}; server piloted: ${b.piloted})`);
      if (b.ms > 15000) failures.push(`#127: back in the battle after ${b.ms} ms (within 15 s expected)`);
      if (b.oldClose === 4000) failures.push('#127: the dropped page was told its robot moved to another tab (4000)');
      if (b.replaced !== 1) failures.push(`#127: the server let India's stale battle socket go ${b.replaced} time(s) as replaced, expected once`);
    }
  } else if (!failures.some((f) => f.startsWith('#127'))) failures.push('#127: the signed-in network drop check did not run');
  if (errorsI.length) failures.push(`India console issues:\n  ${errorsI.join('\n  ')}`);
  failures.push(...escMenuFailures('Alpha (quick play)', quickMenu, null));
  // #68: Alpha's scoreboard marks the robot Papa flew with a controller, and nobody else.
  const padRows = (quickMenu?.board?.rows ?? []).filter((r) => r.pad).map((r) => r.name);
  console.log('#68 scoreboard pad marks:', JSON.stringify(padRows));
  if (padRows.length !== 1 || !/Papa/.test(padRows[0] ?? '')) failures.push(`#68: the scoreboard does not mark exactly Papa as a controller pilot: ${JSON.stringify(padRows)}`);
  clearInterval(papa.timer);
  papa.ws.close();
  // #31: on the scoreboard only the account pilot carries the verified mark.
  if (quickMenu && (quickMenu.verifiedRows?.length !== 1 || !/Alpha/.test(quickMenu.verifiedRows[0] ?? ''))) failures.push(`scoreboard verified marks: ${JSON.stringify(quickMenu.verifiedRows)}, expected only Alpha`);
  // #24: in quick play the pilots Alpha and Bravo show a ping in ms on Alpha's board, and the bots that fill the room say BOT.
  if (quickMenu?.board) {
    const rows = quickMenu.board.rows;
    for (const who of ['Alpha', 'Bravo']) {
      const r = rows.find((x) => x.name.includes(who));
      if (!r || !/^\d+$/.test(r.ping ?? '')) failures.push(`scoreboard ping for ${who}: ${JSON.stringify(r)}`);
    }
    if (!rows.some((r) => r.bot)) failures.push(`no BOT rows on the quick-play scoreboard: ${JSON.stringify(rows)}`);
    if (!rows.find((r) => r.you)?.name.includes('Alpha')) failures.push(`Alpha's scoreboard marks someone else as "You": ${JSON.stringify(rows)}`);
  }
  if (customMenu && customMenu.verifiedRows?.length) failures.push(`the guest Delta's scoreboard marks someone verified: ${JSON.stringify(customMenu.verifiedRows)}`);
  if (customMenu) {
    failures.push(...escMenuFailures('Delta (custom room)', customMenu, customRoom));
    const link = `${customMenu.page}?online=1&room=${encodeURIComponent(customRoom ?? '')}`;
    if (customMenu.copied?.[0] !== link) failures.push(`Copy invite copied ${JSON.stringify(customMenu.copied)}, expected ${link}`);
    if (customMenu.copyButton !== 'Copied' || customMenu.copyMsg !== 'Invite link copied') failures.push(`Copy invite feedback: ${customMenu.copyButton} / ${customMenu.copyMsg}`);
    // issue #22: the controls card was on screen in the lobby (seen when the match started), says
    // Esc opens the menu, and the battle's own card never came up in the online battle
    if (!/Esc\s*Menu/.test(customMenu.lobbyKeys) || !customMenu.controlsSeen) failures.push(`the lobby controls card was not shown or does not say Esc opens the menu: ${JSON.stringify(customMenu.lobbyKeys)} (seen: ${customMenu.controlsSeen})`);
    if (customMenu.controls.trim()) failures.push(`the controls card came up for the first time in an online battle: ${JSON.stringify(customMenu.controls)}`);
  }
  if (errorsD.length) failures.push(`Delta console issues:\n  ${errorsD.join('\n  ')}`);
  if (!sessionCheck) failures.push('the #19 session check did not run');
  else {
    const s = sessionCheck;
    if (!/Patch/.test(s.seatBefore ?? '') || !s.seatIcon) failures.push(`#19: the seat does not show the robot (${JSON.stringify(s.seatBefore)}, picture ${s.seatIcon})`);
    if (s.panelShown) failures.push('#19: Back to garage left the Online panel on screen');
    if (!s.chip.includes(`Room ${customRoom}`) || !/1 player/.test(s.chip)) failures.push(`#19: garage chip says ${JSON.stringify(s.chip)}`);
    if (!s.serverKeptSeat) failures.push('#19: the server no longer has Delta seated after Back to garage');
    if (!s.swapped || s.swapMs > 1000) failures.push(`#19: the robot swap reached the seat ${s.swapped ? `after ${s.swapMs} ms` : 'not at all'}`);
    if (!/Octopus/.test(s.seatAfter ?? '') || !s.chipHiddenWhileOpen) failures.push(`#19: reopened lobby shows ${JSON.stringify(s.seatAfter)}, chip hidden ${s.chipHiddenWhileOpen}`);
    if (s.battleRobot !== 'Octopus') failures.push(`#19: the match plays ${s.battleRobot}, not the swapped-in Octopus`);
    // #119: a held seat whose socket died is back in the same room by itself, the chip showing progress.
    const r = s.reconnect;
    if (!r || r.error) failures.push(`#119: the held-seat reconnect did not run: ${JSON.stringify(r)}`);
    else {
      if (r.backMs === null || r.backMs > 11500) failures.push(`#119: back in the lobby after ${r.backMs} ms (within ~11 s expected)`);
      if (!r.statuses.some((t) => /^Reconnecting… attempt \d of 3$/.test(t))) failures.push(`#119: the chip never said "Reconnecting… attempt n of 3": ${JSON.stringify(r.statuses)}`);
      if (!r.texts.includes(`Online · Room ${customRoom}`)) failures.push(`#119: while reconnecting the chip read ${JSON.stringify(r.texts)}`);
      if (r.room !== customRoom || r.serverState !== 'lobby' || r.serverHumans !== 2) failures.push(`#119: after reconnecting Delta is in ${r.room} (server: ${r.serverState}, ${r.serverHumans} humans), expected ${customRoom} with 2`);
      if (!r.held || r.panelShown || !r.chip.includes(`Room ${customRoom}`) || !/2 players/.test(r.chip)) failures.push(`#119: after reconnecting the garage shows ${JSON.stringify({ held: r.held, panelShown: r.panelShown, chip: r.chip })}`);
    }
  }
  // #20: what comes after a match.
  if (ra && rb && !quickAfter) failures.push('#20: the quick-play after-match check did not run');
  if (quickAfter) {
    const q = quickAfter;
    for (const [n, v] of [['Alpha', q.alpha], ['Bravo', q.bravo]]) if (JSON.stringify(v?.buttons) !== JSON.stringify(['queue', 'garage'])) failures.push(`#20: ${n}'s quick-play results offer ${JSON.stringify(v?.buttons)}, expected Queue again then Garage`);
    if (!q.newRoom || q.newRoom === quickRoom) failures.push(`#20: Queue again did not land in a new quick-play room (${q.newRoom}, the match's was ${quickRoom})`);
    if (!q.oldRoomGone) failures.push('#20: the finished quick-play room is still open');
    if (q.bravoChip) failures.push('#20: Garage after quick play left an online chip in the garage');
    if (q.clientsLeft !== 0) failures.push(`#20: after Garage and leaving, the server still has ${q.clientsLeft} client(s)`);
  }
  if (sessionCheck && !twoMatches) failures.push('#20: the two-matches-in-one-room check did not run');
  if (twoMatches) {
    const t = twoMatches;
    if (JSON.stringify(t.results.buttons) !== JSON.stringify(['lobby', 'garage'])) failures.push(`#20: custom results offer ${JSON.stringify(t.results.buttons)}, expected Back to lobby then Garage`);
    if (!new RegExp(`1 of 1 players? (is|are) back in room ${customRoom}`).test(t.results.line ?? '')) failures.push(`#20: the results line says ${JSON.stringify(t.results.line)}`);
    if (t.serverBack !== 'lobby:1') failures.push(`#20: after the match the server has the room as ${t.serverBack}, expected back in its lobby with Delta`);
    if (t.code !== customRoom) failures.push(`#20: Back to lobby shows room ${t.code}, not ${customRoom}`);
    if (!/1v1/.test(t.size ?? '')) failures.push(`#20: the room's settings were not kept: ${JSON.stringify(t.size)}`);
    if (t.second !== 'running:1') failures.push(`#20: the second match in room ${customRoom}: ${t.second}`);
    if (t.secondRobot !== 'Octopus') failures.push(`#20: the second match plays ${t.secondRobot}, not Delta's Octopus`);
  }

  if (!ra || !rb) failures.push('a page did not reach the results screen');
  else {
    if (ra.winner !== rb.winner) failures.push(`different winners: ${ra.winner} vs ${rb.winner}`);
    if (JSON.stringify(ra.rows) !== JSON.stringify(rb.rows)) failures.push('different score tables');
  }
  if (!charlieCheck) failures.push('disconnect test did not run (match too short?)');
  else {
    if (charlieCheck.piloted !== false) failures.push('server still lists the disconnected robot as piloted');
    if (charlieCheck.alive && charlieCheck.moved < 0.5 && last.a?.phase === 'active') failures.push(`disconnected robot did not move (bot not driving?) moved=${charlieCheck.moved}`);
    if (!/bot takes over|disconnected/.test(charlieCheck.sys)) failures.push('no "bot takes over" line in the feed');
  }
  // #25: reload mid-match, then rejoin the same robot; the battle is stored once.
  if (!rejoinCheck || rejoinCheck.error) failures.push(`#25 rejoin after a reload did not run: ${JSON.stringify(rejoinCheck)}`);
  else {
    const r = rejoinCheck;
    if (!(r.hint.msLeft > 0) || r.hint.room !== quickRoom || r.hint.held !== 1 || r.hint.background !== 0) failures.push(`#25: the reloaded page's rejoin hint / held battle: ${JSON.stringify(r.hint)}`);
    if (r.id !== charlieId || r.piloted !== true) failures.push(`#25: the rejoin flies robot ${r.id} (piloted ${r.piloted}), expected ${charlieId}`);
    if (r.stored !== 1 || r.background !== 0) failures.push(`#25: after the rejoin the battle is stored ${r.stored} time(s), ${r.background} offline copy(ies) running — it must count once`);
    if (!/is back — rejoined the battle/.test(r.feed)) failures.push('#25: no "is back" line in the kill feed');
    if (!/^Rejoin battle · \d+ s$/.test(r.hint.button ?? '')) failures.push(`#26: the garage's Rejoin battle button read ${JSON.stringify(r.hint.button)}`);
  }
  // #26: a killed socket mid-battle: the banner within 1 s, a reconnect by itself to the same robot, the banner gone after.
  if (!killCheck || killCheck.error) failures.push(`#26 reconnect after a killed socket did not run: ${JSON.stringify(killCheck)}`);
  else {
    const k = killCheck;
    if (k.firstMs === null || k.firstMs > 1000) failures.push(`#26: the connection banner showed ${k.firstMs} ms after the socket died (within 1000 expected)`);
    if (!k.kinds.includes('reconnecting') || !k.texts.some((t) => /^Reconnecting… attempt \d of 5$/.test(t))) failures.push(`#26: the banner never said "Reconnecting… attempt n of 5": ${JSON.stringify(k)}`);
    if (k.id !== charlieId || k.piloted !== true) failures.push(`#26: after reconnecting by itself Charlie flies robot ${k.id} (piloted ${k.piloted}), expected ${charlieId}`);
    if (k.after !== 'none') failures.push(`#26: the banner still shows "${k.after}" once snapshots flow again`);
    if (k.stored !== 1) failures.push(`#26: after reconnecting the battle is stored ${k.stored} time(s) — it must count once`);
  }
  // #25: a late joiner takes over a living bot of the running match.
  await echoOpening;
  if (!echoCheck || echoCheck.error) failures.push(`#25 late joiner did not get a seat in the running match: ${JSON.stringify(echoCheck)}`);
  else {
    const e = echoCheck;
    if (e.room !== quickRoom || e.piloted !== true || [charlieId].includes(e.id) || e.robot === 'Echo') failures.push(`#25: late joiner ${JSON.stringify(e)}`);
    if (!/Echo joined the battle and takes over/.test(e.feed)) failures.push('#25: no "joined the battle" line in the kill feed');
  }
  if (errorsE.length) failures.push(`Echo console issues:\n  ${errorsE.join('\n  ')}`);
  if (!chatCheck || chatCheck.text !== 'Alpha: hello <b>everyone</b>' || chatCheck.parsedTags !== 0) failures.push(`chat line not shown as plain text on Bravo: ${JSON.stringify(chatCheck)}`);
  // #83: the match end records list every robot (players' marked, a signed-in pilot's by account id), naming no pilot.
  const telDir = join(dataDir, 'telemetry');
  const telRecords = existsSync(telDir)
    ? readdirSync(telDir).filter((f) => f.endsWith('.jsonl')).flatMap((f) => readFileSync(join(telDir, f), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)))
    : [];
  const ends = telRecords.filter((r) => r.kind === 'match' && r.event === 'end');
  // the pilots of this check are named Alpha, Bravo… (4 letters or more; a shorter name could match a part id)
  const pilotNames = new Set(telRecords.flatMap((r) => (r.kind === 'match' && r.event === 'start' ? r.humans : [])).filter((n) => typeof n === 'string' && n.length >= 4));
  const robotsJson = JSON.stringify(ends.map((e) => e.robots));
  console.log('#83 match end records:', JSON.stringify(ends.map((e) => ({ mode: e.mode, map: e.map, winner: e.winner, robots: e.robots?.length, humans: e.robots?.filter((r) => r.human).length, accounts: e.robots?.filter((r) => r.accounts).length, dmg: e.robots?.reduce((a, r) => a + r.dmg, 0) }))));
  if (!ends.length) failures.push('#83: no match end record in the telemetry log');
  else {
    if (!ends.every((e) => Array.isArray(e.robots) && e.robots.length >= 2 && e.robots.every((r) => typeof r.seat === 'number' && r.parts?.frame && ['win', 'loss', 'draw'].includes(r.result)))) failures.push(`#83: a match end without a full robots list: ${robotsJson.slice(0, 300)}`);
    if (!ends.some((e) => e.robots?.some((r) => r.human))) failures.push('#83: no robot marked human in any match end');
    if (!ends.some((e) => e.robots?.some((r) => r.human && Array.isArray(r.accounts) && r.accounts.every((a) => typeof a === 'string')))) failures.push("#83: no signed-in pilot's robot carries its account id");
    if (!ends.some((e) => e.robots?.some((r) => r.dmg > 0))) failures.push('#83: no robot dealt any damage in any match');
    const named = [...pilotNames].filter((n) => robotsJson.includes(`"${n}"`));
    if (named.length) failures.push(`#83: pilot names in the robots: ${named.join(', ')}`);
  }
  // #38: Alpha's report is one line in DATA_DIR/moderation/reports.jsonl, naming Bravo.
  const reportsFile = join(dataDir, 'moderation', 'reports.jsonl');
  const reports = existsSync(reportsFile) ? readFileSync(reportsFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  console.log('reports kept:', JSON.stringify(reports.map((r) => ({ reporter: r.reporter?.name, target: r.target?.name, reason: r.reason, chat: r.chat?.length }))));
  const rb2 = quickMenu?.reportButtons ?? [];
  if (!rb2.includes('Bravo') || rb2.includes('Alpha')) failures.push(`online board report buttons: ${JSON.stringify(rb2)}`);
  if (quickMenu?.reported !== true) failures.push(`reporting from the board failed: ${JSON.stringify(quickMenu?.reported)}`);
  if (reports.length !== 1 || reports[0].target?.name !== 'Bravo' || reports[0].reporter?.name !== 'Alpha' || reports[0].reason !== 'cheating') failures.push(`expected one report Alpha -> Bravo (cheating): ${JSON.stringify(reports)}`);
  for (const n of ['Alpha', 'Bravo']) if (errors[n].length) failures.push(`${n} console issues:\n  ${errors[n].join('\n  ')}`);
  await new Promise((r) => setTimeout(r, 2500));
  const stats = serverLog.filter((l) => l.includes('[stats]'));
  console.log(stats.length ? stats.join('\n') : '(no [stats] line yet)');
  console.log(failures.length ? `ONLINE CHECK FAILED:\n- ${failures.join('\n- ')}` : 'ONLINE CHECK PASSED');
  exitCode = failures.length ? 1 : 0;
} catch (err) {
  console.log('ONLINE CHECK FAILED:', err);
} finally {
  await browser.close();
  await vite.close();
  for (const l of tcpLinks) l.up.destroy();
  netGate.close();
  srv.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 500));
  try {
    rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* Windows may still hold a file for a moment: the temp folder is left behind */
  }
}
process.exit(exitCode);
