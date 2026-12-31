// Audition page for the game's sounds (dev only: /src/client/audio/bench.html on the dev
// server). Every built sound with a button per variant, each chassis's movement with a speed
// slider, the music for comparing levels, and a scripted 20-second battle played through the
// real mix (the same Sfx class, limiter, voice cap and event routing as the game).
// window.__audioBench.renderAll() decodes every file offline and reports levels
// (scripts/shots/hud.mjs and the browser check use it).

import { FRAMES, type FrameDef } from '../../shared/catalog';
import type { RobotId, Vec3 } from '../../shared/types';
import type { SimEvent } from '../../sim/events';
import type { World } from '../../sim/World';
import { Sfx, type SfxContext } from './Sfx';
import { AUDIO_BASE, audibleSpan, type AudioManifest } from './samples';

const $ = <T extends HTMLElement>(sel: string): T => document.querySelector(sel) as T;
const sfx = new Sfx();
// the game's default settings; an audition page keeps playing when another window has the focus
sfx.setMix({ master: 0.8, sfx: 0.8, music: 0.6, ui: 0.8, background: 'keep' });
sfx.setMusic(null);

// ------------------------------------------------------------------ a tiny fake world

interface FakeRobot {
  id: RobotId;
  team: string;
  alive: boolean;
  pos: Vec3;
  vel: Vec3;
  grounded: boolean;
  sprinting: boolean;
  frameDef: FrameDef;
  stats: { topSpeed: number };
  modules: { chassis: { destroyed: boolean } };
  weapons: { mounted: boolean; beamOn: boolean; spin: number; burstLeft: number }[];
}

function robot(id: number, team: string, frame: string, pos: Vec3): FakeRobot {
  const f = FRAMES.find((x) => x.id === frame) ?? FRAMES[0]!;
  return {
    id: id as RobotId,
    team,
    alive: true,
    pos,
    vel: [0, 0, 0],
    grounded: true,
    sprinting: false,
    frameDef: f,
    stats: { topSpeed: f.speed },
    modules: { chassis: { destroyed: false } },
    weapons: [0, 1, 2, 3].map(() => ({ mounted: true, beamOn: false, spin: 0, burstLeft: 0 })),
  };
}

const world = {
  robots: [] as FakeRobot[],
  projectiles: [] as unknown[],
  mode: { phase: 'active', timer: 300 },
  getRobot(id: RobotId): FakeRobot | undefined {
    return this.robots.find((r) => r.id === id);
  },
};
const ME = 1 as RobotId;
/**
 * The camera sits 6 m behind and 3 m above the local robot, looking along +z. A three.js camera
 * looks down its own −z axis, so this one is turned half round: its right is world −x.
 */
const camera = { matrixWorld: { elements: [-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 3, -6, 1] } };
const ctx = (): SfxContext => {
  const me = world.getRobot(ME);
  if (me) {
    camera.matrixWorld.elements[12] = me.pos[0];
    camera.matrixWorld.elements[13] = me.pos[1] + 3;
    camera.matrixWorld.elements[14] = me.pos[2] - 6;
  }
  return { world: world as unknown as World, localId: ME, camera: camera as unknown as SfxContext['camera'] };
};

let pending: SimEvent[] = [];
let last = performance.now();
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  for (const r of world.robots) for (let i = 0; i < 3; i++) r.pos[i] = r.pos[i]! + r.vel[i]! * dt;
  if (world.robots.length) sfx.handleEvents(pending, ctx());
  pending = [];
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// ------------------------------------------------------------------ status

function status(): void {
  const b = sfx.bank;
  $('#status').textContent = !b
    ? 'Click anywhere to start audio.'
    : `${b.loaded} files decoded${b.failed.length ? `, ${b.failed.length} FAILED: ${b.failed.join('; ')}` : ''}${b.manifest ? ` of ${Object.values(b.manifest.sounds).reduce((a, s) => a + s.files.length, 0)} (${(b.manifest.totalBytes / 1024).toFixed(0)} KB)` : ''}`;
}
setInterval(status, 300);

// ------------------------------------------------------------------ every sound

async function listSounds(): Promise<void> {
  const m = (await (await fetch(`${AUDIO_BASE}manifest.json`)).json()) as AudioManifest;
  const byCat = new Map<string, string[]>();
  for (const [id, s] of Object.entries(m.sounds)) byCat.set(s.category, [...(byCat.get(s.category) ?? []), id]);
  const out: string[] = [];
  for (const [cat, ids] of byCat) {
    out.push(`<h3>${cat}</h3><div class="grid">`);
    for (const id of ids) {
      const s = m.sounds[id]!;
      const vs = s.files.map((f, i) => `<button data-play="${id}" data-v="${i}" title="${f.file}, ${f.seconds}s">${i + 1}</button>`).join('');
      out.push(`<div class="row"><span class="name">${id}${s.loop ? ' <i>loop</i>' : ''}</span><button data-play="${id}" data-v="-1" class="rnd">play</button>${vs}</div>`);
    }
    out.push('</div>');
  }
  $('#sounds').innerHTML = out.join('');
}

document.addEventListener('click', (ev) => {
  const b = (ev.target as HTMLElement).closest('[data-play]') as HTMLElement | null;
  if (!b) return;
  const id = b.dataset['play']!;
  const v = Number(b.dataset['v']);
  if (v < 0) sfx.play(id, { priority: true });
  else sfx.playVariant(id, v);
});

// ------------------------------------------------------------------ movement

const frameSel = $<HTMLSelectElement>('#frame');
frameSel.innerHTML = FRAMES.map((f) => `<option value="${f.id}">${f.name} — ${f.type}, ${f.cls}</option>`).join('');
const speed = $<HTMLInputElement>('#speed');
let driving = false;
function drive(): void {
  const f = FRAMES.find((x) => x.id === frameSel.value)!;
  speed.max = String((f.speed * 1.2).toFixed(1));
  const me = world.getRobot(ME);
  if (!driving) return;
  if (!me || me.frameDef.id !== f.id) world.robots = [robot(1, 'blue', f.id, [0, 0, 0])];
  const r = world.getRobot(ME)!;
  r.vel = [0, 0, Number(speed.value)];
  r.grounded = $<HTMLInputElement>('#grounded').checked;
  $('#speedOut').textContent = `${Number(speed.value).toFixed(1)} m/s of ${f.speed}`;
}
for (const el of [frameSel, speed, $('#grounded')]) el.addEventListener('input', drive);
$('#drive').addEventListener('click', () => {
  driving = !driving;
  $('#drive').textContent = driving ? 'Stop driving' : 'Drive';
  if (!driving) world.robots = [];
  drive();
});

// ------------------------------------------------------------------ music and volumes

const musicTrack = (): 'garage' | 'battle' | null => {
  const v = $<HTMLSelectElement>('#music').value;
  return v === 'off' ? null : (v as 'garage' | 'battle');
};
$('#music').addEventListener('change', () => sfx.setMusic(musicTrack()));
// the game returns to the garage music a few seconds after a match; here the picked track stays
setInterval(() => sfx.setMusic(musicTrack()), 1000);
for (const k of ['master', 'sfx', 'musicVol'] as const)
  $(`#${k}`).addEventListener('input', () =>
    sfx.setVolumes({ master: Number($<HTMLInputElement>('#master').value), sfx: Number($<HTMLInputElement>('#sfx').value), music: Number($<HTMLInputElement>('#musicVol').value) }),
  );

// ------------------------------------------------------------------ scripted battle

const V = (x: number, y: number, z: number): Vec3 => [x, y, z];

/** A 20-second skirmish: you drive a Dasher with a Rivet and a Lancet against four robots. */
function battle(): void {
  driving = false;
  $('#drive').textContent = 'Drive';
  const me = robot(1, 'blue', 'dasher', V(0, 0, 0));
  const ally = robot(2, 'blue', 'grinder', V(-6, 0, 4));
  const e1 = robot(3, 'red', 'strut', V(8, 0, 22));
  const e2 = robot(4, 'red', 'skimmer', V(-14, 0, 30));
  const e3 = robot(5, 'red', 'bulwark', V(20, 0, 55));
  world.robots = [me, ally, e1, e2, e3];
  me.vel = V(0, 0, 6);
  ally.vel = V(0, 0, 5);
  e1.vel = V(-1.5, 0, -1);
  e2.vel = V(2, 0, 0);
  const at = (s: number, fn: () => void): void => {
    window.setTimeout(fn, s * 1000);
  };
  const emit = (e: SimEvent): void => {
    pending.push(e);
  };
  const head = (r: FakeRobot): Vec3 => V(r.pos[0], r.pos[1] + 1.5, r.pos[2]);
  const shoot = (r: FakeRobot, weapon: number, weaponId: string, target: FakeRobot, hit: boolean): void => {
    emit({ type: 'shot', robotId: r.id, weapon, weaponId, from: head(r), to: head(target), hit });
    if (hit) emit({ type: 'damage', targetId: target.id, slot: 'body', amount: 8, sourceId: r.id, weaponId, pos: head(target), splash: false });
  };
  // 0–4 s: driving in, the ally's tracks beside you; enemy pot-shots from far away
  for (let s = 0.5; s < 4; s += 0.7) at(s, () => shoot(e3, 0, 'longshot', me, false));
  // 2–7 s: your Rivet in bursts at the near strider (4 shots a second), some hits
  for (let s = 2; s < 7; s += 0.25) if ((s * 4) % 8 < 5) at(s, () => shoot(me, 0, 'rivet', e1, Math.random() < 0.6));
  // 3–9 s: the strider answers with a Hammerdrill; hits on you
  for (let s = 3; s < 9; s += 0.34) at(s, () => shoot(e1, 0, 'hammer', me, Math.random() < 0.4));
  // 4.5 s: a Volley from the hover robot, explosions around you
  at(4.5, () => {
    for (let k = 0; k < 4; k++) emit({ type: 'projectileSpawned', projectileId: 900 + k, robotId: e2.id, weaponId: 'volley', pos: head(e2) });
  });
  for (let k = 0; k < 4; k++) at(5.3 + k * 0.12, () => emit({ type: 'explosion', pos: V(me.pos[0] + 3 - k * 2, 0, me.pos[2] + 3), radius: 2.5, sourceId: e2.id, weaponId: 'volley' }));
  // 6–9.5 s: the ally's Churn spins up and fires
  at(6, () => (ally.weapons[0]!.spin = 0.1));
  for (let s = 6.1; s < 9.5; s += 0.1)
    at(s, () => {
      const w = ally.weapons[0]!;
      w.spin = Math.min(1, w.spin + 0.06);
      if (Math.random() < 0.25 + 0.75 * w.spin) shoot(ally, 0, 'churn', e1, Math.random() < 0.5);
    });
  at(9.6, () => (ally.weapons[0]!.spin = 0));
  // 7.5 s: your Lancet, a module off the strider
  at(7.5, () => shoot(me, 1, 'lancet', e1, true));
  at(7.6, () => emit({ type: 'moduleDestroyed', robotId: e1.id, slot: 'weapon0', pos: head(e1) }));
  // 9–12 s: the hover robot closes in with a Furnace (flame loop)
  at(9, () => (e2.vel = V(1, 0, -4)));
  for (let s = 9.4; s < 12; s += 0.2) at(s, () => emit({ type: 'coneShot', robotId: e2.id, weapon: 1, weaponId: 'furnace', from: head(e2), to: head(me), targets: 1 }));
  for (let s = 9.6; s < 12; s += 0.2) at(s, () => emit({ type: 'damage', targetId: me.id, slot: 'body', amount: 3, sourceId: e2.id, weaponId: 'furnace', pos: head(me), splash: false }));
  // 10–13 s: the far Bulwark's Sunbeam (beam loop)
  at(10, () => {
    e3.weapons[1]!.beamOn = true;
    emit({ type: 'beamStart', robotId: e3.id, weapon: 1, weaponId: 'sunbeam', from: head(e3), to: head(ally) });
  });
  at(13, () => {
    e3.weapons[1]!.beamOn = false;
    emit({ type: 'beamStop', robotId: e3.id, weapon: 1, weaponId: 'sunbeam', reason: 'released' });
  });
  // 11–14 s: you stop, then a pick-up and a jump pad
  at(11, () => (me.vel = V(0, 0, 0)));
  at(12.2, () => emit({ type: 'pickupTaken', spot: 0, kind: 'ammo', robotId: me.id, pos: me.pos }));
  at(13.2, () => {
    me.vel = V(0, 0, 7);
    emit({ type: 'jumpPadLaunch', robotId: me.id, pad: 0, from: me.pos, target: V(me.pos[0], 4, me.pos[2] + 12), flightTime: 1.2 });
    me.grounded = false;
  });
  at(14.4, () => (me.grounded = true));
  // 12–16 s: your Rivet finishes the strider
  for (let s = 12.5; s < 15.5; s += 0.25) at(s, () => shoot(me, 0, 'rivet', e1, true));
  at(15.6, () => {
    e1.alive = false;
    emit({ type: 'robotDestroyed', robotId: e1.id, killerId: me.id, assistIds: [], pos: e1.pos, weaponId: 'rivet' });
  });
  // 16–18.5 s: a mine, a Thumper shell from far away, the hover robot's Sparkler
  at(16, () => emit({ type: 'deviceUsed', robotId: me.id, deviceId: 'mine', entityId: 1, pos: me.pos }));
  at(16.5, () => emit({ type: 'projectileSpawned', projectileId: 950, robotId: e3.id, weaponId: 'thumper', pos: head(e3) }));
  at(17.8, () => emit({ type: 'explosion', pos: V(me.pos[0] - 4, 0, me.pos[2] + 6), radius: 3.5, sourceId: e3.id, weaponId: 'thumper' }));
  for (let s = 16.2; s < 18.5; s += 1.1) at(s, () => shoot(e2, 2, 'sparkler', me, true));
  // 19 s: the round ends
  at(19, () => {
    me.vel = V(0, 0, 0);
    ally.vel = V(0, 0, 0);
    emit({ type: 'matchEnd', winner: 'blue', reason: 'elimination' });
  });
  at(20.5, () => {
    world.robots = [];
    $('#battle').textContent = 'Play the 20-second battle';
  });
  $('#battle').textContent = 'Playing…';
}
$('#battle').addEventListener('click', battle);

// ------------------------------------------------------------------ offline decode report

interface Row {
  name: string;
  peak: number;
  rms: number;
  duration: number;
  edge: number;
  ok: boolean;
  issue: string;
}

declare global {
  interface Window {
    __audioBench: { ready: boolean; sfx: Sfx; renderAll(): Promise<Row[]> };
  }
}
window.__audioBench = {
  ready: true,
  sfx,
  /** Decodes every built file (no gesture needed) and reports peak, RMS, length and edge level. */
  async renderAll() {
    const m = (await (await fetch(`${AUDIO_BASE}manifest.json`)).json()) as AudioManifest;
    const ac = new OfflineAudioContext(1, 44100, 44100);
    const rows: Row[] = [];
    for (const [id, s] of Object.entries(m.sounds)) {
      for (const f of s.files) {
        try {
          const b = await ac.decodeAudioData(await (await fetch(AUDIO_BASE + f.file)).arrayBuffer());
          const d = b.getChannelData(0);
          let peak = 0;
          let sum = 0;
          for (const v of d) {
            peak = Math.max(peak, Math.abs(v));
            sum += v * v;
          }
          const span = audibleSpan(b);
          const edge = s.loop ? 0 : Math.max(Math.abs(d[0]!), Math.abs(d[d.length - 1]!));
          const issues: string[] = [];
          if (peak > 0.95) issues.push('too hot');
          if (peak < 0.01) issues.push('near silent');
          if (edge > 0.02) issues.push('click at edge');
          if (s.loop && span.loopEnd - span.loopStart < 0.2) issues.push('loop too short');
          rows.push({ name: `${id} ${f.file}`, peak, rms: Math.sqrt(sum / d.length), duration: b.duration, edge, ok: !issues.length, issue: issues.join(', ') });
        } catch (e) {
          rows.push({ name: `${id} ${f.file}`, peak: 0, rms: 0, duration: 0, edge: 0, ok: false, issue: `decode failed: ${String(e)}` });
        }
      }
    }
    $('#report').textContent = rows.map((r) => `${r.ok ? 'ok ' : 'BAD'} ${r.name.padEnd(36)} peak ${r.peak.toFixed(3)} rms ${r.rms.toFixed(3)} len ${r.duration.toFixed(2)}s ${r.issue}`).join('\n');
    return rows;
  },
};
$('#decode').addEventListener('click', () => void window.__audioBench.renderAll());

void listSounds();
status();
