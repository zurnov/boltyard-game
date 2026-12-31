// Deploy the current checkout's build to the Windows game server on THIS machine, without
// elevation, through the unattended deploy path (deploy/windows/README.md, "Unattended deploys"):
// drop the archive into C:\boltyard-deploy\incoming, start the scheduled task BoltyardDeploy
// (it runs C:\boltyard-deploy\agent-deploy.ps1 as SYSTEM), wait for its status.json.
//
//   npm run deploy:windows             pack the existing dist + dist-server and deploy them
//   npm run deploy:windows -- --build  first `npm run build:deploy` (refused if tracked files changed)
//
// Exit 0 only when the server reports "deployed" AND C:\boltyard\dist now holds the same
// index.html and build id as the local dist. Players connected = exit 3, nothing sent.
// Other options (mostly for tests): --health <url> --deploy-root <dir> --server-root <dir>
// --task <name> --timeout <seconds>.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const DEFAULTS = {
  health: 'http://127.0.0.1:8080',
  deployRoot: 'C:\\boltyard-deploy',
  serverRoot: 'C:\\boltyard',
  task: 'BoltyardDeploy',
  timeoutS: 900,
};
export const DROP_NAME = 'boltyard-build.tgz';
const BUILD_ID_RE = /[`'"]((?:[0-9a-f]{7,40}\+?|nogit) \d{4}-\d{2}-\d{2})[`'"]/;

/** GET base + /healthz -> { kind: 'http' | 'refused' | 'error', status?, json?, text?, error? } */
export function getHealth(base, timeoutMs = 5000) {
  return new Promise((resolve) => {
    const req = http.get(new URL('/healthz', base), { timeout: timeoutMs, agent: false }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { if (text.length < 65536) text += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ kind: 'http', status: res.statusCode, json, text });
      });
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => resolve(e.code === 'ECONNREFUSED' ? { kind: 'refused', error: e.message } : { kind: 'error', error: e.message }));
  });
}

/** Players gate, same rule as agent-deploy.ps1: go only if nobody is connected or the server is down. */
export function healthGate(h) {
  if (h.kind === 'refused') return { ok: true, players: false, message: 'server not answering (connection refused); the deploy will start it' };
  if (h.kind !== 'http') return { ok: false, players: false, message: `health check failed: ${h.error}` };
  const clients = h.json && typeof h.json.clients === 'number' ? h.json.clients : null;
  if (clients === null) return { ok: false, players: false, message: `health answer has no clients count: ${h.status} ${String(h.text).slice(0, 200)}` };
  if (clients > 0) return { ok: false, players: true, message: `${clients} player(s) connected (${h.text.trim()}); not deploying` };
  return { ok: true, players: false, message: `nobody connected (${h.text.trim()})` };
}

/** Tracked files changed in cwd ('' = clean). Untracked files do not count (as in vite.config.ts buildId). */
export function trackedChanges(cwd) {
  const r = spawnSync('git', ['status', '--porcelain', '--untracked-files=no'], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git status failed in ${cwd}: ${r.stderr || r.error}`);
  return r.stdout.trim();
}

/** The build id the client bundle carries ("ab12cd3 2026-11-12"), from <dist>/assets/*.js. */
export function findBuildId(distDir) {
  const assets = path.join(distDir, 'assets');
  if (!fs.existsSync(assets)) return null;
  for (const f of fs.readdirSync(assets).filter((n) => n.endsWith('.js')).sort()) {
    const m = BUILD_ID_RE.exec(fs.readFileSync(path.join(assets, f), 'latin1'));
    if (m) return m[1];
  }
  return null;
}

export function sha256File(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Pack cwd/dist + cwd/dist-server into outFile (.tgz, ustar) with Windows' own tar. */
export function pack(cwd, outFile) {
  for (const p of ['dist/index.html', 'dist-server/serve.mjs']) {
    if (!fs.existsSync(path.join(cwd, p))) throw new Error(`${p} missing in ${cwd} (run with --build, or npm run build:deploy)`);
  }
  const tar = process.platform === 'win32' ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  const r = spawnSync(tar, ['--format', 'ustar', '-czf', outFile, 'dist', 'dist-server'], { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`tar failed: ${r.stderr || r.error}`);
  return outFile;
}

/** Copy the archive into incoming under a temporary name, then rename it, so the deploy never sees half a file. */
export function dropArchive(archive, deployRoot) {
  const incoming = path.join(deployRoot, 'incoming');
  const dest = path.join(incoming, DROP_NAME);
  const part = `${dest}.part`;
  if (fs.existsSync(dest)) {
    console.log(`removing a stale ${dest}`);
    fs.rmSync(dest);
  }
  fs.copyFileSync(archive, part);
  fs.renameSync(part, dest);
  return dest;
}

export function readStatus(statusFile) {
  try {
    return JSON.parse(fs.readFileSync(statusFile, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Wait for a status.json written by a run that started after `since` (ms) and handled the
 * archive with `sha` (a run that found nothing or failed early has no sha; it counts too).
 */
export async function waitForStatus(statusFile, { since, sha, timeoutMs, pollMs = 1000 }) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    // status.json first; then status.json.tmp: the agent-deploy.ps1 installed on 2026-11-12 (before
    // the [NullString] fix) writes the result there and then fails to rename it over an existing
    // status.json. Only SYSTEM / Administrators can write either file.
    for (const f of [statusFile, `${statusFile}.tmp`]) {
      const s = readStatus(f);
      if (s && Date.parse(s.startedAt) >= since - 2000 && (s.archiveSha256 === sha || !s.archiveSha256)) return s;
    }
    if (Date.now() >= end) return null;
    await new Promise((r) => setTimeout(r, pollMs));
  }
}

function taskState(task) {
  const r = spawnSync('schtasks', ['/query', '/tn', task, '/fo', 'csv', '/nh'], { encoding: 'utf8' });
  if (r.status !== 0) return { ok: false, text: (r.stderr || r.stdout || '').trim() };
  const cols = r.stdout.trim().split('","');
  return { ok: true, running: /running/i.test(cols[cols.length - 1] || ''), text: r.stdout.trim() };
}

function triggerTask(task) {
  const st = taskState(task);
  if (!st.ok) throw new Error(`cannot read task ${task}: ${st.text} (has setup-agent-deploy.ps1 been run?)`);
  if (st.running) throw new Error(`task ${task} is already running; try again in a minute`);
  const r = spawnSync('schtasks', ['/run', '/tn', task], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`schtasks /run failed: ${(r.stderr || r.stdout).trim()}`);
}

/** Returns the process exit code. `trigger` replaces `schtasks /run` (tests). */
export async function deploy(opts) {
  const o = { ...DEFAULTS, cwd: process.cwd(), build: false, log: console.log, ...opts };
  const log = o.log;

  const gate = healthGate(await getHealth(o.health));
  log(`health: ${gate.message}`);
  if (!gate.ok) return gate.players ? 3 : 2;

  if (o.build) {
    const changed = trackedChanges(o.cwd);
    if (changed) {
      log(`REFUSED: tracked files have changed in ${o.cwd}; commit or stash them first:\n${changed}`);
      return 2;
    }
    log('building: npm run build:deploy');
    const npm = spawnSync('npm', ['run', 'build:deploy'], { cwd: o.cwd, stdio: 'inherit', shell: true });
    if (npm.status !== 0) { log('build failed'); return 1; }
  }

  const localDist = path.join(o.cwd, 'dist');
  const buildId = findBuildId(localDist);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'boltyard-deploy-'));
  try {
    const archive = pack(o.cwd, path.join(tmp, DROP_NAME));
    const sha = sha256File(archive);
    log(`packed ${archive}: ${fs.statSync(archive).size} bytes, sha256 ${sha}, build ${buildId}`);

    // Check once more right before sending (a friend may have joined during the build).
    const gate2 = healthGate(await getHealth(o.health));
    if (!gate2.ok) { log(`health: ${gate2.message}`); return gate2.players ? 3 : 2; }

    const since = Date.now();
    dropArchive(archive, o.deployRoot);
    log(`dropped into ${path.join(o.deployRoot, 'incoming')}; starting ${o.task}`);
    try {
      await (o.trigger ? o.trigger() : triggerTask(o.task));
    } catch (e) {
      log(`could not start the deploy: ${e.message}`);
      try { fs.rmSync(path.join(o.deployRoot, 'incoming', DROP_NAME), { force: true }); } catch { /* left for the next run */ }
      return 1;
    }

    const status = await waitForStatus(path.join(o.deployRoot, 'log', 'status.json'), { since, sha, timeoutMs: o.timeoutS * 1000 });
    if (!status) { log(`no new status.json within ${o.timeoutS} s; see ${path.join(o.deployRoot, 'log')}`); return 1; }
    log(`result: ${status.result} - ${status.reason}`);
    if (status.health) log(`health: ${status.health}`);
    log(`log: ${status.log}`);
    if (status.result !== 'deployed') return status.result.startsWith('refused') ? (status.result === 'refused-players' ? 3 : 2) : 1;

    // Verify what is installed is what we sent.
    const installedIndex = path.join(o.serverRoot, 'dist', 'index.html');
    const sameIndex = fs.existsSync(installedIndex) && fs.readFileSync(installedIndex).equals(fs.readFileSync(path.join(localDist, 'index.html')));
    const installedId = findBuildId(path.join(o.serverRoot, 'dist'));
    log(`installed build id: ${installedId} (sent ${buildId}, server reports ${status.buildId}); index.html ${sameIndex ? 'identical' : 'DIFFERENT'}`);
    if (!sameIndex || installedId !== buildId || status.buildId !== buildId) { log('VERIFY FAILED: the installed build is not the one sent'); return 1; }
    log('DEPLOYED and verified.');
    return 0;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const val = () => { if (i + 1 >= argv.length) throw new Error(`${a} needs a value`); return argv[++i]; };
    if (a === '--build') o.build = true;
    else if (a === '--health') o.health = val();
    else if (a === '--deploy-root') o.deployRoot = val();
    else if (a === '--server-root') o.serverRoot = val();
    else if (a === '--task') o.task = val();
    else if (a === '--timeout') o.timeoutS = Number(val());
    else throw new Error(`unknown option ${a}`);
  }
  return o;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  if (process.platform !== 'win32') {
    console.error('deploy:windows runs on the Windows game server machine itself.');
    process.exit(2);
  }
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  deploy({ cwd: repo, ...parseArgs(process.argv.slice(2)) }).then(
    (code) => { process.exitCode = code; },
    (e) => { console.error(e.stack || String(e)); process.exitCode = 1; },
  );
}
