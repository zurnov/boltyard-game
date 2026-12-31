// Game boot: parses URL params, creates the Game and installs debug hooks (§3.1 rule 9).
// Loaded by main.ts (the small loader with the progress screen) as a separate chunk.
// SHARED FILE: keep edits small and additive.

import './ui/style.css';
import type { Loadout } from '../shared/types';
import { Game, parseMatchParams, type MatchOptions } from './Game';
import { takeInviteJoinCode } from './net/NetClient';
import { takeDeepLink } from './net/deepLink';
import { registerDevMap } from '../shared/maps/devMaps';

// An invite link (#join=CODE) fills in the join code before any panel reads it.
takeInviteJoinCode();
const params = new URLSearchParams(window.location.search);
// Issue #29: the deep link (?online, ?lobby, ?room, ?party, #/lobby/CODE) is kept for the page and leaves the address bar (params keep ?online for parseMatchParams).
takeDeepLink();
// a test map named in the URL (?map=terrainlab, issue #89) is registered before anything reads the maps
registerDevMap(params.get('map'));
const opts = parseMatchParams(params);
const container = document.getElementById('app') ?? document.body;
const game = new Game(container, opts);
const speed = Number(params.get('speed') ?? 1);
if (Number.isFinite(speed) && speed > 0 && speed <= 20) game.timeScale = speed;

declare global {
  interface Window {
    __game: {
      readonly world: Game['world'];
      readonly state: Game['state'];
      readonly localId: number;
      startMatch(opts?: Partial<MatchOptions>): Promise<void>;
      setLoadout(l: Loadout): void;
      readonly profile: Game['profile'];
      readonly account: Game['account'];
      game: Game;
    };
  }
}

window.__game = {
  get world() {
    return game.world;
  },
  get state() {
    return game.state;
  },
  get localId() {
    return game.localId;
  },
  startMatch: (o) => game.startMatch(o ?? {}),
  setLoadout: (l) => game.setLoadout(l),
  get profile() {
    return game.profile;
  },
  get account() {
    return game.account;
  },
  game,
};

if (opts.quick) void game.startMatch({});
// A1: ?screen=gallery — part/robot art review page (full-screen overlay, own renderer).
if (params.get('screen') === 'gallery') void import('./render/gallery').then((m) => m.startGallery());
