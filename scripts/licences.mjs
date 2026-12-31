// The licence rule for everything outside the code that ships (sounds now; the model build in
// scripts/build-assets.mjs carries the same rule and can switch to this module). Pure: no I/O.

/** Licences we accept for anything that ships (verified on the source page for outside work). */
export const ALLOWED_LICENCES = ['CC0-1.0', 'BOLTYARD-own'];
/** Every licence record has these, as non-empty strings. */
export const LICENCE_FIELDS = ['name', 'author', 'source', 'licence', 'fetched'];

/** Problems with one licence record (`label` names it in the messages); empty = fine. */
export function licenceProblems(label, record) {
  const out = [];
  for (const k of LICENCE_FIELDS) if (!record[k] || typeof record[k] !== 'string') out.push(`${label} is missing "${k}"`);
  if (record.licence && !ALLOWED_LICENCES.includes(record.licence)) out.push(`licence "${record.licence}" is not allowed (${ALLOWED_LICENCES.join(', ')})`);
  return out;
}
