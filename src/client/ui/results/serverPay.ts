// What the results screen says about an online battle the server pays to the pilot account
// (issue #39), and when that pay is delayed (issue #118: the server could not pay it at the end,
// keeps it, and pays it on a retry or at its next start). Pure: no DOM.

export interface ServerPayFacts {
  /** The server pays this battle to the pilot account (a signed-in online battle). */
  paidByServer?: boolean;
  /** The server said it could not pay it yet (`rewardDelayed`). */
  payDelayed?: boolean;
  /** What the server said it paid (`reward`), if it said. */
  reward: unknown;
}

export interface ServerPayNote {
  kind: 'pending' | 'delayed';
  text: string;
}

/** The line under "Your battle" when the server pays it and the amounts are not shown; null when there is nothing to say. */
export function serverPayNote(d: ServerPayFacts): ServerPayNote | null {
  if (!d.paidByServer || d.reward) return null;
  if (d.payDelayed) {
    return { kind: 'delayed', text: 'Payment delayed: the server could not pay this battle yet. It keeps it and pays your pilot account as soon as it can — your garage shows it then.' };
  }
  return { kind: 'pending', text: 'The server pays this battle to your pilot account — your garage shows it once it is paid.' };
}
