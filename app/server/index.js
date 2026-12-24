import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { SERVERS, findServer, exec, connect, withSftp } from './ssh.js';
import {
  STATS_CMD, parseStats, PS_CMD, parseContainers, CONTAINER_RE, ACTIONS, sameOrigin, remotePath, joinPath, FILE_NAME_RE, CHUNK_MAX,
} from './parse.js';
import { SERVICES_CMD, parseServices, parseProps, SERVICE_RE, isApp } from './services.js';

const { CF_TEAM, CF_AUD, PORT = 8080 } = process.env;
if (!CF_TEAM || !CF_AUD) throw new Error('CF_TEAM and CF_AUD are required');

// Every request must carry a valid Cloudflare Access JWT, even though only cloudflared can reach us.
const issuer = `https://${CF_TEAM}.cloudflareaccess.com`;
const jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
async function authUser(req) {
  const token = req.headers['cf-access-jwt-assertion'];
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer, audience: CF_AUD });
    return payload.email || payload.sub;
  } catch {
    return null;
  }
}

const app = express();
app.use('/api', async (req, res, next) => {
  if (!sameOrigin(req.headers)) return res.status(403).json({ error: 'cross-origin request refused' });
  req.user = await authUser(req);
  req.user ? next() : res.status(401).json({ error: 'unauthorized' });
});

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
  if (res.headersSent) return res.destroy(); // failed mid-download: cut the stream so the browser marks it failed
  // Not 502: Cloudflare swaps 502 bodies for its own HTML page, so the UI would lose the message.
  res.status(e.code === 2 /* SFTP no such file */ ? 404 : 500).json({ error: e.message });
});
const server = (req, res) => {
  const s = findServer(req.params.id);
  if (!s) res.status(404).json({ error: 'unknown server' });
  return s;
};

const tailOf = (req) => Math.min(Math.max(parseInt(req.query.tail, 10) || 300, 1), 5000);

app.get('/api/me', (req, res) => res.json({ user: req.user }));

app.get('/api/servers', wrap(async (req, res) => {
  const results = await Promise.all(SERVERS.map(async (s) => {
    try {
      return { id: s.id, label: s.label, host: s.host, port: s.port, user: s.user, up: true, ...parseStats(await exec(s, STATS_CMD)) };
    } catch (e) {
      return { id: s.id, label: s.label, host: s.host, port: s.port, user: s.user, up: false, error: e.message };
    }
  }));
  res.json(results);
}));

app.get('/api/servers/:id/containers', wrap(async (req, res) => {
  const s = server(req, res);
  if (s) res.json(parseContainers(await exec(s, PS_CMD)));
}));

app.post('/api/servers/:id/containers/:cid/:action', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  const { cid, action } = req.params;
  if (!CONTAINER_RE.test(cid) || !ACTIONS.has(action)) return res.status(400).json({ error: 'bad request' });
  console.log(`[action] ${req.user} ${action} ${s.id}/${cid}`);
  await exec(s, `docker ${action} ${cid}`, { timeoutMs: 60000 });
  res.json({ ok: true });
}));

app.get('/api/servers/:id/containers/:cid/logs', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  const { cid } = req.params;
  if (!CONTAINER_RE.test(cid)) return res.status(400).json({ error: 'bad request' });
  res.type('text/plain').send(await exec(s, `docker logs --tail ${tailOf(req)} --timestamps ${cid} 2>&1`));
}));

app.get('/api/servers/:id/services', wrap(async (req, res) => {
  const s = server(req, res);
  if (s) res.json(parseServices(await exec(s, SERVICES_CMD)));
}));

app.post('/api/servers/:id/services/:name/:action', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  const { name, action } = req.params;
  if (!SERVICE_RE.test(name) || !ACTIONS.has(action)) return res.status(400).json({ error: 'bad request' });
  // Ask systemd for the real unit first, so an alias can't reach a protected service.
  const [unit] = parseProps(await exec(s, `systemctl show '${name}.service' -p Id,FragmentPath`));
  if (!isApp(unit.Id, unit.FragmentPath)) return res.status(403).json({ error: 'system services are read-only here' });
  console.log(`[action] ${req.user} ${action} ${s.id}/${name}.service`);
  await exec(s, `sudo -n systemctl ${action} '${name}.service'`, { timeoutMs: 60000 });
  res.json({ ok: true });
}));

app.get('/api/servers/:id/services/:name/logs', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  if (!SERVICE_RE.test(req.params.name)) return res.status(400).json({ error: 'bad request' });
  res.type('text/plain').send(await exec(s, `sudo -n journalctl -u '${req.params.name}.service' -n ${tailOf(req)} --no-pager -o short-iso 2>&1`));
}));

// File transfer over SFTP, like Google Cloud's SSH-in-browser: upload into a folder, download by path.
const sftpStat = (sftp, path) => new Promise((ok, no) => sftp.stat(path, (e, st) => (e ? no(e) : ok(st))));
// Pipe through an SFTP file stream and wait until its remote handle is closed: ending the SSH connection
// earlier makes ssh2 emit an unhandled 'error' on the stream, which would crash the whole app.
async function sftpPipe(from, to, file) {
  file.on('error', () => {}); // errors still reach pipeline; this only stops late close errors from crashing us
  try {
    await pipeline(from, to);
  } finally {
    if (!file.closed) await new Promise((r) => { file.once('close', r); file.destroy(); });
  }
}

// Upload one chunk of a file: POST raw bytes with ?dir=&name=&offset=. offset 0 creates/overwrites the file.
app.post('/api/servers/:id/upload', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  const name = String(req.query.name || '');
  const offset = Number(req.query.offset || 0);
  if (!FILE_NAME_RE.test(name) || !Number.isSafeInteger(offset) || offset < 0) return res.status(400).json({ error: 'bad file name' });
  if (Number(req.headers['content-length']) > CHUNK_MAX) return res.status(413).json({ error: 'chunk too large' });
  const path = joinPath(remotePath(req.query.dir), name);
  if (offset === 0) console.log(`[upload] ${req.user} ${s.id}:${path}`);
  await withSftp(s, (sftp) => {
    const file = sftp.createWriteStream(path, { flags: offset ? 'r+' : 'w', start: offset, mode: 0o644 });
    return sftpPipe(req, file, file);
  });
  res.json({ ok: true, path });
}));

app.get('/api/servers/:id/stat', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  const st = await withSftp(s, (sftp) => sftpStat(sftp, remotePath(req.query.path)));
  res.json({ file: st.isFile(), dir: st.isDirectory(), size: st.size });
}));

app.get('/api/servers/:id/download', wrap(async (req, res) => {
  const s = server(req, res);
  if (!s) return;
  const path = remotePath(req.query.path);
  await withSftp(s, async (sftp) => {
    const st = await sftpStat(sftp, path);
    if (!st.isFile()) return res.status(400).json({ error: 'not a file' });
    console.log(`[download] ${req.user} ${s.id}:${path}`);
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Length': st.size,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.split('/').pop())}`,
    });
    const file = sftp.createReadStream(path);
    await sftpPipe(file, res, file);
  });
}));

const DEMO_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
].join('; ');
const demoDist = fileURLToPath(new URL('../dist/demo', import.meta.url));
// Mounted before the catch-all: unknown paths under /demo return 404, never the real index.html.
app.use('/demo', (req, res, next) => {
  res.set('Content-Security-Policy', DEMO_CSP);
  next();
}, express.static(demoDist), (req, res) => res.status(404).type('text/plain').send('Not found'));

const dist = fileURLToPath(new URL('../dist', import.meta.url));
app.use(express.static(dist));
app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile('index.html', { root: dist }));

// Browser terminal: /ws/term?server=<id>. Client sends {t:'d',d:string} for input, {t:'r',c,r} for resize.
const http = createServer(app);
const wss = new WebSocketServer({ noServer: true });
http.on('upgrade', async (req, socket, head) => {
  if (!sameOrigin(req.headers)) return socket.destroy();
  const url = new URL(req.url, 'http://x');
  const s = url.pathname === '/ws/term' && findServer(url.searchParams.get('server'));
  const user = s && (await authUser(req));
  if (!user) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => openTerminal(ws, s, user));
});

async function openTerminal(ws, s, user) {
  console.log(`[term] ${user} opened ${s.id}`);
  let conn;
  try {
    conn = await connect(s);
  } catch (e) {
    ws.send(`\r\nCould not connect to ${s.label}: ${e.message}\r\n`);
    return ws.close();
  }
  conn.shell({ term: 'xterm-256color', cols: 80, rows: 24 }, (err, stream) => {
    if (err) return ws.close();
    stream.on('data', (d) => ws.readyState === 1 && ws.send(d.toString('utf8')));
    stream.on('close', () => { ws.close(); conn.end(); });
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.t === 'd' && typeof m.d === 'string') stream.write(m.d);
      if (m.t === 'r' && m.c > 0 && m.r > 0) stream.setWindow(m.r, m.c, 0, 0);
    });
    ws.on('close', () => conn.end());
  });
}

http.listen(PORT, () => console.log(`vps-manager on :${PORT}, ${SERVERS.length} servers`));
