// Account files of the one-file-per-account store (before issue #32), as literal file text the
// way that store wrote them (`JSON.stringify(record)`, one line). Written out by hand: the
// import into SQLite must keep each of them exactly, never re-serialise them. Do not regenerate.
//
// WRENCH_V2: record version 2 (issue #37), profile version 3, a known pilot code and a known
// session token, so a test can sign in with both after the import:
//   pilot code  K7QM-W2XP-9HTD   (scrypt N=16384 r=8 p=1, 32 bytes, salt below)
//   token       legacy-session-token-0123456789abcdef   (SHA-256 below)
// BOLT_V1: record version 1 (before issue #37: no devices, no daily tally), profile version 3.
// DIAL_NEWER: record version 9, from a build newer than this one: kept as it is, never loaded.

export const WRENCH_ID = '1a2b3c4d5e6f7081';
export const WRENCH_CODE = 'K7QM-W2XP-9HTD';
export const WRENCH_TOKEN = 'legacy-session-token-0123456789abcdef';
export const WRENCH_V2 =
  '{"v":2,"id":"1a2b3c4d5e6f7081","name":"Wrench","codeSalt":"5eed5eed5eed5eed5eed5eed5eed5eed","codeHash":"3b21da108c24c39a08dd2018052f7fe37e20e174bf43e1da77b8b74af9423668","tokens":[{"hash":"c9f1bdc36e73f13e8abe69e435ab89922d7db2d889237c866fa3b4d61b999c98","created":1800000000000,"lastUsed":1800000000000}],"rev":17,"profile":{"version":3,"name":"Wrench","credits":2650,"xp":1240,"components":{"gears":3,"plates":1,"coils":0,"chips":2,"circuits":0},"inventory":{"rivet":1,"cell":2},"modules":[],"nextUid":1,"robots":[{"name":"Spanner","chassis":{"frame":"scoot","engine":"stocker"},"body":{"shell":"tin","batteries":["cell"]},"head":"bucket","weapons":[{"mechanism":"grip","barrels":["rivet"]},{"mechanism":"grip","barrels":["rivet"]}],"devices":[null,null],"paint":{}},{"name":"Empty platform","chassis":null,"body":null,"head":null,"weapons":[],"devices":[null,null],"paint":{}},{"name":"Empty platform","chassis":null,"body":null,"head":null,"weapons":[],"devices":[null,null],"paint":{}}],"selectedSlot":0,"upgrades":{"rivet":1},"stats":{"battles":5,"wins":3,"losses":2,"draws":0,"kills":9,"deaths":7,"damage":4100,"shotsFired":610,"shotsHit":240,"objectives":1,"creditsEarned":1150,"componentsEarned":6,"timePlayed":1500,"bestDamage":1320,"bestKills":3},"flags":{"howtoDismissed":true},"meta":{"day":"","missions":[],"rerolled":false,"claimed":[],"counters":{},"crate":null}},"created":1799500000000,"updated":1799900000000,"devices":{"dev-wrench-1":{"seq":12,"at":1799900000000}},"daily":{"day":"2027-01-14","credits":300,"xp":120,"components":1}}';

export const BOLT_ID = '9f8e7d6c5b4a3921';
export const BOLT_V1 =
  '{"v":1,"id":"9f8e7d6c5b4a3921","name":"Bolt","codeSalt":"00112233445566778899aabbccddeeff","codeHash":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc","tokens":[],"rev":3,"profile":{"version":3,"name":"Bolt","credits":1500,"xp":0,"components":{"gears":0,"plates":0,"coils":0,"chips":0,"circuits":0},"inventory":{},"modules":[],"nextUid":1,"robots":[{"name":"Robot","chassis":{"frame":"scoot","engine":"stocker"},"body":{"shell":"tin","batteries":["cell"]},"head":"bucket","weapons":[{"mechanism":"grip","barrels":["rivet"]},{"mechanism":"grip","barrels":["rivet"]}],"devices":[null,null],"paint":{}},{"name":"Empty platform","chassis":null,"body":null,"head":null,"weapons":[],"devices":[null,null],"paint":{}},{"name":"Empty platform","chassis":null,"body":null,"head":null,"weapons":[],"devices":[null,null],"paint":{}}],"selectedSlot":0,"upgrades":{},"stats":{"battles":0,"wins":0,"losses":0,"draws":0,"kills":0,"deaths":0,"damage":0,"shotsFired":0,"shotsHit":0,"objectives":0,"creditsEarned":0,"componentsEarned":0,"timePlayed":0,"bestDamage":0,"bestKills":0},"flags":{},"meta":{"day":"","missions":[],"rerolled":false,"claimed":[],"counters":{},"crate":null}},"created":1799000000000,"updated":1799000000000}';

export const DIAL_ID = 'abcdefabcdef0123';
export const DIAL_NEWER = '{"v":9,"id":"abcdefabcdef0123","name":"Dial","codeSalt":"00","codeHash":"00","tokens":[],"rev":1,"profile":{"version":3},"created":1,"updated":1,"futureField":true}';
