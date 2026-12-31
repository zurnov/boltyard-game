// Tests the unattended Windows deploy path without elevation and without touching the real
// server: deploy/windows/agent-deploy.ps1 runs in -TestMode (task control replaced by log
// lines) against temp folders, with a local HTTP stub for /healthz, /config.json and /; plus
// the parts of scripts/deploy-windows.mjs that do not need the real task.
//
//   npm run check:agent-deploy            (Windows only; Windows PowerShell 5.1 + Node)
//   node scripts/agent-deploy-check.mjs --tmp <dir> --server-parent <dir>
//
// The deploy folder lives under --tmp (default: the system temp folder) and the fake server
// folder under --server-parent (default: <repo>/.agent-deploy-check). They should inherit
// DIFFERENT permissions so the "installed files inherit from the server folder" check means
// something; the test says so if they do not.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { deploy, dropArchive, findBuildId, getHealth, healthGate, pack, sha256File, trackedChanges, waitForStatus } from './deploy-windows.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const AGENT = path.join(REPO, 'deploy', 'windows', 'agent-deploy.ps1');
const SETUP = path.join(REPO, 'deploy', 'windows', 'setup-agent-deploy.ps1');

if (process.platform !== 'win32') {
  console.log('check:agent-deploy: Windows only (it runs Windows PowerShell 5.1). Skipped.');
  process.exit(0);
}

const args = process.argv.slice(2);
const argVal = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const TMP = fs.mkdtempSync(path.join(argVal('--tmp', os.tmpdir()), 'agent-deploy-check-'));
const SERVER_PARENT_BASE = argVal('--server-parent', path.join(REPO, '.agent-deploy-check'));
fs.mkdirSync(SERVER_PARENT_BASE, { recursive: true });
const SERVER_PARENT = fs.mkdtempSync(path.join(SERVER_PARENT_BASE, 'run-'));

const MTIME = 1762900000; // fixed tar mtime (seconds)
const results = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ------------------------------------------------------------------ tar writer (for crafted archives)
function header({ name, size = 0, type = '0', prefix = '', linkname = '', magic = 'ustar\u000000', mtime = MTIME }) {
  const b = Buffer.alloc(512);
  b.write(name, 0, 100, 'latin1');
  b.write('0000644\0', 100, 'latin1');
  b.write('0000000\0', 108, 'latin1');
  b.write('0000000\0', 116, 'latin1');
  b.write(size.toString(8).padStart(11, '0') + '\0', 124, 'latin1');
  b.write(mtime.toString(8).padStart(11, '0') + '\0', 136, 'latin1');
  b.write('        ', 148, 'latin1');
  b.write(type, 156, 'latin1');
  b.write(linkname, 157, 100, 'latin1');
  b.write(magic, 257, 'latin1');
  b.write(prefix, 345, 155, 'latin1');
  let sum = 0;
  for (const x of b) sum += x;
  b.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'latin1');
  return b;
}
const pad = (buf) => Buffer.concat([buf, Buffer.alloc((512 - (buf.length % 512)) % 512)]);
function paxBody(obj) {
  const recs = Object.entries(obj).map(([k, v]) => {
    const tail = ` ${k}=${v}\n`;
    let len = tail.length + 1;
    while (String(len).length + tail.length !== len) len++;
    return `${len}${tail}`;
  });
  return Buffer.from(recs.join(''), 'utf8');
}
function tarBuf(entries, { end = true, trailer = null } = {}) {
  const parts = [];
  for (const e of entries) {
    if (e.pax) { const body = paxBody(e.pax); parts.push(header({ name: 'PaxHeader/x', size: body.length, type: 'x' }), pad(body)); }
    if (e.gnuLong) { const body = Buffer.from(e.gnuLong + '\0', 'latin1'); parts.push(header({ name: '././@LongLink', size: body.length, type: 'L', magic: 'ustar  \0' }), pad(body)); }
    const type = e.type ?? '0';
    const data = e.data == null ? Buffer.alloc(0) : Buffer.isBuffer(e.data) ? e.data : Buffer.from(e.data);
    const h = header({ name: e.name, size: type === '5' ? 0 : data.length, type, prefix: e.prefix ?? '', linkname: e.linkname ?? '' });
    if (e.badChecksum) h[0] ^= 1;
    parts.push(h);
    if (type !== '5' && data.length) parts.push(pad(data));
  }
  if (end) parts.push(Buffer.alloc(1024));
  if (trailer) parts.push(trailer);
  return Buffer.concat(parts);
}
const tgz = (entries, o) => zlib.gzipSync(tarBuf(entries, o));

// ------------------------------------------------------------------ fixtures
const LONG_DIR = 'm'.repeat(60);
const LONG_FILE = 'n'.repeat(60) + '.glb';
const NEW = {
  'dist/index.html': '<!doctype html><title>B</title><script type="module" src="/assets/boot-B.js"></script>\n',
  'dist/config.json': '{"note":"B"}\n',
  'dist/assets/boot-B.js': 'const K=`bbbbbbb 2026-11-12`;console.log(K);\n',
  'dist/assets/boot-B.js.br': randomBytes(4096), // incompressible: makes the archive > 4 KB
  [`dist/models/${LONG_DIR}/${LONG_FILE}`]: 'long path model B\n',
  'dist-server/serve.mjs': '// serve B\n',
};
function newEntries(over = {}) {
  const files = { ...NEW, ...over };
  const out = [{ name: 'dist/', type: '5' }, { name: 'dist/assets/', type: '5' }, { name: 'dist-server/', type: '5' }];
  for (const [name, data] of Object.entries(files)) {
    if (data === null) continue;
    if (name.length > 100) { const cut = name.lastIndexOf('/'); out.push({ name: name.slice(cut + 1), prefix: name.slice(0, cut), data }); }
    else out.push({ name, data });
  }
  return out;
}
function writeTree(root, files) {
  for (const [rel, data] of Object.entries(files)) {
    const p = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, data);
  }
}
let envCount = 0;
function makeEnv(name) {
  const id = `${String(++envCount).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 30)}`;
  const deployRoot = path.join(TMP, id, 'deploy');
  const server = path.join(SERVER_PARENT, id);
  for (const d of ['incoming', 'log', 'staging']) fs.mkdirSync(path.join(deployRoot, d), { recursive: true });
  writeTree(server, {
    'dist/index.html': '<!doctype html><title>A</title>\n',
    'dist/assets/boot-A.js': 'const K=`aaaaaaa 2026-11-01`;\n',
    'dist-server/serve.mjs': '// serve A\n',
    'previous/dist/index.html': '<!doctype html><title>Z</title>\n',
    'previous/dist-server/serve.mjs': '// serve Z\n',
    'run.cmd': '@echo off\r\nset JOIN_CODE=test-only\r\n',
    'data/p1.json': '{"name":"p1"}',
    'logs/server.log': 'log line\n',
  });
  return { id, deployRoot, server, incoming: path.join(deployRoot, 'incoming'), drop: path.join(deployRoot, 'incoming', 'boltyard-build.tgz'), status: path.join(deployRoot, 'log', 'status.json') };
}
function snapshot(root) {
  const out = {};
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      const rel = path.relative(root, p).split(path.sep).join('/');
      if (e.isDirectory()) { out[rel + '/'] = 'dir'; walk(p); } else out[rel] = fs.readFileSync(p).toString('base64');
    }
  };
  walk(root);
  return out;
}
function sameSnapshot(a, b) {
  const ka = Object.keys(a).sort(), kb = Object.keys(b).sort();
  if (ka.join('|') !== kb.join('|')) return `entries differ: only before [${ka.filter((k) => !(k in b)).join(', ')}], only after [${kb.filter((k) => !(k in a)).join(', ')}]`;
  const diff = ka.filter((k) => a[k] !== b[k]);
  return diff.length ? `content differs: ${diff.join(', ')}` : null;
}
const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null);
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const actions = (env) => (read(path.join(env.deployRoot, 'test-actions.log')) ?? '').trim().split(/\r?\n/).filter(Boolean).join(',');

// ------------------------------------------------------------------ HTTP stub of the game server
const stub = { serverRoot: null, clients: 0, delayMs: 0, noClients: false };
const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz' && stub.delayMs) await sleep(stub.delayMs);
  let broken = true;
  try { broken = fs.readFileSync(path.join(stub.serverRoot, 'dist-server', 'serve.mjs'), 'utf8').includes('BROKEN'); } catch { /* missing = broken */ }
  const json = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
  if (req.url === '/healthz') return stub.noClients ? json(200, { ok: true }) : json(broken ? 503 : 200, { ok: !broken, uptimeS: 1, clients: stub.clients, rooms: 0 });
  if (req.url === '/config.json') return broken ? json(500, { error: 'x' }) : json(200, { boltyard: 1, ws: '/ws', joinCode: true, accounts: true });
  if (req.url === '/') {
    try { const b = fs.readFileSync(path.join(stub.serverRoot, 'dist', 'index.html')); res.writeHead(200, { 'content-type': 'text/html' }); return res.end(b); } catch { /* fallthrough */ }
  }
  res.writeHead(404); res.end('nope');
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const BASE = `http://127.0.0.1:${server.address().port}`;
const DEAD = await new Promise((r) => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(`http://127.0.0.1:${p}`)); }); });

function runAgent(env, extra = [], health = BASE) {
  return new Promise((resolve) => {
    const p = spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', AGENT,
      '-DeployRoot', env.deployRoot, '-ServerRoot', env.server, '-HealthBase', health, '-TaskName', 'BoltyardTest', '-TestMode',
      '-StartWaitSeconds', '0', '-HealthRetries', '3', '-HealthDelaySeconds', '1', '-MinArchiveBytes', '100', ...extra], { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { out += d; });
    const t = setTimeout(() => p.kill(), 180000);
    p.on('close', (code) => { clearTimeout(t); resolve({ code, out }); });
  });
}

async function check(name, fn) {
  const started = Date.now();
  try {
    const problems = [];
    const note = await fn((cond, msg) => { if (!cond) problems.push(msg); });
    results.push({ name, ok: problems.length === 0, info: problems.length ? problems.join('; ') : note ?? '', ms: Date.now() - started });
  } catch (e) {
    results.push({ name, ok: false, info: `threw: ${e.stack || e}`, ms: Date.now() - started });
  }
  const r = results[results.length - 1];
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${name}  (${(r.ms / 1000).toFixed(1)} s)${r.info ? `  -- ${r.info}` : ''}`);
}

/** Drop `archive` (Buffer) into a fresh env, run the agent, check the expected result and that nothing changed. */
async function expectNoChange(name, archive, { result, reason, extra = [], clients = 0, noClients = false, consumed = true }) {
  await check(name, async (ok) => {
    const env = makeEnv(name);
    if (archive) fs.writeFileSync(env.drop, archive);
    stub.serverRoot = env.server; stub.clients = clients; stub.noClients = noClients;
    const before = snapshot(env.server);
    const r = await runAgent(env, extra);
    stub.clients = 0; stub.noClients = false;
    const s = readJson(env.status);
    ok(s.result === result, `result ${s.result} (want ${result}): ${s.reason}`);
    if (reason) ok(reason.test(s.reason), `reason "${s.reason}" does not match ${reason}`);
    ok(sameSnapshot(before, snapshot(env.server)) === null, `server folder changed: ${sameSnapshot(before, snapshot(env.server))}`);
    ok(actions(env) === '', `task control used: ${actions(env)}`);
    if (archive) ok(fs.existsSync(env.drop) === !consumed, consumed ? 'archive still in incoming' : 'archive was removed');
    ok(fs.readdirSync(path.join(env.deployRoot, 'staging')).filter((n) => n.startsWith('run-')).length === 0, 'run folder left in staging');
    ok(r.code !== null, 'agent did not exit');
    return s.reason;
  });
}

// ================================================================== agent-deploy.ps1
console.log(`agent-deploy-check: deploy folders under ${TMP}, server folders under ${SERVER_PARENT}, stub ${BASE}`);

await check('PowerShell 5.1 parses every deploy/windows/*.ps1 without errors', async (ok) => {
  const files = fs.readdirSync(path.join(REPO, 'deploy', 'windows')).filter((f) => f.endsWith('.ps1'));
  const cmd = `$PSVersionTable.PSVersion.ToString(); foreach ($f in @(${files.map((f) => `'${path.join(REPO, 'deploy', 'windows', f)}'`).join(',')})) { $t=$null;$e=$null; [void][System.Management.Automation.Language.Parser]::ParseFile($f,[ref]$t,[ref]$e); "$([IO.Path]::GetFileName($f))=$($e.Count)" }`;
  const r = spawnSync('powershell', ['-NoProfile', '-Command', cmd], { encoding: 'utf8' });
  const lines = r.stdout.trim().split(/\r?\n/);
  ok(lines[0].startsWith('5.1'), `not Windows PowerShell 5.1: ${lines[0]}`);
  for (const l of lines.slice(1)) ok(l.endsWith('=0'), `parse errors: ${l}`);
  for (const f of files) ok(!/[^\x00-\x7f]/.test(fs.readFileSync(path.join(REPO, 'deploy', 'windows', f), 'latin1')), `${f} has non-ASCII bytes (PowerShell 5.1 would misread them)`);
  return `PS ${lines[0]}; ${lines.slice(1).join(' ')}`;
});

await expectNoChange('nothing to deploy', null, { result: 'nothing' });

await check('a second deploy into the same folders replaces the first status file (no stale status.json, no .tmp left)', async (ok) => {
  const env = makeEnv('twice');
  stub.serverRoot = env.server;
  fs.writeFileSync(env.drop, tgz(newEntries()));
  await runAgent(env);
  const first = readJson(env.status);
  await new Promise((r) => setTimeout(r, 1100));
  fs.writeFileSync(env.drop, tgz(newEntries()));
  const r = await runAgent(env);
  const second = readJson(env.status);
  ok(second.result === 'deployed', `second result ${second.result}: ${second.reason}
${r.out}`);
  ok(second.startedAt !== first.startedAt, `status.json was not replaced by the second run (still ${first.startedAt})
${r.out}`);
  ok(!fs.existsSync(env.status + '.tmp'), 'status.json.tmp left behind');
});

await check('good archive deploys; previous = the old build; run.cmd, data, logs untouched; permissions inherited', async (ok) => {
  const env = makeEnv('good');
  fs.writeFileSync(env.drop, tgz(newEntries()));
  stub.serverRoot = env.server;
  const before = snapshot(env.server);
  const r = await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'deployed', `result ${s.result}: ${s.reason}\n${r.out}`);
  ok(r.code === 0, `exit code ${r.code}`);
  ok(s.buildId === 'bbbbbbb 2026-11-12', `buildId ${s.buildId}`);
  ok(s.previousBuildId === 'aaaaaaa 2026-11-01', `previousBuildId ${s.previousBuildId}`);
  ok(/^[0-9a-f]{64}$/.test(s.archiveSha256 || ''), 'no sha256 in status');
  ok(actions(env) === 'stop,start', `actions ${actions(env)}`);
  ok(!fs.existsSync(env.drop), 'archive still in incoming');
  const after = snapshot(env.server);
  for (const [rel, data] of Object.entries(NEW)) ok(after[rel] === Buffer.from(data).toString('base64'), `installed ${rel} differs`);
  ok(after['previous/dist/index.html'] === before['dist/index.html'], 'previous/dist is not the old dist');
  ok(after['previous/dist-server/serve.mjs'] === before['dist-server/serve.mjs'], 'previous/dist-server is not the old dist-server');
  ok(!Object.keys(after).some((k) => k.includes('boot-A.js') && !k.startsWith('previous/')), 'old files left in dist');
  ok(!Object.values(after).includes(Buffer.from('<!doctype html><title>Z</title>\n').toString('base64')), 'the older previous (Z) was not replaced');
  for (const k of ['run.cmd', 'data/p1.json', 'logs/server.log']) ok(after[k] === before[k], `${k} changed`);
  ok(Object.keys(after).filter((k) => !k.startsWith('dist') && !k.startsWith('previous/')).sort().join() === Object.keys(before).filter((k) => !k.startsWith('dist') && !k.startsWith('previous/')).sort().join(), 'other entries in the server folder changed');
  const mt = Math.round(fs.statSync(path.join(env.server, 'dist', 'index.html')).mtimeMs / 1000);
  ok(mt === MTIME, `mtime not kept from the archive: ${mt}`);
  ok(fs.readdirSync(path.join(env.deployRoot, 'staging')).filter((n) => n.startsWith('run-')).length === 0, 'run folder left in staging');
  ok(!fs.existsSync(path.join(env.deployRoot, 'staging', 'swap-journal.json')), 'journal left behind');
  // Permissions: every installed file must carry exactly what a new file in the server folder
  // gets, and that must differ from what files get in staging (else the check proves nothing).
  const ps = `
    function key($p) { ((Get-Acl -LiteralPath $p).Access | ForEach-Object { "$($_.IdentityReference)|$($_.FileSystemRights)|$($_.AccessControlType)" } | Sort-Object) -join ';' }
    $fresh = Join-Path '${env.server}' 'acl-fresh.txt'; Set-Content -LiteralPath $fresh x; $want = key $fresh; Remove-Item -LiteralPath $fresh
    $sf = Join-Path '${path.join(env.deployRoot, 'staging')}' 'acl-fresh.txt'; Set-Content -LiteralPath $sf x; $stg = key $sf; Remove-Item -LiteralPath $sf
    $bad = 0; $n = 0
    Get-ChildItem -LiteralPath '${path.join(env.server, 'dist')}','${path.join(env.server, 'dist-server')}' -Recurse -Force | ForEach-Object {
      $n++; $a = Get-Acl -LiteralPath $_.FullName
      if ($a.AreAccessRulesProtected -or @($a.Access | Where-Object { -not $_.IsInherited }).Count -or (-not $_.PSIsContainer -and (key $_.FullName) -ne $want)) { $bad++; "BADITEM=$($_.FullName)" } }
    "N=$n"; "BAD=$bad"; "SAME=$($want -eq $stg)"; "WANT=$want"`;
  const a = spawnSync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).stdout;
  ok(/BAD=0/.test(a), `installed files with other permissions:\n${a}`);
  ok(/SAME=False/.test(a), 'staging and server folder inherit the same permissions here, so the permission check is not meaningful');
  return `${s.reason}; ${(/N=(\d+)/.exec(a) || [])[0]} items checked, ACL = ${(/WANT=(.*)/.exec(a) || [])[1]?.trim()}`;
});

await expectNoChange('players connected -> refused, nothing touched', tgz(newEntries()), { result: 'refused-players', reason: /2 player/, clients: 2 });
await expectNoChange('health answer without clients count -> refused', tgz(newEntries()), { result: 'refused-health', reason: /no clients count/, noClients: true });

const bad = [
  ['path traversal (dist/../)', [...newEntries(), { name: 'dist/../evil.txt', data: 'x' }], /'\.' or '\.\.'/],
  ['path traversal through a pax path', [...newEntries(), { pax: { path: 'dist/../../evil.txt' }, name: 'dist/ok.txt', data: 'x' }], /'\.' or '\.\.'/],
  ['path traversal through a GNU long name', [...newEntries(), { gnuLong: `dist/${'a'.repeat(100)}/../../../evil.txt`, name: 'dist/short', data: 'x' }], /'\.' or '\.\.'/],
  ['absolute path', [...newEntries(), { name: '/evil.txt', data: 'x' }], /absolute path/],
  ['drive letter', [...newEntries(), { name: 'C:/evil.txt', data: 'x' }], /characters outside/],
  ['backslash path', [...newEntries(), { name: 'dist\\..\\..\\evil.txt', data: 'x' }], /characters outside/],
  ['alternate data stream name', [...newEntries(), { name: 'dist/index.html:evil', data: 'x' }], /characters outside/],
  ['Windows device name', [...newEntries(), { name: 'dist/assets/CON.js', data: 'x' }], /device name/],
  ['name ending in a dot', [...newEntries(), { name: 'dist/index.html.', data: 'x' }], /ends with '\.'/],
  ['name part longer than 100 characters', [...newEntries(), { pax: { path: `dist/${'x'.repeat(101)}` }, name: 'dist/x', data: 'x' }], /longer than 100/],
  ['extra top-level name (run.cmd)', [...newEntries(), { name: 'run.cmd', data: '@echo pwned' }], /outside dist/],
  ['extra top-level name (data/)', [...newEntries(), { name: 'data/p1.json', data: '{}' }], /outside dist/],
  ['missing dist-server/serve.mjs', newEntries({ 'dist-server/serve.mjs': null }), /serve\.mjs is missing/],
  ['missing dist/index.html', newEntries({ 'dist/index.html': null }), /index\.html is missing/],
  ['symlink entry', [...newEntries(), { name: 'dist/link', type: '2', linkname: 'C:/Windows' }], /symbolic link/],
  ['hard link entry', [...newEntries(), { name: 'dist/hl', type: '1', linkname: 'dist/index.html' }], /hard link/],
  ['same name twice (case-insensitive)', [...newEntries(), { name: 'dist/INDEX.html', data: 'dup' }], /appears twice/],
  ['a file used as a folder', [...newEntries(), { name: 'dist/index.html/x', data: 'x' }], /both a file and a folder/],
  ['corrupt header checksum', [...newEntries(), { name: 'dist/x.js', data: 'x', badChecksum: true }], /checksum/],
];
for (const [name, entries, reason] of bad) await expectNoChange(`bad archive: ${name} -> rejected, nothing touched`, tgz(entries), { result: 'rejected', reason });

const good = tgz(newEntries());
await expectNoChange('bad archive: zero bytes -> rejected', Buffer.alloc(0), { result: 'rejected', reason: /only 0 bytes/ });
await expectNoChange('bad archive: truncated (first half of a good one) -> rejected', good.subarray(0, Math.floor(good.length / 2)), { result: 'rejected', reason: /truncated|gzip/ });
await expectNoChange('bad archive: tar without end marker -> rejected', tgz(newEntries(), { end: false }), { result: 'rejected', reason: /end-of-archive|truncated/ });
await expectNoChange('bad archive: not gzip -> rejected', randomBytes(5000), { result: 'rejected', reason: /not a gzip/ });
await expectNoChange('bad archive: data after the end marker -> rejected', tgz(newEntries(), { trailer: Buffer.from('#!evil'.padEnd(512, 'x')) }), { result: 'rejected', reason: /after the end/ });
await expectNoChange('bad archive: oversized (limit lowered to 2000 bytes) -> rejected', good, { result: 'rejected', reason: /larger than 2000/, extra: ['-MaxArchiveBytes', '2000'] });
await expectNoChange('bad archive: expands too much (200 KB of zeros, limit 100 KB) -> rejected', tgz([...newEntries(), { name: 'dist/zeros.bin', data: Buffer.alloc(200000) }]), { result: 'rejected', reason: /expands to more/, extra: ['-MaxExpandedBytes', '100000'] });

await check('server unhealthy after the swap -> rolled back, server folder byte for byte as before', async (ok) => {
  const env = makeEnv('rollback');
  fs.writeFileSync(env.drop, tgz(newEntries({ 'dist-server/serve.mjs': '// BROKEN build\n' })));
  stub.serverRoot = env.server;
  const before = snapshot(env.server);
  const r = await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'rolled-back', `result ${s.result}: ${s.reason}\n${r.out}`);
  ok(r.code === 4, `exit code ${r.code}`);
  ok(sameSnapshot(before, snapshot(env.server)) === null, `server folder differs after rollback: ${sameSnapshot(before, snapshot(env.server))}`);
  ok(actions(env) === 'stop,start,stop,start', `actions ${actions(env)}`);
  ok(!fs.existsSync(path.join(env.deployRoot, 'staging', 'swap-journal.json')), 'journal left behind');
  ok(fs.readdirSync(path.join(env.deployRoot, 'staging')).filter((n) => n.startsWith('run-')).length === 0, 'run folder left in staging');
  return s.reason;
});

await check('server down before and after (nothing answers) -> swapped, not healthy, moved back, result failed, files as before', async (ok) => {
  const env = makeEnv('down');
  fs.writeFileSync(env.drop, good);
  stub.serverRoot = env.server;
  const before = snapshot(env.server);
  const r = await runAgent(env, [], DEAD);
  const s = readJson(env.status);
  ok(s.result === 'failed', `result ${s.result}: ${s.reason}\n${r.out}`);
  ok(/old build moved back/.test(s.reason), `reason ${s.reason}`);
  ok(sameSnapshot(before, snapshot(env.server)) === null, `server folder differs: ${sameSnapshot(before, snapshot(env.server))}`);
  return s.reason;
});

await check('a journal from an interrupted swap blocks the deploy, nothing touched', async (ok) => {
  const env = makeEnv('journal');
  fs.writeFileSync(env.drop, good);
  fs.writeFileSync(path.join(env.deployRoot, 'staging', 'swap-journal.json'), '{}');
  stub.serverRoot = env.server;
  const before = snapshot(env.server);
  await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'failed' && /interrupted/.test(s.reason), `result ${s.result}: ${s.reason}`);
  ok(sameSnapshot(before, snapshot(env.server)) === null, 'server folder changed');
  ok(actions(env) === '', 'task control used');
  return 'blocked as intended';
});

await check('two runs at once -> the second exits cleanly, the first deploys', async (ok) => {
  const env = makeEnv('concurrent');
  fs.writeFileSync(env.drop, good);
  stub.serverRoot = env.server; stub.delayMs = 4000;
  const first = runAgent(env);
  await sleep(2500);
  const t0 = Date.now();
  const second = await runAgent(env);
  const secondMs = Date.now() - t0;
  const r1 = await first;
  stub.delayMs = 0;
  const s = readJson(env.status);
  ok(second.code === 0, `second exit code ${second.code}`);
  ok(/another deploy is running/.test(second.out), `second run output: ${second.out}`);
  ok(s.result === 'deployed', `first run result ${s.result}: ${s.reason}\n${r1.out}`);
  ok(actions(env) === 'stop,start', `actions ${actions(env)}`);
  return `second run exited after ${(secondMs / 1000).toFixed(1)} s while the first was running`;
});

await check('incoming replaced by a junction to another folder -> rejected, the file there is NOT used or deleted', async (ok) => {
  const env = makeEnv('junction-incoming');
  const elsewhere = path.join(TMP, env.id, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.writeFileSync(path.join(elsewhere, 'boltyard-build.tgz'), good);
  fs.rmdirSync(env.incoming);
  const mk = spawnSync('cmd', ['/c', 'mklink', '/J', env.incoming, elsewhere], { encoding: 'utf8' });
  ok(mk.status === 0, `mklink failed: ${mk.stdout}${mk.stderr}`);
  stub.serverRoot = env.server;
  const before = snapshot(env.server);
  await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'rejected' && /real path/.test(s.reason), `result ${s.result}: ${s.reason}`);
  ok(fs.existsSync(path.join(elsewhere, 'boltyard-build.tgz')), 'the file behind the junction was deleted');
  ok(sameSnapshot(before, snapshot(env.server)) === null, 'server folder changed');
  spawnSync('cmd', ['/c', 'rmdir', env.incoming]);
  return s.reason;
});

await check('the drop is a hard link to another file -> rejected, both names kept', async (ok) => {
  const env = makeEnv('hardlink-drop');
  const other = path.join(TMP, env.id, 'other.tgz');
  fs.writeFileSync(other, good);
  const mk = spawnSync('cmd', ['/c', 'mklink', '/H', env.drop, other], { encoding: 'utf8' });
  ok(mk.status === 0, `mklink /H failed: ${mk.stdout}${mk.stderr}`);
  stub.serverRoot = env.server;
  await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'rejected' && /hard link/.test(s.reason), `result ${s.result}: ${s.reason}`);
  ok(fs.existsSync(other) && fs.existsSync(env.drop), 'a name was deleted');
  return s.reason;
});

await check('the drop name is a junction (folder) -> rejected, left in place', async (ok) => {
  const env = makeEnv('junction-drop');
  const dir = path.join(TMP, env.id, 'somedir');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'keep.txt'), 'keep');
  const mk = spawnSync('cmd', ['/c', 'mklink', '/J', env.drop, dir], { encoding: 'utf8' });
  ok(mk.status === 0, `mklink failed: ${mk.stdout}${mk.stderr}`);
  stub.serverRoot = env.server;
  await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'rejected', `result ${s.result}: ${s.reason}`);
  ok(fs.existsSync(path.join(dir, 'keep.txt')), 'folder behind the junction was emptied');
  spawnSync('cmd', ['/c', 'rmdir', env.drop]);
  return s.reason;
});

await check('logs are pruned to the last N (-KeepLogs 3 after 5 runs)', async (ok) => {
  const env = makeEnv('logs');
  stub.serverRoot = env.server;
  for (let i = 0; i < 5; i++) await runAgent(env, ['-KeepLogs', '3']);
  const n = fs.readdirSync(path.join(env.deployRoot, 'log')).filter((f) => /^deploy-.*\.log$/.test(f)).length;
  ok(n === 3, `${n} logs kept`);
  return `${n} logs kept`;
});

await check('a real Windows tar.exe archive (pack() of deploy-windows.mjs, ustar, long path) deploys', async (ok) => {
  const env = makeEnv('real-tar');
  const checkout = path.join(TMP, env.id, 'checkout');
  writeTree(checkout, NEW);
  pack(checkout, env.drop);
  stub.serverRoot = env.server;
  const r = await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'deployed', `result ${s.result}: ${s.reason}\n${r.out}`);
  ok(read(path.join(env.server, 'dist', 'models', LONG_DIR, LONG_FILE)) === NEW[`dist/models/${LONG_DIR}/${LONG_FILE}`], 'long-path file missing or different');
  return s.reason;
});

const gnuTar = ['C:\\Program Files\\Git\\usr\\bin\\tar.exe'].find((p) => fs.existsSync(p));
await check('a GNU tar archive (Git for Windows tar, gnu format, long names) deploys', async (ok) => {
  if (!gnuTar) return 'SKIPPED: GNU tar not found';
  const env = makeEnv('gnu-tar');
  const checkout = path.join(TMP, env.id, 'checkout');
  writeTree(checkout, NEW);
  const t = spawnSync(gnuTar, ['--format=gnu', '-czf', 'out.tgz', 'dist', 'dist-server'], { cwd: checkout, encoding: 'utf8' });
  ok(t.status === 0, `gnu tar failed: ${t.stderr}`);
  fs.copyFileSync(path.join(checkout, 'out.tgz'), env.drop);
  stub.serverRoot = env.server;
  const r = await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'deployed', `result ${s.result}: ${s.reason}\n${r.out}`);
  return s.reason;
});

await check('a pax archive (bsdtar --format pax, long names in pax headers) deploys', async (ok) => {
  const env = makeEnv('pax-tar');
  const checkout = path.join(TMP, env.id, 'checkout');
  const long = `dist/models/${'p'.repeat(90)}/${'q'.repeat(90)}.glb`; // 197 chars, parts <= 100
  writeTree(checkout, { ...NEW, [long]: 'pax long\n' });
  const t = spawnSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['--format', 'pax', '-czf', env.drop, 'dist', 'dist-server'], { cwd: checkout, encoding: 'utf8' });
  ok(t.status === 0, `tar failed: ${t.stderr}`);
  const raw = zlib.gunzipSync(fs.readFileSync(env.drop));
  let paxHeaders = 0;
  for (let off = 0; off + 512 <= raw.length; off += 512) if (raw[off + 156] === 0x78 /* x */ && raw.toString('latin1', off + 257, off + 262) === 'ustar') paxHeaders++;
  ok(paxHeaders > 0, 'the archive has no pax headers, so this case tests nothing new');
  stub.serverRoot = env.server;
  const r = await runAgent(env);
  const s = readJson(env.status);
  ok(s.result === 'deployed', `result ${s.result}: ${s.reason}\n${r.out}`);
  ok(read(path.join(env.server, ...long.split('/'))) === 'pax long\n', 'pax long-name file missing');
  return `${paxHeaders} pax headers; ${s.reason}`;
});

// ================================================================== setup-agent-deploy.ps1 (unelevated)
await check('setup-agent-deploy.ps1 refuses to run unelevated; -WhatIf prints the plan and changes nothing', async (ok) => {
  const isAdmin = spawnSync('powershell', ['-NoProfile', '-Command', '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'], { encoding: 'utf8' }).stdout.trim();
  if (isAdmin === 'True') return 'SKIPPED: this shell is elevated; the refusal cannot be tested here and the real setup is not run by tests';
  const existed = fs.existsSync('C:\\boltyard-deploy');
  const real = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SETUP], { encoding: 'utf8' });
  ok(real.status === 1 && /REFUSED/.test(real.stdout), `unelevated run did not refuse: ${real.status} ${real.stdout}`);
  const dry = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SETUP, '-WhatIf'], { encoding: 'utf8' });
  ok(dry.status === 0 && /Dry run: nothing changed/.test(dry.stdout), `dry run failed: ${dry.stdout}${dry.stderr}`);
  ok((dry.stdout.match(/^WOULD:/gm) || []).length >= 7, 'dry run printed too few steps');
  ok(/GRGX;;;S-1-5-21-/.test(dry.stdout), 'dry run does not show the task permission entry');
  ok(fs.existsSync('C:\\boltyard-deploy') === existed, 'C:\\boltyard-deploy appeared or vanished');
  return `${(dry.stdout.match(/^WOULD:/gm) || []).length} planned changes printed`;
});

// ================================================================== scripts/deploy-windows.mjs
await check('deploy-windows: health gate rules', async (ok) => {
  ok(healthGate({ kind: 'refused' }).ok === true, 'refused should pass');
  ok(healthGate({ kind: 'error', error: 'timeout' }).ok === false, 'timeout should stop');
  const p = healthGate({ kind: 'http', status: 200, json: { clients: 1 }, text: '{"clients":1}' });
  ok(p.ok === false && p.players === true, 'players should stop');
  ok(healthGate({ kind: 'http', status: 200, json: { ok: true }, text: '{"ok":true}' }).ok === false, 'no clients count should stop');
  ok(healthGate({ kind: 'http', status: 200, json: { clients: 0 }, text: '{"clients":0}' }).ok === true, '0 clients should pass');
  stub.clients = 1;
  const live = healthGate(await getHealth(BASE));
  stub.clients = 0;
  ok(live.players === true, `stub with 1 client: ${live.message}`);
  ok(healthGate(await getHealth(DEAD)).ok === true, 'dead port should count as server down');
});

await check('deploy-windows: players connected -> exit 3, nothing dropped', async (ok) => {
  const env = makeEnv('mjs-players');
  stub.serverRoot = env.server; stub.clients = 1;
  const code = await deploy({ cwd: REPO, health: BASE, deployRoot: env.deployRoot, serverRoot: env.server, trigger: () => { throw new Error('must not trigger'); }, log: () => {} });
  stub.clients = 0;
  ok(code === 3, `exit ${code}`);
  ok(fs.readdirSync(env.incoming).length === 0, 'something was dropped');
});

await check('deploy-windows: clean-tree check (tracked change refused, untracked ignored); --build refused before building', async (ok) => {
  const repo = path.join(TMP, 'git-repo');
  fs.mkdirSync(repo, { recursive: true });
  const git = (...a) => spawnSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', '-c', 'core.autocrlf=false', ...a], { cwd: repo, encoding: 'utf8' });
  git('init', '-q');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a');
  git('add', 'a.txt');
  git('commit', '-q', '-m', 'a');
  ok(trackedChanges(repo) === '', 'fresh repo not clean');
  fs.writeFileSync(path.join(repo, 'untracked.txt'), 'u');
  ok(trackedChanges(repo) === '', 'untracked file counted');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'changed');
  ok(trackedChanges(repo) !== '', 'tracked change not seen');
  const env = makeEnv('mjs-dirty');
  stub.serverRoot = env.server;
  const lines = [];
  const code = await deploy({ cwd: repo, build: true, health: BASE, deployRoot: env.deployRoot, serverRoot: env.server, trigger: () => { throw new Error('must not trigger'); }, log: (l) => lines.push(l) });
  ok(code === 2 && lines.some((l) => /REFUSED: tracked files/.test(l)), `exit ${code}: ${lines.join(' | ')}`);
});

await check('deploy-windows: status waiting ignores stale and foreign status files, times out, picks up a new one', async (ok) => {
  const dir = path.join(TMP, 'status-wait');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'status.json');
  const since = Date.now();
  fs.writeFileSync(file, JSON.stringify({ startedAt: new Date(since - 60000).toISOString(), result: 'deployed', archiveSha256: 'aa' }));
  ok((await waitForStatus(file, { since, sha: 'aa', timeoutMs: 1200, pollMs: 200 })) === null, 'stale status accepted');
  fs.writeFileSync(file, JSON.stringify({ startedAt: new Date(since + 10).toISOString(), result: 'deployed', archiveSha256: 'bb' }));
  ok((await waitForStatus(file, { since, sha: 'aa', timeoutMs: 1200, pollMs: 200 })) === null, 'status of another archive accepted');
  setTimeout(() => fs.writeFileSync(file, JSON.stringify({ startedAt: new Date().toISOString(), result: 'rejected', archiveSha256: 'aa' })), 800);
  const s = await waitForStatus(file, { since, sha: 'aa', timeoutMs: 5000, pollMs: 200 });
  ok(s && s.result === 'rejected', `new status not picked up: ${JSON.stringify(s)}`);
});

await check('deploy-windows end to end (pack -> drop -> agent in test mode -> status -> verify installed build id)', async (ok) => {
  const env = makeEnv('mjs-e2e');
  const checkout = path.join(TMP, env.id, 'checkout');
  writeTree(checkout, NEW);
  stub.serverRoot = env.server;
  const lines = [];
  let agentOut = '';
  const code = await deploy({ cwd: checkout, health: BASE, deployRoot: env.deployRoot, serverRoot: env.server, timeoutS: 120, log: (l) => lines.push(l),
    trigger: () => { runAgent(env).then((r) => { agentOut = r.out; }); } });
  ok(code === 0, `exit ${code}: ${lines.join(' | ')}\n${agentOut}`);
  ok(lines.some((l) => /DEPLOYED and verified/.test(l)), 'no verified line');
  ok(findBuildId(path.join(env.server, 'dist')) === 'bbbbbbb 2026-11-12', 'installed build id');
  return lines.find((l) => /installed build id/.test(l));
});

await check('deploy-windows: a drop left by a failed trigger is removed; sha of what is dropped = sha of the archive', async (ok) => {
  const env = makeEnv('mjs-drop');
  const f = path.join(TMP, env.id, 'x.tgz');
  fs.writeFileSync(f, good);
  fs.writeFileSync(env.drop, 'stale');
  const d = dropArchive(f, env.deployRoot);
  ok(sha256File(d) === sha256File(f), 'dropped file differs');
  ok(!fs.existsSync(`${env.drop}.part`), '.part left behind');
  const code = await deploy({ cwd: (() => { const c = path.join(TMP, env.id, 'co'); writeTree(c, NEW); return c; })(), health: BASE, deployRoot: env.deployRoot, serverRoot: env.server, log: () => {}, trigger: () => { throw new Error('no task'); } });
  ok(code === 1 && !fs.existsSync(env.drop), `exit ${code}; drop left: ${fs.existsSync(env.drop)}`);
});

// ------------------------------------------------------------------ summary
server.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `; FAILED: ${failed.map((r) => r.name).join(' | ')}` : ''}`);
if (!args.includes('--keep')) {
  fs.rmSync(TMP, { recursive: true, force: true });
  fs.rmSync(SERVER_PARENT, { recursive: true, force: true });
  try { fs.rmdirSync(SERVER_PARENT_BASE); } catch { /* not empty or not ours */ }
}
process.exit(failed.length ? 1 : 0);
