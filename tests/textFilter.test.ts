// The name and chat filter (issue #38, server/textFilter.ts): pure, no I/O. Literal cases only:
// what a player types and what the filter must say about it, including the usual evasions
// (leetspeak, look-alike letters from other scripts, full-width forms, spacing) and the usual
// false positives (Scunthorpe, cockpit).

import { describe, expect, it } from 'vitest';
import { TextFilter } from '../server/textFilter';

const f = new TextFilter();

describe('chat lines (#38)', () => {
  it('masks the rude words and keeps the rest of the line', () => {
    expect(f.maskChat('you are a fucking idiot')).toBe('you are a *** idiot');
    expect(f.maskChat('sh1t, missed again')).toBe('***, missed again');
    expect(f.maskChat('nice shot ΒΙΤCΗ')).toBe('nice shot ***');
    expect(f.maskChat('what the f u c k was that')).toBe('what the *** was that');
  });

  it('leaves clean lines and allow-listed words untouched', () => {
    for (const line of ['gg wp', 'Scunthorpe united!', 'check the cockpit', 'assassin build is strong', 'push B, I have the bomb']) expect(f.maskChat(line), line).toBe(line);
  });
});

describe('the operator\'s word lists (#38)', () => {
  it('extra block words are refused in names and masked in chat, in any spelling', () => {
    const g = new TextFilter({ block: ['wrenchface'] });
    expect(g.checkName('Wr3nchF4ce')).toBe('blocked');
    expect(g.maskChat('hi wrenchface')).toBe('hi ***');
    expect(f.checkName('wrenchface')).toBe('ok');
  });

  it('extra allow words pass, extra reserved names are reserved', () => {
    const g = new TextFilter({ allow: ['dickens'], reserved: ['Referee'] });
    expect(g.maskChat('read some dickens')).toBe('read some dickens');
    expect(g.checkName('Referee')).toBe('reserved');
    expect(g.checkName('R3feree')).toBe('reserved');
  });
});

describe('pilot and robot names (#38)', () => {
  it('refuses names with slurs or profanity', () => {
    for (const name of ['fuck', 'Bitch', 'shitlord', 'nigger', 'FaggotKing']) expect(f.checkName(name), name).toBe('blocked');
  });

  it('sees through leetspeak, look-alike letters, full-width forms and spacing', () => {
    const evasions = [
      'sh1t', '5h1t', 'b!tch', 'fvck', 'fuuuuck', // leetspeak, repeats
      'fцck', 'ѕhіt', 'FUСK', // Cyrillic letters that look Latin
      'ΒΙΤCΗ', // Greek capitals
      'ｆｕｃｋ', '𝐟𝐮𝐜𝐤', 'ⓕⓤⓒⓚ', // full-width, maths and circled forms
      'f u c k', 'f.u.c.k', 'f_u_c_k', 'S H I T head', // typed apart
    ];
    for (const name of evasions) expect(f.checkName(name), name).toBe('blocked');
  });

  it('reserves the staff, game and bot names in any spelling', () => {
    const reserved = ['Admin', 'ADMIN', 'Adm1n', 'Аdmin' /* Cyrillic А */, 'ＡＤＭＩＮ', 'Admin42', 'AdminBob', 'Bob Admin', 'the_moderator', 'Moderator', 'B0LTYARD', 'Boltyard', 'Server', 'ServerBot', 'Sparky-R1', 'Mauler-B12'];
    for (const name of reserved) expect(f.checkName(name), name).toBe('reserved');
    // …but not names that merely contain those letters
    for (const name of ['Badminton', 'Observer', 'Moderation Mike', 'Sparky', 'Admiral']) expect(f.checkName(name), name).toBe('ok');
  });

  it('allows ordinary names, including place names and game words that contain a rude word', () => {
    for (const name of ['Wrench', 'Scunthorpe', 'Cockpit', 'Penistone', 'Assassin', 'Classic Cat', 'Matsushita', 'Dickson', 'Pilot', 'Guest-12']) expect(f.checkName(name), name).toBe('ok');
  });
});
