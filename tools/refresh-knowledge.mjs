// Nightly on the Mac (launchd, com.stanley.jump-knowledge): rebuilds the chat's notes from the vault
// (tools/build-knowledge.mjs) and, when they changed, puts them on the server's Modal volume
// "jump-knowledge", which the chat reads on every question. No redeploy, so nothing else on the server
// changes (Stanley, 2026-11-29: "tak to nastav", after the notes were a copy from one day).
// Run by hand: node tools/refresh-knowledge.mjs [--force]
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync, existsSync, copyFileSync, appendFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const state = join(homedir(), 'Library', 'Application Support', 'jump-knowledge');
const log = join(homedir(), 'Library', 'Logs', 'jump-knowledge.log');
const MODAL = join(homedir(), '.local', 'bin', 'modal');
const FILES = ['knowledge.md', 'knowledge-session.md'];
const say = m => { const line = `${new Date().toISOString()} ${m}\n`; process.stdout.write(line); try { appendFileSync(log, line); } catch { /* the log is a convenience */ } };

mkdirSync(state, { recursive: true });
try {
  execFileSync(process.execPath, [join(root, 'tools', 'build-knowledge.mjs')], { cwd: root, stdio: 'pipe' });
} catch (e) { say(`build failed: ${String(e.stderr || e.message).slice(0, 300)}`); process.exit(1); }

// only what changed since the last upload (the "built <date>" line alone is not a change)
const hashOf = f => createHash('sha256').update(readFileSync(join(root, 'server', f), 'utf8').replace(/\(built \d{4}-\d{2}-\d{2}\)/, '')).digest('hex');
const lastFile = join(state, 'last.json');
const last = existsSync(lastFile) ? JSON.parse(readFileSync(lastFile, 'utf8')) : {};
const force = process.argv.includes('--force');
const changed = FILES.filter(f => existsSync(join(root, 'server', f)) && (force || hashOf(f) !== last[f]));
if (!changed.length) { say('no change'); process.exit(0); }

// the upload reads a copy outside Documents: the modal tool has no Documents permission under launchd
const tmp = join(tmpdir(), 'jump-knowledge');
mkdirSync(tmp, { recursive: true });
for (const f of changed) {
  copyFileSync(join(root, 'server', f), join(tmp, f));
  try {
    execFileSync(MODAL, ['volume', 'put', 'jump-knowledge', join(tmp, f), `/${f}`, '--force'], { stdio: 'pipe', timeout: 120000 });
    last[f] = hashOf(f);
    say(`uploaded ${f} (${readFileSync(join(tmp, f)).length} bytes)`);
  } catch (e) { say(`upload of ${f} failed: ${String(e.stderr || e.message).replace(/ak-[\w-]+|as-[\w-]+/g, '[key]').slice(0, 300)}`); }
}
writeFileSync(lastFile, JSON.stringify(last));
