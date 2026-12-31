// Links to the privacy notice and terms of play (served by the production server at /privacy
// and /terms, server/legal.ts) and the age line on account creation (issue #43). Shown in the
// account dialog, the Online panel and the Settings footer; the loading screen in index.html
// carries the same two links. A static build (deploy/pages/) has its own two pages under its base path.
// They open in a new tab so a battle or a dialog is not lost.

// Vite's base path; typed by hand because the tests' tsconfig has no Vite types.
const BASE = (import.meta as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
export const PRIVACY_URL = `${BASE}privacy`;
export const TERMS_URL = `${BASE}terms`;
export const AGE_LINE = 'You must be 13 or older (16 in some EU countries) to make an account.';

const link = (href: string, text: string): string => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;

/** "Privacy notice · Terms of play" as two links. */
export function legalLinksHtml(): string {
  return `${link(PRIVACY_URL, 'Privacy notice')} · ${link(TERMS_URL, 'Terms of play')}`;
}

/** The age line with a link to the notice (account creation). */
export function ageLineHtml(): string {
  return `${AGE_LINE} ${link(PRIVACY_URL, 'How your data is kept')}`;
}
