// Child process for tests/accountStore.test.ts (issue #32, "killing the process mid-write loses at
// most the in-flight transaction"): writes account rows through AccountDb as fast as it can and
// prints each row's number once its transaction has committed, until the test kills it.
// Run: node --import tsx tests/fixtures/killedWriter.ts <DATA_DIR>

import { AccountDb } from '../../server/accountStore';

const dir = process.argv[2]!;
const db = await AccountDb.open(dir);
const record = (i: number): string => JSON.stringify({ v: 2, id: i.toString(16).padStart(16, '0'), name: `Pilot ${i}`, padding: 'x'.repeat(2000) });
for (let i = 1; ; i++) {
  const id = i.toString(16).padStart(16, '0');
  db.tx(() => db.insert(id, `pilot ${i}`, record(i), i));
  process.stdout.write(`${i}\n`);
  // Let the pipe drain now and then so the test sees the numbers while this keeps writing.
  if (i % 50 === 0) await new Promise((r) => setImmediate(r));
}
