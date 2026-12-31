// The name and chat filter (issue #38). Pure: no I/O, no Node APIs, so it is tested with literal
// cases (tests/textFilter.test.ts). The server runs every pilot name, robot name and chat line
// through it; the word lists the operator tunes (DATA_DIR/moderation/words.json) come in as
// `WordLists` (server/moderation.ts reads the file).
//
// Matching is the MIT `obscenity` package (English dataset and its recommended transformers:
// leetspeak, Unicode confusables, full-width forms, repeated letters, case), plus:
//  - a fold of the Greek and Cyrillic capitals and small capitals it leaves alone ("ΒΙΤCΗ"),
//    one UTF-16 unit for one, so match positions stay those of the original text;
//  - letters typed apart ("f u c k", "f.u.c.k"): a run of three or more one-letter words is
//    checked joined up;
//  - an allow-list for words the dataset gets wrong ("cockpit" in a robot game) and the
//    operator's own `allow` words; a block list of a few terms the dataset lacks plus the
//    operator's `block` words;
//  - reserved names nobody may fly under (admin, moderator, BOLTYARD, server, the bots' names
//    "Sparky-R1"…), compared after the same folds and leet digits, per word of the name.
//
// Kept apart from the pilot-name character rules (cleanName in src/shared/net/protocol.ts,
// issue #22's pilotName.ts): those decide which characters a name may have; this decides
// whether the words it spells are acceptable. Both are called.

import { englishDataset, englishRecommendedTransformers, parseRawPattern, RegExpMatcher } from 'obscenity';
import { listBotPresets } from '../src/sim/ai/presets';

export type NameVerdict = 'ok' | 'blocked' | 'reserved';

/** The operator's tuning (DATA_DIR/moderation/words.json). */
export interface WordLists {
  /** Extra words to refuse in names and mask in chat. */
  block?: string[];
  /** Words the built-in list flags wrongly (false positives). */
  allow?: string[];
  /** Extra names nobody may fly under. */
  reserved?: string[];
}

/** Words the English dataset flags that are fine here. */
export const BUILTIN_ALLOW = ['cockpit', 'penistone', 'dickson'];
/** Terms the English dataset lacks (obscenity pattern syntax: `|` = word boundary). */
export const BUILTIN_BLOCK = ['|kys|', 'phuck', 'niqqer', 'niqqa', 'hitler', '|nazi'];

/** The operator's words as safe patterns: letters, digits and single spaces, lower case (no pattern syntax). */
function plainWords(words: readonly unknown[] | undefined): string[] {
  const out: string[] = [];
  for (const w of words ?? []) {
    if (typeof w !== 'string') continue;
    const s = w.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (s.length >= 2) out.push(s);
  }
  return out.slice(0, 2000);
}

/**
 * Look-alike letters `obscenity` does not resolve, each to the Latin letter it imitates: Greek
 * and Cyrillic letters and the small capitals. One UTF-16 unit each way, so a position in the
 * folded text is the same position in the original.
 */
const LOOKALIKES: Record<string, string> = Object.fromEntries(
  [
    ['ΑАᴀ', 'a'],
    ['ΒВʙ', 'b'],
    ['СсϹϲᴄ', 'c'],
    ['ԁᴅ', 'd'],
    ['ΕЕεеᴇ', 'e'],
    ['ꜰ', 'f'],
    ['ɢ', 'g'],
    ['ΗНʜ', 'h'],
    ['ΙІιіɪ', 'i'],
    ['ЈјᴊϳЈ', 'j'],
    ['ΚКκкᴋ', 'k'],
    ['ӏʟ', 'l'],
    ['ΜМᴍ', 'm'],
    ['Νɴп', 'n'],
    ['ΟОοоᴏ', 'o'],
    ['ΡРρрᴘ', 'p'],
    ['ʀ', 'r'],
    ['ЅѕꜱЅ', 's'],
    ['ΤТτтᴛ', 't'],
    ['υᴜц', 'u'],
    ['νᴠ', 'v'],
    ['ᴡѡ', 'w'],
    ['ΧХχх', 'x'],
    ['ΥУγуʏ', 'y'],
    ['Ζᴢ', 'z'],
  ].flatMap(([from, to]) => [...from!].map((ch) => [ch, to!])),
);

/** The text with look-alike letters replaced, unit for unit (positions unchanged). */
export function foldLookalikes(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) out += LOOKALIKES[s[i]!] ?? s[i];
  return out;
}

/** Names nobody may fly under (compared per word, after folding; the operator can add more). */
export const RESERVED_NAMES = ['admin', 'administrator', 'moderator', 'mod', 'boltyard', 'server', 'system', 'operator', 'staff', 'official'];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b' };

/** A word as letters only, lower case, leet digits read as letters ("Adm1n" → "admin"; 1 is tried as i and as l). */
function leetForms(word: string): string[] {
  const w = word.toLowerCase();
  const read = (one: string): string => [...w].map((ch) => (ch === '1' ? one : (LEET[ch] ?? ch))).join('').replace(/[^\p{L}]/gu, '');
  const asI = read('i');
  const asL = read('l');
  return asL === asI ? [asI] : [asI, asL];
}

const squash = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The forms of a name compared with the reserved list: each word (split at spaces, - _ . and camelCase) and the whole name, trailing digits dropped. */
function nameForms(name: string): Set<string> {
  const base = foldLookalikes(name.normalize('NFKC'));
  const words = base.split(/[\s_.\-]+/).flatMap((w) => w.split(/(?<=\p{Ll})(?=\p{Lu})/u));
  const forms = new Set<string>();
  for (const w of [...words, words.join('')]) {
    const bare = w.replace(/\d+$/, '') || w;
    for (const f of leetForms(bare)) if (f) forms.add(f);
  }
  return forms;
}

/** A run of three or more one-letter words ("f u c k"): where it is in the text and the letters joined up. */
interface SpacedRun {
  start: number;
  /** Exclusive. */
  end: number;
  joined: string;
}

function spacedRuns(s: string): SpacedRun[] {
  const runs: SpacedRun[] = [];
  let cur: { start: number; end: number; letters: string[] } | null = null;
  const close = (): void => {
    if (cur && cur.letters.length >= 3) runs.push({ start: cur.start, end: cur.end, joined: cur.letters.join('') });
    cur = null;
  };
  for (const m of s.matchAll(/[\p{L}\p{N}]+/gu)) {
    const word = m[0];
    if ([...word].length !== 1) {
      close();
      continue;
    }
    const at = m.index!;
    if (cur) {
      cur.letters.push(word);
      cur.end = at + word.length;
    } else cur = { start: at, end: at + word.length, letters: [word] };
  }
  close();
  return runs;
}

export class TextFilter {
  private readonly matcher: RegExpMatcher;
  private readonly reserved: Set<string>;
  /** "Sparky-R1": a bot preset's name, its team letter and a number (sim/ai/roster.ts). */
  private readonly botName: RegExp;

  constructor(lists: WordLists = {}) {
    this.reserved = new Set([...RESERVED_NAMES, ...(lists.reserved ?? []).map(squash)].filter(Boolean));
    const bots = listBotPresets().map((p) => squash(p.name)).filter(Boolean);
    this.botName = new RegExp(`^(${bots.join('|')})[rb]\\d+$`, 'u');
    const ds = englishDataset.build();
    const extra = [...BUILTIN_BLOCK, ...plainWords(lists.block)];
    const firstId = Math.max(0, ...ds.blacklistedTerms.map((t) => t.id)) + 1;
    this.matcher = new RegExpMatcher({
      ...ds,
      ...englishRecommendedTransformers,
      blacklistedTerms: [...ds.blacklistedTerms, ...extra.map((w, i) => ({ id: firstId + i, pattern: parseRawPattern(w) }))],
      whitelistedTerms: [...(ds.whitelistedTerms ?? []), ...BUILTIN_ALLOW, ...plainWords(lists.allow)],
    });
  }

  /**
   * A chat line with every rude word replaced by `***` (the whole word it is part of, so
   * "fucking" does not leave "***ing"); a clean line comes back unchanged.
   */
  maskChat(text: string): string {
    const folded = foldLookalikes(text);
    const spans: [number, number][] = this.matcher.getAllMatches(folded).map((m) => [m.startIndex, m.endIndex + 1]);
    for (const r of spacedRuns(folded)) if (this.matcher.hasMatch(r.joined)) spans.push([r.start, r.end]);
    if (!spans.length) return text;
    const isWordChar = (i: number): boolean => i >= 0 && i < text.length && /[\p{L}\p{N}]/u.test(text[i]!);
    const whole = spans
      .map(([a, b]): [number, number] => {
        while (isWordChar(a - 1)) a--;
        while (isWordChar(b)) b++;
        return [a, b];
      })
      .sort((x, y) => x[0] - y[0]);
    let out = '';
    let at = 0;
    for (const [a, b] of whole) {
      if (b <= at) continue;
      out += text.slice(at, Math.max(at, a)) + (a >= at ? '***' : '');
      at = b;
    }
    return out + text.slice(at);
  }

  /** Whether a (cleaned) name may be used. */
  checkName(name: string): NameVerdict {
    if (this.hasBadWords(name)) return 'blocked';
    if (this.botName.test(squash(foldLookalikes(name.normalize('NFKC'))))) return 'reserved';
    for (const f of nameForms(name)) if (this.reserved.has(f)) return 'reserved';
    return 'ok';
  }

  private hasBadWords(text: string): boolean {
    const folded = foldLookalikes(text);
    return this.matcher.hasMatch(folded) || spacedRuns(folded).some((r) => this.matcher.hasMatch(r.joined));
  }
}
