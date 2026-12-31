// The account database's schema and its numbered migrations (issue #32). Pure: SQL text only,
// no Node APIs; server/accountStore.ts runs them. Separate from the account RECORD versions
// (server/accountRecord.ts, issue #30): a row's `record` column holds the whole account record
// as JSON with its own `v`, migrated in memory as before. This chain is for tables and indexes.
//
// To change the schema: append `{ version: last + 1, name, sql }` here and test it against a
// database made by the previous build (tests/accountStore.test.ts). Never edit a step that
// has shipped: a live database has already run it. A database whose schema_migrations holds a
// version this list does not know (made by a newer build) is never opened for writing.
//
// Tables that reference accounts(id): record_backups (1, a foreign key: gone with the account row);
// match history (2, issue #39) by account id without a foreign key, because a deleted account's
// row leaves `accounts` at once while it can still be undone (#33): the history follows the
// account's lifecycle through Accounts' personal-data hook instead (its name scrubbed at the
// delete request, its rows removed with the account for good). Friends (3, issue #123) the same
// way: friendships, social settings and blocks by account id, without foreign keys, hidden while
// the account is deleted and removed with it for good. Owed match pay (4, issue #118) the same way
// as the history. Pilot page switches (5, issue #35) the same way as friends. Sign-in identities (#33 and later) can move tokens out of the record. Accounts rows are only ever UPDATEd, never REPLACEd: a REPLACE would delete the row first and so take the rows
// referencing it (ON DELETE CASCADE) with it.

export interface DbMigration {
  version: number;
  name: string;
  /** One or more statements, run in one transaction with the schema_migrations row. */
  sql: string;
}

export const DB_MIGRATIONS: readonly DbMigration[] = [
  {
    version: 1,
    name: 'accounts, deleted accounts, record backups, JSON import ledger',
    sql: `
      -- One row per account. record = the account record as JSON (server/accounts.ts AccountRecord,
      -- any record version); name_key = its name's uniqueness key (NULL when a record from a newer
      -- build has no readable name). rowver goes up by one on every write by anyone (the running
      -- server or an admin command), so a running server sees what changed, as file mtimes did.
      CREATE TABLE accounts (
        id TEXT PRIMARY KEY,
        name_key TEXT UNIQUE,
        record TEXT NOT NULL,
        rowver INTEGER NOT NULL,
        saved INTEGER NOT NULL
      ) STRICT;
      -- A deleted account, kept DELETED_KEEP_DAYS (restorable with "accounts undelete"), then removed.
      CREATE TABLE deleted_accounts (
        id TEXT PRIMARY KEY,
        record TEXT NOT NULL,
        deleted_at INTEGER NOT NULL
      ) STRICT;
      -- The record as it was before a version migration rewrote it (issue #30's .bak files), once
      -- per account and tag ("v1-p3"); never overwritten; gone with the account.
      CREATE TABLE record_backups (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        text TEXT NOT NULL,
        saved INTEGER NOT NULL,
        PRIMARY KEY (account_id, tag)
      ) STRICT;
      -- Which <id>.json files of the old one-file-per-account store were imported (with the hash
      -- of the text imported), so a second start imports nothing twice.
      CREATE TABLE json_imports (
        file TEXT PRIMARY KEY,
        account_id TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        imported INTEGER NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 2,
    name: 'match history and the online match payment ledger (issue #39)',
    sql: `
      -- One row per finished online match (server/matchHistory.ts), kept MATCH_DAYS (default 180).
      -- winner: 'red', 'blue' or 'draw'; reason: the end line ("All enemies destroyed", or why it
      -- stopped early). Times are wall-clock ms.
      CREATE TABLE matches (
        id TEXT PRIMARY KEY,
        room TEXT NOT NULL,
        mode TEXT NOT NULL,
        map TEXT NOT NULL,
        started INTEGER NOT NULL,
        ended INTEGER NOT NULL,
        winner TEXT NOT NULL,
        reason TEXT NOT NULL
      ) STRICT;
      CREATE INDEX matches_ended ON matches (ended);
      -- One row per human in a match: an account pilot by account id, a guest by name only
      -- (account_id NULL). seat = the robot id flown. credits / xp = what the server paid that
      -- account for it (NULL for a guest, whose browser pays them, or when a reported battle had
      -- already paid that match). Removed with the match. account_id holds an accounts(id) without a
      -- foreign key (see the top of this file): a deleted account's name here becomes "Deleted
      -- pilot" at the delete request and its rows go when the account is removed for good.
      CREATE TABLE match_players (
        match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
        seat INTEGER NOT NULL,
        account_id TEXT,
        name TEXT NOT NULL,
        team TEXT NOT NULL,
        kills INTEGER NOT NULL,
        deaths INTEGER NOT NULL,
        damage INTEGER NOT NULL,
        objectives INTEGER NOT NULL,
        outcome TEXT NOT NULL,
        left_early INTEGER NOT NULL,
        credits INTEGER,
        xp INTEGER
      ) STRICT;
      CREATE INDEX match_players_match ON match_players (match_id);
      CREATE UNIQUE INDEX match_players_account ON match_players (account_id, match_id);
      -- Each online match is paid once per account: the first claim wins, made by the server at
      -- the match's end (source 'server') or by a battle the browser reported with that match's
      -- id (source 'report', a match the server could not pay). Kept as long as the matches, and
      -- through a delete that can still be undone; removed with the account for good.
      CREATE TABLE match_payments (
        match_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        source TEXT NOT NULL,
        paid INTEGER NOT NULL,
        PRIMARY KEY (match_id, account_id)
      ) STRICT;
      CREATE INDEX match_payments_paid ON match_payments (paid);
    `,
  },
  {
    version: 3,
    name: 'friends, social settings and blocks between pilot accounts (issue #123)',
    sql: `
      -- One row per pair of pilot accounts, a_id < b_id (server/friends.ts). state: 'pending' (a
      -- request, deleted after 30 days), 'accepted' (friends, until removed or the account is gone)
      -- or 'declined' (kept 7 days as the cooldown on asking again, hidden from both lists).
      -- requested_by = whichever of the two asked. Times are wall-clock ms. Like the match history,
      -- ids without a foreign key: a deleted account's rows stay while the delete can be undone and
      -- go when it is removed for good (Accounts' personal-data hook).
      CREATE TABLE friendships (
        a_id TEXT NOT NULL,
        b_id TEXT NOT NULL,
        state TEXT NOT NULL CHECK (state IN ('pending', 'accepted', 'declined')),
        requested_by TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (a_id, b_id),
        CHECK (a_id < b_id),
        CHECK (requested_by IN (a_id, b_id))
      ) STRICT;
      CREATE INDEX friendships_b ON friendships (b_id);
      -- A pilot's social switches; no row = the defaults. Phase 4 uses requests; show_online and
      -- invites are for presence and party invites (#124, #125).
      CREATE TABLE social_settings (
        account_id TEXT PRIMARY KEY,
        show_online TEXT NOT NULL DEFAULT 'friends' CHECK (show_online IN ('friends', 'nobody')),
        invites TEXT NOT NULL DEFAULT 'friends' CHECK (invites IN ('friends', 'nobody')),
        requests TEXT NOT NULL DEFAULT 'everyone' CHECK (requests IN ('everyone', 'nobody')),
        updated_at INTEGER NOT NULL
      ) STRICT;
      -- A block between two pilot accounts (the #38 Block button when both are signed in), until
      -- unblocked or either account is removed for good. Guests' blocks stay in their browser.
      CREATE TABLE blocks (
        blocker_id TEXT NOT NULL,
        blocked_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (blocker_id, blocked_id)
      ) STRICT;
      CREATE INDEX blocks_blocked ON blocks (blocked_id);
    `,
  },
  {
    version: 4,
    name: 'owed online match pay (issue #118)',
    sql: `
      -- What a running or unpaid online match owes each pilot account (server/matchHistory.ts), so
      -- a hard crash or a failed settle cannot lose it: written at the match's start and every
      -- OWED_SAVE_MS while it runs (final = 0: the last tally, paid as a draw if the server dies),
      -- or with the match's real result when paying it failed (final = 1, never replaced by a
      -- tally). Removed in the same transaction that pays the match (match_payments keeps the pay
      -- once per match and account), so a row here is always still to be paid: the next start, or
      -- the next retry, pays it. match = the match (JSON: room, mode, map, started, ended, winner,
      -- reason); pilot = the account pilot's seat, team, robot and battle result (JSON). Like the
      -- history, by account id without a foreign key; removed with the account for good.
      CREATE TABLE owed_payments (
        match_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        seat INTEGER NOT NULL,
        final INTEGER NOT NULL CHECK (final IN (0, 1)),
        saved INTEGER NOT NULL,
        match TEXT NOT NULL,
        pilot TEXT NOT NULL,
        PRIMARY KEY (match_id, account_id)
      ) STRICT;
      CREATE INDEX owed_payments_account ON owed_payments (account_id);
    `,
  },
  {
    version: 5,
    name: 'pilot profile page switches (issue #35)',
    sql: `
      -- A pilot's switches for their profile page (server/pilotPage.ts); no row = the defaults.
      -- visibility: who sees the whole page ('everyone', 'friends' or 'nobody'; name and level are
      -- always shown). showcase: the robot slot shown, NULL = the robot they fly. Like the friends
      -- tables, by account id without a foreign key; removed with the account for good.
      CREATE TABLE pilot_pages (
        account_id TEXT PRIMARY KEY,
        visibility TEXT NOT NULL DEFAULT 'everyone' CHECK (visibility IN ('everyone', 'friends', 'nobody')),
        showcase INTEGER CHECK (showcase IS NULL OR showcase >= 0),
        updated_at INTEGER NOT NULL
      ) STRICT;
    `,
  },
];

export const DB_VERSION = DB_MIGRATIONS[DB_MIGRATIONS.length - 1]!.version;
