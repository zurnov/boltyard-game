// How the Online panel shows a server's refusal (`denied`: the connection stays; `error`: a
// close follows). A server draining before a deploy (issue #50) refuses with code 'updating':
// that is shown as a calm notice that stays, not a red line that fades. A server built from
// other rules than this page (issue #45, code 'updated') is calm too, with a Reload button.
// Whatever text a server sends, the panel gets one readable line.

import { GAME_UPDATED_CODE, GAME_UPDATED_MESSAGE, SERVER_UPDATING_CODE, SERVER_UPDATING_MESSAGE, type ServerMessage } from '../../shared/net/protocol';

export interface RefusalNotice {
  text: string;
  /** The panel's status tone: '' (neutral) or 'bad'. */
  tone: '' | 'bad';
  /** Clear the line after this long; 0 = it stays. */
  transientMs: number;
  /** Issue #45: offer a Reload button with the line (the page is older than the server). */
  reload?: true;
}

const MAX_TEXT = 200;
/** How long an ordinary `denied` stays on screen. */
const DENIED_MS = 6000;

/** Refusals shown calmly and kept on screen, with the line used when the server sent none. */
const CALM: Record<string, string> = {
  [SERVER_UPDATING_CODE]: SERVER_UPDATING_MESSAGE,
  [GAME_UPDATED_CODE]: GAME_UPDATED_MESSAGE,
};

export function refusalNotice(m: Extract<ServerMessage, { t: 'denied' | 'error' }>): RefusalNotice {
  const calm = typeof m.code === 'string' && Object.hasOwn(CALM, m.code) ? CALM[m.code]! : null;
  const said = typeof m.message === 'string' ? m.message.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT) : '';
  const text = said || calm || 'The server refused that request';
  if (m.code === GAME_UPDATED_CODE) return { text, tone: '', transientMs: 0, reload: true };
  if (calm) return { text, tone: '', transientMs: 0 };
  return { text, tone: 'bad', transientMs: m.t === 'denied' ? DENIED_MS : 0 };
}
