// Issue #118: what the results screen says about an online battle the server pays to the pilot
// account (ui/results/serverPay.ts), including when that pay is delayed.

import { describe, expect, it } from 'vitest';
import { serverPayNote } from '../src/client/ui/results/serverPay';

const reward = { credits: 178, xp: 410 };

describe('the results screen line about server pay (issues #39, #118)', () => {
  it('nothing to say when the battle is not the server\'s to pay, or when the amounts are shown', () => {
    expect(serverPayNote({ paidByServer: false, payDelayed: false, reward: null })).toBeNull();
    expect(serverPayNote({ reward })).toBeNull();
    expect(serverPayNote({ paidByServer: true, reward })).toBeNull();
  });

  it('paid by the server, amounts not here (yet): the garage shows it once it is paid', () => {
    expect(serverPayNote({ paidByServer: true, reward: null })).toEqual({
      kind: 'pending',
      text: 'The server pays this battle to your pilot account — your garage shows it once it is paid.',
    });
  });

  it('the server could not pay it yet: says the payment is delayed, kept, and paid later', () => {
    expect(serverPayNote({ paidByServer: true, payDelayed: true, reward: null })).toEqual({
      kind: 'delayed',
      text: 'Payment delayed: the server could not pay this battle yet. It keeps it and pays your pilot account as soon as it can — your garage shows it then.',
    });
  });

  it('a reward that came after all wins over the delay', () => {
    expect(serverPayNote({ paidByServer: true, payDelayed: true, reward })).toBeNull();
  });
});
