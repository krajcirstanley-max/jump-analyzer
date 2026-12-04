// Exact contact edges from the pixels (footedge.py, 2026-12-04): the third-last touchdown, the
// penultimate and the board contact, and the landing, each read from the shoe against the ground.
// The phone takes them over its own edges (jump.js analyzeJump, under any set by hand).
// -> { td3, penTD, penTO, TD, TO, land } (only the edges that came out), or null.
const KP = { lheel: 15, rheel: 16, lbigtoe: 17, rbigtoe: 18 };

function lowerFoot(clean, a, b) {
  const y = s => {
    const v = [];
    for (let f = a; f <= b; f++) {
      const k = clean[f];
      if (!k) continue;
      for (const n of [`${s}heel`, `${s}bigtoe`]) if (k[KP[n] * 3 + 2] >= 0.3) v.push(k[KP[n] * 3 + 1]);
    }
    return v.length ? v.reduce((t, x) => t + x, 0) / v.length : null;
  };
  const l = y('l'), r = y('r');
  return l == null || r == null ? null : l > r ? 'l' : 'r';
}

export async function pixelEdges({ fd, W, H, fps, clean, events }) {
  if (process.platform !== 'linux' || fd == null) return null;
  const { td3, penTD, penTO, TD, TO, landing } = events ?? {};
  if (!Number.isInteger(TD) || !Number.isInteger(TO)) return null;
  const foot = lowerFoot(clean, TD, TO);
  if (!foot) return null;
  const other = foot === 'l' ? 'r' : 'l';
  const contacts = [{ id: 'take', foot, td: TD, to: TO }];
  if (Number.isInteger(penTD) && Number.isInteger(penTO)) contacts.push({ id: 'pen', foot: other, td: penTD, to: penTO });
  if (Number.isInteger(td3)) contacts.push({ id: 'td3', foot, td: td3, to: Math.min(td3 + Math.round(0.16 * fps), (penTD ?? TD) - 3) });
  if (Number.isInteger(landing)) contacts.push({ id: 'land', foot: 'both', td: landing, to: landing + 5 });
  const { spawn } = await import('node:child_process');
  // one process per contact, side by side: each reads only its own 40-odd frames
  const one = ct => new Promise((res, rej) => {
    const a = Math.max(0, ct.td - 16), b = Math.min(clean.length - 1, ct.to + 20);
    const kp = {};
    for (let f = a; f <= b; f++) if (clean[f]) kp[f] = clean[f];
    const p = spawn(process.env.JUMP_PYTHON || 'python3', [new URL('./footedge.py', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'pipe'] });
    let o = '', e = '';
    p.stdout.on('data', d => { o += d; });
    p.stderr.on('data', d => { e = (e + d).slice(-600); });
    p.on('error', rej);
    p.on('close', code => (code ? rej(new Error(`footedge exited ${code}: ${e.trim()}`)) : res(JSON.parse(o)[ct.id] ?? {})));
    p.stdin.end(JSON.stringify({ path: `/proc/${process.pid}/fd/${fd}`, W, H, fps, kp, contacts: [ct] }));
  });
  const got = await Promise.all(contacts.map(ct => one(ct).catch(err => ({ error: String(err?.message || err).slice(0, 200) }))));
  const by = Object.fromEntries(contacts.map((ct, i) => [ct.id, got[i]]));
  const out = {};
  if (Number.isInteger(by.td3?.td)) out.td3 = by.td3.td;
  if (Number.isInteger(by.pen?.td)) out.penTD = by.pen.td;
  if (Number.isInteger(by.pen?.to)) out.penTO = by.pen.to;
  if (Number.isInteger(by.take?.td)) out.TD = by.take.td;
  if (Number.isInteger(by.take?.to)) out.TO = by.take.to;
  if (Number.isInteger(by.land?.td)) out.land = by.land.td;
  return { edges: Object.keys(out).length ? out : null, raw: by, foot };
}
