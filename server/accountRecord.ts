// The account record's own version (`v`) and its migrations (issue #30), separate from the
// profile it holds (src/shared/profile/migrations.ts). Pure, like the profile chain
// (tests/architecture.test.ts): no Node APIs here, server/accounts.ts does the file work.
//
// To change the record shape: bump RECORD_VERSION, append `{ from: old, to: old + 1, up }` to
// RECORD_MIGRATIONS, update AccountRecord / isRecord in accounts.ts, and test with a literal
// file of the old version (tests/fixtures/). Never edit a step that has shipped.
//
// One exception (issue #33): a NEW top-level field that an older build can ignore may be added
// without a bump, when (1) a record without it reads as a sensible default (accounts.ts cleans it
// when loading, like cleanNameFields), and (2) nothing an older build does with the record breaks
// it — older builds save the record object they read, so unknown fields survive their writes. A
// bump would make a rollback need the backups (an older server refuses newer records), which an
// additive field does not justify. Changing or removing a field, or one an older build would
// mishandle, still needs the bump. Fields added this way so far: `renamed`, `formerNames` (#33).

import type { Migration, Schema } from '../src/shared/profile/migrations';

export const RECORD_VERSION = 2;

export const RECORD_MIGRATIONS: readonly Migration[] = [
  // Issue #37 (the server owns the economy): the last op number per device, and the day's tally
  // of reported battle rewards. Progress itself is unchanged.
  { from: 1, to: 2, up: (r) => ({ ...r, devices: {}, daily: { day: '', credits: 0, xp: 0, components: 0 } }) },
];

export const RECORD_SCHEMA: Schema = { key: 'v', version: RECORD_VERSION, oldest: 1, migrations: RECORD_MIGRATIONS };
