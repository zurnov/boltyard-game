// Issue #26: one attempt to take the robot back after the connection dropped mid-battle, without
// the Online panel: open a socket to the battle's server, say `hello`, and once the room list
// comes ask for the room with the resume token (issue #25). The answer is `start` (the battle
// again: the socket is handed on, its later messages kept in the client's backlog for the match
// driver, as OnlineFlow does) or a refusal. Issue #127: hello carries the resume token as well, so
// a signed-in pilot's socket the server still holds is replaced; "already connected" is tried
// again. Game runs the attempts (connectionState's RetryRun) and draws the banner.

import type { ClientMessage } from '../../shared/net/protocol';
import { canAutoRetry, retryableRefusal } from './connectionState';
import { NetClient, netSimFromUrl } from './NetClient';
import type { StartMessage } from './OnlineFlow';

/** An attempt that has heard nothing decisive by now (ms) is given up: a black-holed network can hang a socket for long. */
export const REJOIN_ATTEMPT_TIMEOUT_MS = 5000;

export interface RejoinAttemptOptions {
  url: string;
  hello: Extract<ClientMessage, { t: 'hello' }>;
  room: string;
  resume: string;
  /** Back in: the socket (now the battle's) and its `start`. */
  onStart(client: NetClient, msg: StartMessage): void;
  /**
   * Did not get in. `final`: trying again by itself will not help (a refusal, or a close that is
   * not one to retry). `refused`: the server said no (`denied` / `error`), so the seat is gone;
   * a close alone never says that.
   */
  onFail(final: boolean, reason: string, refused: boolean): void;
}

export class RejoinAttempt {
  private client: NetClient | null;
  private readonly timer: ReturnType<typeof setTimeout>;
  private over = false;

  constructor(private readonly o: RejoinAttemptOptions) {
    const c = new NetClient(o.url, netSimFromUrl());
    this.client = c;
    let asked = false;
    // Issue #127: the resume token rides in hello too, so a signed-in pilot's new socket replaces
    // the old one the server still holds (instead of being refused as already connected).
    c.onOpen = () => c.send({ ...o.hello, resume: o.resume });
    c.listen((m) => {
      if (this.over) return;
      if (m.t === 'rooms' && !asked) {
        asked = true;
        c.send({ t: 'join', room: o.room, resume: o.resume });
      } else if (m.t === 'start') {
        this.end();
        // Handed on: what comes next (the first full snapshot!) waits in the backlog for the driver.
        c.onClose = null;
        c.onMessage = null;
        this.client = null;
        o.onStart(c, m);
      } else if (m.t === 'denied') {
        // Refused for sending too fast is worth another try; any other refusal stands.
        if (m.code === 'too-fast') this.fail(false, m.message, false);
        else this.fail(true, m.message, true);
      } else if (m.t === 'error') {
        // Issue #127: "already connected" only means the old socket has not gone yet: try again.
        if (retryableRefusal(m.code)) this.fail(false, m.message, false);
        else this.fail(true, m.message, true);
      }
    });
    c.onClose = (info) => this.fail(!canAutoRetry(info.code), info.reason || `connection closed, code ${info.code}`, false);
    this.timer = setTimeout(() => this.fail(false, 'No answer from the server', false), REJOIN_ATTEMPT_TIMEOUT_MS);
  }

  /** Stop the attempt (the player went to the garage, the window closed); nothing is reported. */
  cancel(): void {
    this.end();
    this.client?.close();
    this.client = null;
  }

  private end(): void {
    this.over = true;
    clearTimeout(this.timer);
  }

  private fail(final: boolean, reason: string, refused: boolean): void {
    if (this.over) return;
    this.end();
    this.client?.close();
    this.client = null;
    this.o.onFail(final, reason, refused);
  }
}
