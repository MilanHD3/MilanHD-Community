const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const ADMIN_PW = process.env.ADMIN_PASSWORD, HOOK = process.env.WEBHOOK_URL;
if (!ADMIN_PW || ADMIN_PW.length < 6) { console.error('Setze ADMIN_PASSWORD (mind. 6 Zeichen).'); process.exit(1); }
const PERMS = ['tickets_view', 'tickets_reply', 'tickets_close', 'tickets_delete', 'team_view'];
const DEF = ['tickets_view', 'tickets_reply', 'team_view'];
const cleanPerms = a => Array.isArray(a) ? PERMS.filter(p => a.includes(p)) : DEF.slice();
const SECRET = process.env.SECRET || crypto.createHash('sha256').update('s::' + ADMIN_PW).digest('hex');

// ---------- Speicher: Postgres (DATABASE_URL) oder Datei data.json ----------
let pool = null, S = { members: [], tickets: [] };
const FILE = path.join(__dirname, 'data.json');
async function init() {
  if (process.env.DATABASE_URL) {
    const { Pool } = require('pg');
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
    await pool.query('create table if not exists kv(k text primary key, v jsonb not null)');
    const r = await pool.query("select v from kv where k='state'");
    if (r.rows[0]) S = r.rows[0].v;
  } else if (fs.existsSync(FILE)) S = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  S.adminName = S.adminName || 'Admin';
  S.members.forEach(m => { if (!m.id) m.id = crypto.randomBytes(6).toString('hex'); if (!m.perms) m.perms = DEF.slice(); });
}
let chain = Promise.resolve();
function persist() {
  chain = chain.then(() => pool
    ? pool.query("insert into kv values('state',$1) on conflict(k) do update set v=$1", [JSON.stringify(S)])
    : fs.promises.writeFile(FILE, JSON.stringify(S))).catch(e => console.error('Speichern fehlgeschlagen', e.message));
  return chain;
}

// ---------- Hilfen ----------
const sign = d => crypto.createHmac('sha256', SECRET).update(d).digest('base64url');
const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const mk = u => { const b = Buffer.from(JSON.stringify({ ...u, exp: Date.now() + 7 * 864e5 })).toString('base64url'); return b + '.' + sign(b); };
function auth(req) {
  const [b, s] = (req.headers.authorization || '').slice(7).split('.');
  if (!b || !s || !same(sign(b), s)) return null;
  try {
    const u = JSON.parse(Buffer.from(b, 'base64url'));
    if (u.exp <= Date.now()) return null;
    if (u.role === 'admin') return { name: S.adminName, role: 'admin', perms: PERMS };
    const m = S.members.find(x => x.id === u.id);
    return m ? { id: m.id, name: m.name, role: 'team', perms: m.perms } : null;
  } catch { return null; }
}
const hp = (p, s = crypto.randomBytes(16).toString('hex')) => s + ':' + crypto.scryptSync(p, s, 32).toString('hex');
const vp = (p, h) => same(hp(p, h.split(':')[0]), h);
const hits = new Map();
function limited(ip, key, max, ms) {
  const k = key + ip, now = Date.now(), a = (hits.get(k) || []).filter(t => now - t < ms);
  a.push(now); hits.set(k, a); return a.length > max;
}
function hook(c) {
  if (!HOOK) return;
  fetch(HOOK, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'Crew-Zentrale', content: c.slice(0, 1900), allowed_mentions: { parse: [] } }) }).catch(() => {});
}
const cut = (s, n) => String(s || '').trim().slice(0, n);
const summary = t => ({ id: t.id, subject: t.subject, author: t.author, status: t.status, created: t.created, count: t.msgs.length, last: t.msgs[t.msgs.length - 1].at });
const isAdminName = n => n.toLowerCase() === 'admin' || n.toLowerCase() === S.adminName.toLowerCase();
const can = (u, p) => !!u && u.perms.includes(p);
function mine(req, t) {
  return (req.headers['x-keys'] || '').split(',').some(p => p === t.id + ':' + t.key);
}

// ---------- API ----------
async function api(req, res, url, body) {
  const ip = req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress, u = auth(req), m = req.method;
  const out = (c, d) => { res.writeHead(c, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(d)); };
  const err = (c, e) => out(c, { error: e });
  let r;
  if (m === 'POST' && url === '/login') {
    if (limited(ip, 'login', 8, 60000)) return err(429, 'Zu viele Versuche. Warte kurz.');
    const n = cut(body.name, 40), p = String(body.password || '');
    if (n.toLowerCase() === 'admin' || n.toLowerCase() === S.adminName.toLowerCase()) {
      if (!same(crypto.createHash('sha256').update(p).digest('hex'), crypto.createHash('sha256').update(ADMIN_PW).digest('hex'))) return err(401, 'Falsches Passwort');
      return out(200, { name: S.adminName, role: 'admin', perms: PERMS, token: mk({ name: 'Admin', role: 'admin' }) });
    }
    const x = S.members.find(a => a.name.toLowerCase() === n.toLowerCase());
    if (!x || !vp(p, x.hash)) return err(401, 'Name oder Passwort stimmt nicht');
    return out(200, { id: x.id, name: x.name, role: 'team', perms: x.perms, token: mk({ id: x.id, role: 'team' }) });
  }
  if (m === 'GET' && url === '/tickets')
    return out(200, S.tickets.filter(t => can(u, 'tickets_view') || mine(req, t)).map(summary));
  if (m === 'POST' && url === '/tickets') {
    if (limited(ip, 'tk', 6, 600000)) return err(429, 'Zu viele Tickets. Bitte warte ein paar Minuten.');
    const author = u ? u.name : cut(body.author, 40), subject = cut(body.subject, 100), text = cut(body.text, 2000);
    if (!author || !subject || !text) return err(400, 'Bitte alle Felder ausfüllen');
    const t = { id: S.tickets.reduce((a, x) => Math.max(a, x.id), 0) + 1, key: crypto.randomBytes(12).toString('hex'), subject, author,
      status: 'open', created: Date.now(), msgs: [{ by: author, role: u ? u.role : 'user', text, at: Date.now() }] };
    S.tickets.push(t); await persist();
    hook(`🎫 **Neues Ticket #${t.id}**: ${subject}\n👤 ${author}\n> ${text}`);
    return out(200, { id: t.id, key: t.key });
  }
  if ((r = url.match(/^\/tickets\/(\d+)(\/messages|\/status)?$/))) {
    const t = S.tickets.find(x => x.id === +r[1]);
    if (!t || !(can(u, 'tickets_view') || mine(req, t))) return err(404, 'Ticket nicht gefunden');
    if (m === 'GET' && !r[2]) { const { key, ...pub } = t; return out(200, pub); }
    if (m === 'POST' && r[2] === '/messages') {
      if (limited(ip, 'msg', 30, 60000)) return err(429, 'Zu viele Nachrichten.');
      const text = cut(body.text, 2000);
      if (!text) return err(400, 'Nachricht ist leer');
      if (t.status !== 'open') return err(400, 'Ticket ist geschlossen');
      const staff = can(u, 'tickets_reply');
      if (!staff && !mine(req, t)) return err(403, 'Dir fehlt die Berechtigung zum Antworten');
      const by = staff ? u.name : t.author, role = staff ? u.role : 'user';
      t.msgs.push({ by, role, text, at: Date.now() }); await persist();
      hook(`💬 **Ticket #${t.id}** – ${by} (${role === 'user' ? 'Nutzer' : 'Team'}):\n> ${text}`);
      return out(200, { ok: true });
    }
    if (m === 'DELETE' && !r[2]) {
      if (!can(u, 'tickets_delete')) return err(403, 'Dir fehlt die Berechtigung zum Löschen');
      S.tickets = S.tickets.filter(x => x !== t); await persist();
      hook(`🗑️ Ticket #${t.id} wurde von ${u.name} gelöscht.`);
      return out(200, { ok: true });
    }
    if (m === 'POST' && r[2] === '/status') {
      if (!can(u, 'tickets_close')) return err(403, 'Dir fehlt die Berechtigung zum Schließen');
      t.status = t.status === 'open' ? 'closed' : 'open'; await persist();
      hook(`🔒 Ticket #${t.id} ${t.status === 'open' ? 'wieder geöffnet' : 'geschlossen'} von ${u.name}.`);
      return out(200, { status: t.status });
    }
  }
  if (m === 'GET' && url === '/me') return u ? out(200, { name: u.name, role: u.role, perms: u.perms }) : err(401, 'Bitte einloggen');
  if (m === 'PATCH' && url === '/admin') {
    if (!u || u.role !== 'admin') return err(403, 'Nur der Admin darf das');
    const n = cut(body.name, 40);
    if (!n) return err(400, 'Name fehlt');
    if (S.members.some(a => a.name.toLowerCase() === n.toLowerCase())) return err(400, 'Name ist schon vergeben');
    const old = S.adminName; S.adminName = n;
    S.tickets.forEach(t => t.msgs.forEach(g => { if (g.role === 'admin' && g.by === old) g.by = n; }));
    await persist(); hook(`✏️ Der Admin heißt jetzt **${n}**.`);
    return out(200, { name: n });
  }
  if (url === '/members') {
    if (!u) return err(401, 'Bitte einloggen');
    if (m === 'GET') {
      if (!can(u, 'team_view')) return err(403, 'Dir fehlt die Berechtigung');
      return out(200, { admin: S.adminName, members: S.members.map(({ hash, ...x }) => x) });
    }
    if (m === 'POST') {
      if (u.role !== 'admin') return err(403, 'Nur der Admin darf das');
      const name = cut(body.name, 40), pw = String(body.password || ''), rank = cut(body.rank, 40) || 'Team';
      if (!name || pw.length < 6) return err(400, 'Name und Passwort (mind. 6 Zeichen) nötig');
      if (isAdminName(name) || S.members.some(a => a.name.toLowerCase() === name.toLowerCase())) return err(400, 'Name ist schon vergeben');
      S.members.push({ id: crypto.randomBytes(6).toString('hex'), name, discord: cut(body.discord, 60), rank, hash: hp(pw), perms: cleanPerms(body.perms) });
      await persist(); hook(`➕ **${name}** ist jetzt im Team (${rank}).`);
      return out(200, { ok: true });
    }
  }
  if ((r = url.match(/^\/members\/([a-f0-9]+)$/))) {
    if (!u || u.role !== 'admin') return err(403, 'Nur der Admin darf das');
    const x = S.members.find(a => a.id === r[1]);
    if (!x) return err(404, 'Nicht gefunden');
    if (m === 'DELETE') {
      S.members = S.members.filter(a => a !== x); await persist(); hook(`➖ **${x.name}** wurde aus dem Team entfernt.`);
      return out(200, { ok: true });
    }
    if (m === 'PATCH') {
      const old = x.name;
      if (body.name !== undefined) {
        const n = cut(body.name, 40);
        if (!n) return err(400, 'Name fehlt');
        if (isAdminName(n) || S.members.some(a => a !== x && a.name.toLowerCase() === n.toLowerCase())) return err(400, 'Name ist schon vergeben');
        x.name = n;
        S.tickets.forEach(t => t.msgs.forEach(g => { if (g.role === 'team' && g.by === old) g.by = n; }));
      }
      if (body.discord !== undefined) x.discord = cut(body.discord, 60);
      if (body.rank !== undefined) x.rank = cut(body.rank, 40) || 'Team';
      if (body.perms !== undefined) x.perms = cleanPerms(body.perms);
      if (body.password) { if (String(body.password).length < 6) return err(400, 'Passwort: mind. 6 Zeichen'); x.hash = hp(String(body.password)); }
      await persist(); hook(`✏️ **${old}** wurde vom Admin bearbeitet${old !== x.name ? ' (jetzt: ' + x.name + ')' : ''}.`);
      return out(200, { ok: true });
    }
  }
  err(404, 'Unbekannt');
}

const PAGE = path.join(__dirname, 'public', 'index.html');
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url.startsWith('/api/')) {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 20000) req.destroy(); });
    req.on('end', () => {
      let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { }
      api(req, res, url.slice(4), body).catch(e => { console.error(e); res.writeHead(500); res.end('{"error":"Serverfehler"}'); });
    });
  } else {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
    fs.createReadStream(PAGE).pipe(res);
  }
});
init().then(() => server.listen(PORT, () => console.log('Crew-Zentrale läuft auf Port ' + PORT)));
