// Guards PLAN.md rule 3.1.1: src/sim and src/shared never import three, DOM or client code,
// and the sim never uses Math.random (rule 3.1.8).

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });
}

const root = join(__dirname, '..');
const pure = [...files(join(root, 'src/sim')), ...files(join(root, 'src/shared'))];

describe('architecture rules', () => {
  it('sim/shared do not import three or client code', () => {
    for (const f of pure) {
      const src = readFileSync(f, 'utf8');
      expect(src, f).not.toMatch(/from\s+['"]three/);
      expect(src, f).not.toMatch(/from\s+['"][^'"]*client\//);
    }
  });

  it('server imports from client code only the pure profile rules (Stage 9 accounts, issue #37)', () => {
    // server/accounts.ts validates progress with the same normaliser the browser uses, and (issue
    // #37) applies the same profile operations and starter-import rule to the account's copy.
    const allowed = new Set(['../src/client/profile/model', '../src/client/profile/ops', '../src/client/profile/starterImport']);
    for (const f of files(join(root, 'server'))) {
      const src = readFileSync(f, 'utf8');
      for (const m of src.matchAll(/from\s+['"]([^'"]*client\/[^'"]*)['"]/g)) expect(allowed.has(m[1]!), `${f} imports ${m[1]}`).toBe(true);
    }
    // ...and those rules (with the meta rules they use) stay pure: no DOM, no browser storage.
    // (issue #67: padPrefs takes its defaults from the pad's stick maths, which must stay pure too)
    for (const f of [...['model', 'meta', 'ops', 'starterImport', 'chatPrefs', 'audioPrefs', 'accessPrefs', 'displayPrefs', 'padPrefs', 'aimPrefs'].map((p) => join(root, `src/client/profile/${p}.ts`)), join(root, 'src/client/padMapping.ts')]) {
      const src = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/\b(window|document|localStorage|requestAnimationFrame)\./);
      expect(src, f).not.toMatch(/from\s+['"](three|\.\.\/(ui|render|net)\/)/);
    }
  });

  it('save and schema migrations are pure: no DOM, no Node APIs, no imports beyond the migration types (issues #30, #32)', () => {
    for (const p of ['src/shared/profile/migrations.ts', 'server/accountRecord.ts', 'server/accountSchema.ts']) {
      const src = readFileSync(join(root, p), 'utf8').replace(/\/\/.*$/gm, '');
      expect(src, p).not.toMatch(/\b(window|document|localStorage|sessionStorage|navigator|fetch|process|require|Buffer|globalThis)\b/);
      expect(src, p).not.toMatch(/\bDate\.now\b|Math\.random/);
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) expect(m[1], `${p} imports ${m[1]}`).toMatch(/(^|\/)profile\/migrations$/);
    }
  });

  it('the menu navigation rules are pure: no DOM, no browser APIs (issue #65; MenuNav.ts is the DOM side)', () => {
    for (const p of ['src/client/ui/nav/spatial.ts', 'src/client/ui/nav/menuPad.ts']) {
      const src = readFileSync(join(root, p), 'utf8').replace(/\/\/.*$/gm, '');
      expect(src, p).not.toMatch(/\b(window|document|navigator|localStorage|requestAnimationFrame|performance)\b/);
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) expect(m[1], `${p} imports ${m[1]}`).toMatch(/^(\.\/spatial|\.\.\/\.\.\/padMapping)$/);
    }
  });

  it('the URL route, history and Esc rules are pure: no DOM, no browser APIs (issue #29; Router.ts and Game are the DOM side)', () => {
    for (const p of ['src/client/ui/nav/routes.ts', 'src/client/ui/nav/historyModel.ts', 'src/client/ui/nav/escapeKey.ts']) {
      const src = readFileSync(join(root, p), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(src, p).not.toMatch(/\b(window|document|navigator|localStorage|sessionStorage|history|location|requestAnimationFrame|performance)\./);
      for (const m of src.matchAll(/from\s+['"]([^'"]+)['"]/g)) expect(m[1], `${p} imports ${m[1]}`).toMatch(/^\.\/routes$/);
    }
  });

  it('sim/shared do not touch DOM globals or Math.random', () => {
    for (const f of pure) {
      const src = readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '');
      expect(src, f).not.toMatch(/\b(window|document|localStorage|requestAnimationFrame)\./);
      expect(src, f).not.toMatch(/Math\.random/);
    }
  });
});
