// Z-fighting on the large maps: faces of the drawn world (map pieces and dressing) that lie in one
// plane, face the same way, overlap and look different flicker as the camera moves. This counts
// them per map (tests/coplanar.ts: visible ones, inside the arena) against a ceiling. On 5ff41cf
// the maps had 249 (Foundry), 2658 (Gulch), 2069 (Drydock), 425 (Frostworks) and 841 m²
// (Wrenfield); after the fix 3.5, 102, 42, 22 and 62 m², mostly rock crowns on the canyon rim and
// small trims. Lower a ceiling when you fix more; never
// raise one to make a change pass: offset the new piece a few cm instead (3 cm or more off any
// face it sits against, more on backdrops 150 m away).
// Client modules are imported through runtime paths so the node tsconfig does not typecheck
// client (DOM) code; nothing here draws.

import { describe, expect, it } from 'vitest';
import type * as THREE_NS from 'three';
import { installCanvasStub } from './canvasStub';
import { sceneFights } from './coplanar';

installCanvasStub();

/** m² of visible flush overlap allowed per map. */
const CEILING: Record<string, number> = { foundry2: 5, gulch2: 110, drydock2: 50, frostworks2: 30, wrenfield2: 70 };

describe('z-fighting on the large maps', () => {
  for (const [id, max] of Object.entries(CEILING)) {
    it(`${id}: at most ${max} m² of flush faces that flicker`, async () => {
      const three = (await import(/* @vite-ignore */ 'three')) as typeof THREE_NS;
      const r = await sceneFights(three, id);
      const top = r.bySource.slice(0, 8).map(([k, v]) => `  ${v.toFixed(2)} m²  ${k}`).join('\n');
      expect(r.area, `${id}: ${r.area.toFixed(1)} m² of flush faces; the worst:\n${top}`).toBeLessThanOrEqual(max);
    }, 120000);
  }
});
