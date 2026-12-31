# 0001. Front-end screens stay on plain DOM; no reactive UI library for now

- Status: accepted (spike for issue #28, item 7)
- Date: 2026-11-15
- Scope: the menu screens (Play panel, Online/lobby panel, results, garage screens). The HUD (`src/client/ui/hud/`) stays hand-written whatever this ADR says.

## Context

The screens are built by hand. There are two styles in the code today:

- **Template strings into `innerHTML`**, with values passed through `esc()` (`src/client/ui/format.ts`). Most of `src/client/ui` works this way: `PlayPanel.ts`, `GarageUI.ts`, `Results.ts`, the modal in `dom.ts`. Issue #28 counts 41 `innerHTML` call sites in `src/client/ui`.
- **An element builder with `textContent`**: `el()` and `btn()` in `src/client/net/OnlineFlow.ts` (1,820 lines). Everything a server sends (names, chat, refusals) goes in as text, never as HTML. A redraw builds a `DocumentFragment` and swaps it in with `replaceChildren`.

Neither style keeps focus across a redraw by itself. The code restores it by hand in three places, with the same trick each time: remember the focused element's key, redraw, then `querySelector` the key and call `focus()`:

- `PlayPanel.update` uses `data-play`.
- `OnlineFlow.renderRooms` uses `data-room`.
- `OnlineFlow.renderTeams` uses `data-k`.

Menu navigation by gamepad (#65) will rely on real DOM focus. Battle input by gamepad is #60.

Escaping is safe today, but by convention, not by construction. `Overlays.toast(msg)` and the modal `body` take raw HTML. One call, `Game.partyQueued`, passes the party leader's name into a toast unescaped. It is only safe because pilot names are cleaned to letters, digits, space and `_ . -` (`cleanName`, `src/shared/net/protocol.ts`).

Facts that constrain the choice:

- **CSP.** `server/serve.ts` sends `script-src 'self' 'wasm-unsafe-eval'` plus hashes for the inline boot script. It does not allow `'unsafe-eval'`, so anything that calls `new Function` or `eval` is ruled out. `style-src` allows `'unsafe-inline'`.
- **Tests.** Vitest runs with `environment: 'node'` and no DOM library (`vitest.config.ts`). Screen rules already live in pure modules that are tested in Node: `ui/play/playMenu.ts`, `net/postMatch.ts`, `net/connectionState.ts` and `shared/net/lobby.ts`. The views are covered by Playwright scripts (`check:ui`, `check:online`).
- **Theme.** Styling is global CSS: the `.by-*` classes and `--by-*` tokens in `ui/theme/theme.css`.
- **Performance.** `check:budget` counts draw calls and triangles of one rendered 3D frame. It does not see DOM work. The menus update on events, not every frame.
- **Toolchain.** Vite 8 (Rolldown + Oxc), TypeScript 7, no Babel.

**Current bundle.** Measured with `vite build` on this branch on 2026-11-15, gzip sizes:

| Chunk | gzip |
| --- | --- |
| `boot` (game + UI code) | 460.8 kB |
| `three` | 188.1 kB |
| `physics` (Rapier, WASM inlined) | 1,672.2 kB |
| `studio` | 57.3 kB |
| CSS | 33.4 kB |

The JS total is about 2.4 MB.

## Options

Sizes are gzip, from the bundlephobia API on 2026-11-15. They exclude peer dependencies.

| Option | Added size | CSP | Build step | Escaping | Focus across updates | Fit with `.by-*` CSS |
| --- | --- | --- | --- | --- | --- | --- |
| A. Plain DOM (today) plus one shared builder and one focus-keeping redraw helper | 0 | fine | none | by convention (`textContent` / `esc`) | one helper, keyed by `data-k` | native |
| B. Preact 11.2.0 (5.0 kB) + @preact/signals 2.11.4 (3.7 kB), JSX | ~8.7 kB (+1.9 % of `boot`) | fine: JSX is compiled at build time | Vite's built-in JSX transform with `jsxImportSource: "preact"`; no Babel | text by default; HTML only via `dangerouslySetInnerHTML` | keyed diff keeps nodes, so focus stays | native (light DOM) |
| B'. Preact + htm 3.1.1 (0.7 kB), no JSX | ~9.4 kB | fine: htm's parser has no `eval` or `new Function` (checked in `src/build.mjs`) | none | as B | as B | native |
| C. Lit 3.3.3 (6.0 kB), or lit-html alone (3.2 kB) | 3.2–6.0 kB | fine (tagged templates, no eval) | none | interpolated values render as text | template parts update in place; `repeat` for keyed lists | LitElement uses shadow DOM, which global `.by-*` rules do not reach. Needs `createRenderRoot` overridden, or lit-html used alone. |
| D. Solid 1.9.19 (8.6 kB) | ~8.6 kB | JSX: fine. `solid-js/html` (no compiler) builds templates with `new Function`, which needs `'unsafe-eval'`. | `vite-plugin-solid`, which runs Babel (`babel-preset-solid`) | text by default | fine-grained, nodes stable | native |

Notes on each:

- **A** costs nothing to adopt. `el()`/`btn()` and the focus-keeping redraw already exist in `OnlineFlow.ts`; they only need to move to `ui/dom.ts`. It does not stop someone from writing an unescaped `innerHTML` later.
- **B** is the best library candidate. AI builders know the React/Preact model well. Signals can update text without re-rendering a component, which suits the lobby's frequent seat and chat changes. It costs a second UI style next to the existing one. Every view that should be unit-tested would also need a DOM library in Vitest, such as happy-dom, set per file.
- **C** fits light-DOM rendering only when lit-html is used alone, and then there is no component or state model. LitElement's shadow DOM works against a theme built on global classes.
- **D** adds a Babel pass to a toolchain that has none. Its no-compiler path breaks the CSP.

The two references in the issue agree that a DOM overlay is the right tool for game UI over a canvas, as long as it is not rewritten every frame:

- three.js forum: "for UI dom is best suited, even some game engines use a webview overlay for UI" (Fyrestar).
- Babylon forum: "The performance should not be a problem if your game generally doesn't lag and you are not updating all of the ui constantly" (Panuchka).

Neither thread argues for any particular library. The DOM-or-canvas question is already settled here: the screens are DOM.

## Decision

Keep plain DOM (option A). Do not add Preact, Lit or Solid now.

The weak spots a library would fix are focus kept by hand and escaping by convention. Both can be fixed for close to zero cost with what the code already has. Migrating would cost more: OnlineFlow alone is 1,820 working lines, and its rules are already pure and tested. Most of the "the UI is not very good" complaint in #28 is visual: tokens, hierarchy, copy. A library does not change any of that.

The rules for new and reworked screens (Play, lobby, results):

1. **Build with one builder.** Move `el()` and `btn()` from `OnlineFlow.ts` to `ui/dom.ts` and use them for new screens. Text goes in through `textContent`. Use `innerHTML` only for fixed markup, or for values passed through `esc()`.
2. **Redraw through one helper.** Add `redraw(container, fragment)` to `ui/dom.ts`. It swaps the children and then restores focus by `data-k`. Every focusable control in a redrawn region gets a stable `data-k`. The three hand-written restores move to this helper. The gamepad menu navigation (#65) can rely on it.
3. **Text by default for toasts and modals.** `Overlays.toast` and the modal take plain text by default. Raw HTML needs an explicit, separately named option.
4. **Rules stay in pure modules** (as `playMenu.ts` and `shared/net/lobby.ts`), tested in Node. Views stay thin and are checked by the Playwright scripts.
5. **Nothing in the menus redraws on `requestAnimationFrame`.** Redraws happen only when something changes.

## Consequences

- No bundle, CSP or toolchain change. `check:budget` is unaffected.
- One UI style instead of two, once the template-string screens are touched. They are converted when they are reworked, not in one sweep.
- Escaping stays a review item, not a guarantee. The `textContent` builder and text-only toasts make the safe path the short one.
- Issue #28 also asks for this decision in PLAN.md: add a one-line entry under "§5 Deviations" that points here.

## Revisit when

Reopen this ADR if any of these happens:

- A screen has to merge live updates from three or more independent sources (for example party, lobby and chat at once), and focus or stale-state bugs from redraws show up more than once.
- OnlineFlow is going to be rewritten anyway.
- Views start to need unit tests in Vitest, which means adding a DOM library anyway.
- A missed-escape XSS bug reaches `main`.

If it is reopened, the candidate is **Preact + @preact/signals with JSX** (option B), compiled by Vite's built-in transform, adopted one screen at a time, starting with the lobby. Lit fits only as lit-html alone. Solid needs Babel, and its no-compiler mode breaks the CSP.

## Sources

- Bundle sizes (bundlephobia API, 2026-11-15): https://bundlephobia.com/api/size?package=preact , https://bundlephobia.com/api/size?package=@preact/signals , https://bundlephobia.com/api/size?package=htm , https://bundlephobia.com/api/size?package=lit , https://bundlephobia.com/api/size?package=lit-html , https://bundlephobia.com/api/size?package=solid-js
- Preact signals (updates that skip the virtual DOM): https://preactjs.com/guide/v10/signals/
- Preact TypeScript (`"jsx": "react-jsx"`, `"jsxImportSource": "preact"`): https://preactjs.com/guide/v10/typescript/
- Preact without a build step (htm): https://preactjs.com/guide/v10/getting-started/
- htm (sizes; the source has no `eval` or `new Function`): https://github.com/developit/htm , https://unpkg.com/htm/src/build.mjs
- Lit styles (shadow-root scoping; document styles do not reach shadow trees): https://lit.dev/docs/components/styles/
- lit-html used alone, rendered into any container: https://lit.dev/docs/libraries/standalone-templates/
- Lit expressions (values rendered as text): https://lit.dev/docs/templates/expressions/
- vite-plugin-solid (Babel, `babel-preset-solid`): https://github.com/solidjs/vite-plugin-solid
- `solid-js/html` runtime (`functionBuilder = (...args) => new Function(...args)`): https://unpkg.com/lit-dom-expressions/dist/lit-dom-expressions.js
- Vite `oxc` option (JSX transform; `esbuild` option deprecated): https://vite.dev/config/shared-options#oxc
- three.js forum, 2D UI with three.js: https://discourse.threejs.org/t/which-solution-is-better-to-draw-2d-parts-that-plays-well-with-three-js/18908
- Babylon.js forum, DIV overlay for the HUD: https://forum.babylonjs.com/t/is-div-overlay-a-good-way-for-persistent-showing-the-hud-game-elements/33315
