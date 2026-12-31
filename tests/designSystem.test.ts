// Design-system rules for the interface (issue #28): colours come from the theme's --by-*
// tokens, there is one font stack, the loading screen in index.html uses the same tokens as the
// game, no style rule is left for a class nothing uses, and no shipped string tells a player to
// run a developer command. The screens themselves are looked at by scripts/ui-loop.mjs (check:ui),
// which also screenshots the component sheet (src/client/ui/theme/sample.html).

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = join(import.meta.dirname, '..');
const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const rel = (f: string): string => relative(root, f).split(sep).join('/');
const read = (f: string): string => readFileSync(join(root, f), 'utf8');
const srcFiles = walk(join(root, 'src')).map(rel);
const cssFiles = srcFiles.filter((f) => f.endsWith('.css'));
const THEME = 'src/client/ui/theme/theme.css';
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');
/** The inline <style> of index.html (the loading screen and the "cannot play here" page). */
const bootCss = (): string => /<style>([\s\S]*?)<\/style>/.exec(read('index.html'))?.[1] ?? '';

/** TypeScript without comment lines and trailing " // " comments (line by line, so a glob like 'src/**' in a string survives). */
const stripTsComments = (ts: string): string =>
  ts
    .split('\n')
    .filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l))
    .map((l) => l.replace(/\s\/\/\s.*$/, ''))
    .join('\n');

/**
 * Hex colours in declarations (not ID selectors), leaving out pure black and white: neutral
 * shades, used inside color-mix and shadows.
 */
const hexColours = (css: string): string[] =>
  [...stripComments(css).replace(/url\([^)]*\)/g, '').matchAll(/\{([^{}]*)\}/g)]
    .flatMap((b) => [...b[1]!.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()))
    .filter((h) => !/^#(000|fff|000000|ffffff)$/.test(h));

/**
 * Raw hex colours a style sheet may still hold; everything else uses the theme's tokens. What is
 * left are one-off illustration shades: gradient stops on HUD weapon, radar and marker art, the
 * robot face on an empty lobby seat, the map legend swatches. The performance overlay is a
 * developer tool (?perf=1). These numbers only go down: a repeated shade becomes a --by-* token.
 */
const HEX_ALLOWANCE: Record<string, number> = {
  'src/client/ui/hud/hud.css': 63,
  'src/client/render/perf/perf.css': 15,
  'src/client/net/online.css': 4,
  'src/client/ui/maps/mapThumbs.css': 5,
};

/** `--by-*` custom properties declared in a :root block. */
const rootTokens = (css: string): Map<string, string> => {
  const out = new Map<string, string>();
  for (const block of stripComments(css).matchAll(/:root\s*\{([^}]*)\}/g))
    for (const m of block[1]!.matchAll(/(--by-[\w-]+)\s*:\s*([^;]+);/g)) out.set(m[1]!, m[2]!.trim().replace(/\s+/g, ' '));
  return out;
};

describe('colours come from the theme (#28)', () => {
  it('no style sheet holds raw hex colours beyond its allowance', () => {
    const over: string[] = [];
    for (const f of cssFiles) {
      if (f === THEME) continue;
      const n = hexColours(read(f)).length;
      const allowed = HEX_ALLOWANCE[f] ?? 0;
      if (n > allowed) over.push(`${f}: ${n} raw hex colours (allowed ${allowed}): ${[...new Set(hexColours(read(f)))].join(' ')}`);
    }
    expect(over).toEqual([]);
  });

  it('the Online panel is down to a handful (issue target: under 10)', () => {
    expect(hexColours(read('src/client/net/online.css')).length).toBeLessThan(10);
  });

  it('the loading screen holds hex colours only in its copy of the theme tokens, and the copies match theme.css', () => {
    const boot = bootCss();
    const tokens = rootTokens(boot);
    const theme = rootTokens(read(THEME));
    expect(tokens.size).toBeGreaterThan(5);
    for (const [k, v] of tokens) expect(v, k).toBe(theme.get(k));
    const outsideTokens = boot.replace(/:root\s*\{[^}]*\}/g, '');
    expect(hexColours(outsideTokens)).toEqual([]);
  });

  it('the favicon uses the theme accent', () => {
    const accent = rootTokens(read(THEME)).get('--by-accent')!;
    const icon = /<link rel="icon" href="([^"]*)"/.exec(read('index.html'))?.[1] ?? '';
    expect(decodeURIComponent(icon).toLowerCase()).toContain(`fill='${accent}'`);
  });
});

describe('one font stack (#28)', () => {
  type FontValue = { shorthand: boolean; value: string };
  /** Every font-family value and font shorthand in a style sheet. */
  const fontValues = (css: string): FontValue[] =>
    [...stripComments(css).matchAll(/(?:^|[;{\s])font(-family)?\s*:\s*([^;}]+)/g)].map((m) => ({ shorthand: !m[1], value: m[2]!.trim() }));
  /** The theme's: one var(--by-font-*) or inherit, and no other family name before or after it. */
  const themeFont = ({ shorthand, value }: FontValue): boolean => {
    if (value === 'inherit') return true;
    if (!shorthand) return /^var\(--by-font-(display|body)\)$/.test(value);
    // [style] [weight] size[/line-height] family
    return /^(?:[\w.%-]+\s+)*[\d.]+(?:px|em|rem|%)(?:\/[\d.]+(?:px|em|rem|%)?)?\s+var\(--by-font-(display|body)\)$/.test(value);
  };

  it('style sheets name the theme fonts only', () => {
    const bad: string[] = [];
    for (const f of [...cssFiles.filter((x) => x !== THEME), 'index.html']) {
      const css = f === 'index.html' ? bootCss().replace(/@font-face\s*\{[^}]*\}/g, '') : read(f);
      for (const v of fontValues(css)) if (!themeFont(v)) bad.push(`${f}: font ${v.value}`);
    }
    expect(bad).toEqual([]);
  });

  it('the font rule catches a family next to the theme font', () => {
    expect(themeFont({ shorthand: true, value: '800 12px/18px var(--by-font-body)' })).toBe(true);
    expect(themeFont({ shorthand: true, value: '14px Arial, var(--by-font-body)' })).toBe(false);
    expect(themeFont({ shorthand: true, value: '700 15px system-ui, sans-serif' })).toBe(false);
    expect(themeFont({ shorthand: false, value: "'Nunito', sans-serif" })).toBe(false);
  });

  it('the loading screen uses the theme fonts, with its own copies of the stacks', () => {
    const theme = rootTokens(read(THEME));
    const boot = rootTokens(bootCss());
    expect(boot.get('--by-font-display')).toBe(theme.get('--by-font-display'));
    expect(boot.get('--by-font-body')).toBe(theme.get('--by-font-body'));
    expect(bootCss()).toMatch(/@font-face\s*\{[^}]*font-family:\s*'Lilita One'/);
  });

  it('no inline style in the client sets a font of its own', () => {
    const bad = srcFiles
      .filter((f) => f.startsWith('src/client/') && f.endsWith('.ts') && !f.startsWith('src/client/render/'))
      .filter((f) => /font(-family)?:[^'"`;]*(system-ui|sans-serif|serif|monospace|Arial)/.test(read(f)));
    expect(bad).toEqual([]);
  });
});

describe('no dead style rules (#28)', () => {
  // The theme's classes are a published contract (theme.css header: "add, never rename or
  // remove"), shown on the component sheet even where no screen uses them yet.
  // The component sheet (theme/sample.*) shows classes on purpose; that does not count as a use.
  const code = srcFiles
    .filter((f) => /\.(ts|html)$/.test(f) && !f.includes('/theme/sample'))
    .concat('index.html')
    .map((f) => (f.endsWith('.ts') ? stripTsComments(read(f)) : read(f)))
    .join('\n');
  const used = (cls: string): boolean => {
    if (new RegExp(`(^|[^\\w-])${cls.replace(/-/g, '\\-')}($|[^\\w-])`).test(code)) return true;
    // A class built from a template (`is-${state}`, `t-${team}`, `arm${i}`): its prefix.
    for (let i = cls.length - 1; i >= 1; i--) {
      const cut = cls[i - 1] === '-' || cls[i - 1] === '_' || /^\d+$/.test(cls.slice(i));
      if (cut && code.includes(`${cls.slice(0, i)}\${`)) return true;
    }
    return false;
  };

  it('every class a style sheet styles is used somewhere in the client', () => {
    const dead: string[] = [];
    for (const f of cssFiles) {
      if (f === THEME) continue;
      const selectors = stripComments(read(f)).replace(/url\([^)]*\)/g, '').replace(/@media[^{]*\{/g, '{');
      const names = new Set<string>();
      for (const m of selectors.matchAll(/([^{}]+)\{/g)) for (const c of m[1]!.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) names.add(c[1]!);
      for (const n of names) if (!used(n)) dead.push(`${f}: .${n}`);
    }
    expect(dead).toEqual([]);
  });
});

describe('copy rules (#28)', () => {
  /** Client source without comments. */
  const shipped = srcFiles
    .filter((f) => f.startsWith('src/client/') && f.endsWith('.ts') && !f.includes('/theme/sample'))
    .map((f) => [f, stripTsComments(read(f))] as const);

  it('no string tells a player to run a developer command', () => {
    const hits = shipped.filter(([, t]) => /npm run|npx |yarn |pnpm |tsx server/.test(t)).map(([f]) => f);
    expect(hits).toEqual([]);
  });

  it('"home network" is said only by the PLAY menu\'s intro, which shows it on a page served from this computer or the home network (#18)', () => {
    const hits = shipped.filter(([, t]) => /home network/i.test(t)).map(([f]) => f);
    expect(hits).toEqual(['src/client/ui/play/playMenu.ts']);
  });

  it('the loading screen speaks in the game\'s words', () => {
    const text = read('index.html')
      .replace(/<(style|script)[\s\S]*?<\/\1>/g, '')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/<[^>]+>/g, ' ');
    expect(text).toMatch(/Loading/);
    expect(text).not.toMatch(/npm|localhost|vite|server\.ts/i);
  });
});
