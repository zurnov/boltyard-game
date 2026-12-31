// Team Deathmatch (§2.8): destroy the whole enemy team. One round, one life; timeout = draw.
// Everything it needs is in BaseMode.

import { BaseMode } from './types';

export class TdmMode extends BaseMode {
  readonly id = 'tdm';
  readonly name = 'Team Deathmatch';

  constructor() {
    super('tdm');
  }
}
