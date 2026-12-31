// Issue #45: "What's new" — the latest CHANGELOG.md section, bundled at build time as
// __WHATS_NEW__ (scripts/build-info.ts), shown once per version in the garage. The version shown
// last is remembered on this device (localStorage). A brand-new pilot still in the first-time
// flow (tutorial/onboarding.ts) is not shown release notes; the version is only remembered.
// Decisions and text are pure (tests/whatsNew.test.ts); Game opens the dialog.

import { esc } from '../format';

/** A changelog section (scripts/changelog.ts WhatsNew). */
export interface WhatsNewNotes {
  version: string;
  date: string | null;
  lines: string[];
}

declare const __WHATS_NEW__: WhatsNewNotes | null | undefined;

/** This build's notes, or null (unbuilt, no changelog section yet). */
export const WHATS_NEW: WhatsNewNotes | null = typeof __WHATS_NEW__ === 'object' && __WHATS_NEW__ !== null ? __WHATS_NEW__ : null;

/** localStorage key: the version whose notes this device saw last (read and written by Game). */
export const WHATS_NEW_SEEN_KEY = 'boltyard.whatsNew';
/** Lines shown before "… and N more". */
const MAX_LINES = 12;

export type WhatsNewAction = 'show' | 'mark' | 'none';

export function whatsNewAction(i: {
  notes: WhatsNewNotes | null;
  /** The version whose notes this device saw last (null: never). */
  seen: string | null;
  /** The first-time flow still has a step to show (or is showing one). */
  firstRunPending: boolean;
}): WhatsNewAction {
  if (!i.notes || !i.notes.lines.length || i.seen === i.notes.version) return 'none';
  if (i.firstRunPending) return i.seen === null ? 'mark' : 'none';
  return 'show';
}

const plain = (s: string): string => esc(s.replace(/\*\*|__|`/g, '').trim());

/** The dialog body: `### ` headings, `- ` / `* ` list items, other lines as paragraphs. */
export function whatsNewHtml(notes: WhatsNewNotes): string {
  let html = '';
  let inList = false;
  const list = (on: boolean): void => {
    if (on !== inList) html += on ? '<ul>' : '</ul>';
    inList = on;
  };
  for (const line of notes.lines.slice(0, MAX_LINES)) {
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    const heading = /^#{3,6}\s+(.*)$/.exec(line);
    list(!!item);
    if (item) html += `<li>${plain(item[1]!)}</li>`;
    else if (heading) html += `<h4>${plain(heading[1]!)}</h4>`;
    else html += `<p>${plain(line)}</p>`;
  }
  const more = notes.lines.length - MAX_LINES;
  if (more > 0) {
    list(true);
    html += `<li>… and ${more} more</li>`;
  }
  list(false);
  return html;
}
