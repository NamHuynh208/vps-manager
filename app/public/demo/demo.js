// Sample data and in-browser API/WebSocket handlers for /demo.
// Every server, IP, container, service, user and file here is invented.
(() => {
  const GiB = 1024 ** 3, MiB = 1024 ** 2;
  const HOME = '/home/deploy';
  const FILE_NAME_RE = /^(?!\.{1,2}$)[^/\0]{1,255}$/;
  const CONTAINER_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
  const SERVICE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,200}$/;
  const ACTIONS = new Set(['start', 'stop', 'restart']);
  const fileBlobs = new Map(); // keeps raw binary uploads out of localStorage

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const round1 = (n) => Math.round(n * 10) / 10;
  const iso = (minutesAgo = 0) => Demo.ago(minutesAgo).toISOString();
  const journalTs = (minutesAgo = 0) => iso(minutesAgo).slice(0, 19) + '+0000';
  const bytes = (n) => new TextEncoder().encode(n).length;

  function normPath(cwd, raw = '') {
    let p = String(raw).trim();
    if (!p || p === '~' || p === '~/') return HOME;
    if (p.startsWith('~/')) p = `${HOME}/${p.slice(2)}`;
    else if (!p.startsWith('/')) p = `${cwd}/${p}`;
    const parts = [];
    for (const seg of p.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return '/' + parts.join('/');
  }

  function ensureDirs(fs, dirPath) {
    const parts = dirPath.split('/').filter(Boolean);
    let cur = '';
    fs['/'] ||= { dir: true, size: 4096, mtime: iso(1440) };
    for (const p of parts) {
      cur += '/' + p;
      fs[cur] ||= { dir: true, size: 4096, mtime: iso(60) };
    }
  }

  function putFile(fs, path, content, minutesAgo = 180) {
    const slash = path.lastIndexOf('/');
    ensureDirs(fs, slash > 0 ? path.slice(0, slash) : '/');
    fs[path] = { dir: false, size: bytes(content), mtime: iso(minutesAgo), content };
  }

  function makeFs(id, extra = {}) {
    const fs = {};
    ensureDirs(fs, `${HOME}/apps`);
    ensureDirs(fs, `${HOME}/logs`);
    ensureDirs(fs, '/etc');
    ensureDirs(fs, '/var/log');
    putFile(fs, `${HOME}/README.txt`, [
      `Demo host: ${id}`,
      'Everything in this shell runs locally in your browser.',
      'Try: help, ls -la, docker ps -a, systemctl status, uptime, free -h, df -h',
      'Files uploaded via the Upload button also appear here.',
      '',
    ].join('\n'), 240);
    putFile(fs, `${HOME}/docker-compose.yml`, [
      'services:',
      '  app:',
      '    image: ghcr.io/example/storefront-api:2.4.1',
      '    restart: unless-stopped',
      '    ports:',
      '      - "127.0.0.1:4000:4000"',
      '',
    ].join('\n'), 4320);
    putFile(fs, `${HOME}/apps/health-ping.mjs`, '// Sample health check script\nconsole.log("ok", new Date().toISOString());\n', 10080);
    putFile(fs, `${HOME}/logs/deploy.log`, [
      `${iso(320)} [deploy] pulling image tags`,
      `${iso(319)} [deploy] rolling restart complete (0 errors)`,
      `${iso(15)} [health] GET /ready -> 200 OK (11 ms)`,
      '',
    ].join('\n'), 15);
    putFile(fs, `${HOME}/backup.tar.gz`, `DEMO-ARCHIVE ${id} ${iso(300)}\n(sample placeholder file for download testing)\n`, 300);
    putFile(fs, '/etc/hostname', `${id}\n`, 43200);
    putFile(fs, '/etc/os-release', 'PRETTY_NAME="Ubuntu 24.04.1 LTS"\nID=ubuntu\nVERSION_ID="24.04"\n', 43200);
    putFile(fs, '/var/log/syslog', [
      `${iso(24)} ${id} CRON[4201]: (root) CMD (command -v debian-sa1 > /dev/null && debian-sa1 1 1)`,
      `${iso(12)} ${id} systemd[1]: Starting sysstat-collect.service - system activity accounting tool...`,
      `${iso(12)} ${id} systemd[1]: Finished sysstat-collect.service.`,
      `${iso(3)} ${id} kernel: [  OK  ] sample heartbeat normal`,
      '',
    ].join('\n'), 3);
    putFile(fs, '/var/log/auth.log', [
      `${iso(45)} ${id} sshd[9102]: Accepted publickey for deploy from 192.0.2.99 port 51422 ssh2`,
      `${iso(44)} ${id} systemd-logind[512]: New session 418 of user deploy.`,
      '',
    ].join('\n'), 44);
    for (const [p, c] of Object.entries(extra)) putFile(fs, p, c, 360);
    return fs;
  }

  const traffic = (stamp) => Array.from({ length: 36 }, (_, i) => {
    const [method, path, code] = [['GET', '/healthz', 200], ['GET', '/items?page=2', 200], ['POST', '/orders', 201], ['GET', '/items/481', 304], ['GET', '/old-link', 404]][(i * 7) % 5];
    return `${stamp(40 - i)} ${code === 404 ? 'WARN' : 'INFO'} ${method} ${path} ${code} ${4 + (i * 13) % 71}ms`;
  });
  const c = (id, name, image, state, status, ports, project, health = null, logs = []) => ({
    id, name, image, state, status, ports, project, health,
    logs: logs.length ? logs : [
      `${iso(42)} ${name} starting`,
      `${iso(41)} listening on ${ports || 'internal socket'}`,
      ...traffic(iso),
      `${iso(2)} steady state, 0 pending errors`,
    ],
  });

  const svc = (name, description, state, app, baseCpu, baseMem, baseUptime, ports, logs = []) => ({
    name, description, state, app,
    cpu: ['running', 'starting'].includes(state) ? baseCpu : null,
    mem: ['running', 'starting'].includes(state) ? baseMem : null,
    baseCpu, baseMem,
    startedAt: state === 'running' ? Date.now() - baseUptime * 1000 : null,
    ports,
    logs: logs.length ? logs : [
      `${journalTs(120)} demo systemd[1]: Started ${name}.service - ${description}.`,
      ...traffic((m) => `${journalTs(m)} demo ${name}[2210]:`),
      `${journalTs(2)} demo ${name}[2210]: heartbeat ok`,
    ],
  });

  function seed() {
    const now = Date.now();
    return {
      createdAt: now,
      servers: [
        {
          id: 'web-1', label: 'web-1', host: '192.0.2.10', port: 22, user: 'deploy', up: true,
          baseCpu: 18.4, cpu: 18.4, cores: 4, baseLoad: [0.62, 0.54, 0.48], baseUptime: 18 * 86400 + 6 * 3600 + 840,
          memTotal: 8 * GiB, memUsed: 3.76 * GiB, diskTotal: 80 * GiB, diskUsed: 33.4 * GiB, temp: null, fan: null,
        },
        {
          id: 'db-1', label: 'db-1', host: '192.0.2.24', port: 22, user: 'deploy', up: true,
          baseCpu: 34.1, cpu: 34.1, cores: 4, baseLoad: [1.28, 1.09, 0.92], baseUptime: 41 * 86400 + 12 * 3600 + 480,
          memTotal: 16 * GiB, memUsed: 11.0 * GiB, diskTotal: 120 * GiB, diskUsed: 94.8 * GiB, temp: null, fan: null,
        },
        {
          id: 'home-lab', label: 'home-lab', host: '203.0.113.15', port: null, user: 'deploy', up: true,
          baseCpu: 11.6, cpu: 11.6, cores: 2, baseLoad: [0.38, 0.41, 0.35], baseUptime: 9 * 86400 + 3 * 3600 + 2520,
          memTotal: 4 * GiB, memUsed: 2.36 * GiB, diskTotal: 256 * GiB, diskUsed: 79.4 * GiB, temp: 58.4, fan: 3120,
        },
        {
          id: 'edge-1', label: 'edge-1', host: '203.0.113.42', port: 2222, user: 'deploy', up: false,
          error: 'SSH connection timed out',
        },
      ],
      containers: {
        'web-1': [
          c('a1f4c890b211', 'storefront-web-1', 'nginx:1.27-alpine', 'running', 'Up 18 days (healthy)', '0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp', 'storefront', 'healthy', [
            `${iso(15)} 192.0.2.50 - "GET / HTTP/2.0" 200 4120`,
            `${iso(9)} 192.0.2.51 - "GET /api/catalog HTTP/2.0" 200 1842`,
            `${iso(3)} 192.0.2.52 - "GET /healthz HTTP/1.1" 200 2`,
          ]),
          c('b2e7d104a322', 'storefront-api-1', 'ghcr.io/example/storefront-api:2.4.1', 'running', 'Up 6 days (healthy)', '127.0.0.1:4000->4000/tcp', 'storefront', 'healthy', [
            `${iso(18)} [info] server listening on :4000`,
            `${iso(6)} [info] GET /v1/products 200 14ms`,
            `${iso(1)} [info] GET /v1/health 200 2ms`,
          ]),
          c('c3d8e215f433', 'storefront-worker-1', 'ghcr.io/example/storefront-api:2.4.1', 'running', 'Up 6 days', '', 'storefront', null, [
            `${iso(22)} [worker] connected to redis://storefront-redis-1:6379`,
            `${iso(7)} [worker] processed job #4182 (send-receipt) in 38ms`,
            `${iso(2)} [worker] queue idle`,
          ]),
          c('d4c9f326e544', 'storefront-redis-1', 'redis:7.4-alpine', 'running', 'Up 18 days (healthy)', '127.0.0.1:6379->6379/tcp', 'storefront', 'healthy', [
            `${iso(90)} 1:M Background saving started by pid 41`,
            `${iso(89)} 1:M DB saved on disk`,
            `${iso(5)} 1:M Ready to accept connections tcp`,
          ]),
          c('e5b0a437d655', 'monitoring-prometheus-1', 'prom/prometheus:v3.0.0', 'running', 'Up 11 days', '127.0.0.1:9090->9090/tcp', 'monitoring'),
          c('f6a1b548c766', 'monitoring-grafana-1', 'grafana/grafana:11.3.0', 'running', 'Up 11 days (healthy)', '127.0.0.1:3000->3000/tcp', 'monitoring', 'healthy'),
          c('0792c659b877', 'monitoring-alertmanager-1', 'prom/alertmanager:v0.27.0', 'exited', 'Exited (1) 2 hours ago', '', 'monitoring', null, [
            `${iso(125)} level=info msg="Starting Alertmanager" version=0.27.0`,
            `${iso(120)} level=error msg="Loading configuration file failed" file=/etc/alertmanager/config.yml err="yaml: line 14: mapping values are not allowed in this context"`,
          ]),
          c('1883d760a988', 'cert-renew', 'certbot/certbot:v2.11.0', 'exited', 'Exited (0) 9 hours ago', '', null, null, [
            `${iso(540)} Processing /etc/letsencrypt/renewal/example.com.conf`,
            `${iso(540)} Certificate not yet due for renewal; no action taken.`,
          ]),
        ],
        'db-1': [
          c('2974e871f099', 'database-postgres-1', 'postgres:16.4-alpine', 'running', 'Up 41 days (healthy)', '127.0.0.1:5432->5432/tcp', 'database', 'healthy', [
            `${iso(60)} LOG: checkpoint starting: time`,
            `${iso(59)} LOG: checkpoint complete: wrote 42 buffers (0.3%)`,
            `${iso(4)} LOG: database system is ready to accept connections`,
          ]),
          c('3a65f982e1aa', 'database-pgbouncer-1', 'edoburu/pgbouncer:1.23.1', 'running', 'Up 41 days (healthy)', '127.0.0.1:6432->6432/tcp', 'database', 'healthy'),
          c('4b56a093d2bb', 'database-backup-1', 'ghcr.io/example/pg-backup:1.2', 'exited', 'Exited (0) 5 hours ago', '', 'database', null, [
            `${iso(305)} dumping database "storefront"`,
            `${iso(300)} uploaded nightly.sql.gz (48.2 MB) -> ok`,
          ]),
          c('5c47b104c3cc', 'analytics-clickhouse-1', 'clickhouse/clickhouse-server:24.8-alpine', 'running', 'Up 14 days (healthy)', '127.0.0.1:8123->8123/tcp', 'analytics', 'healthy'),
          c('6d38c215b4dd', 'analytics-ingest-1', 'node:22-alpine', 'restarting', 'Restarting (1) 18 seconds ago', '', 'analytics', null, [
            `${iso(3)} connecting to event stream...`,
            `${iso(2)} Error: upstream schema mismatch at field "session_id" (expected string, got null)`,
            `${iso(1)} exiting with code 1`,
          ]),
          c('7e29d326a5ee', 'uptime-kuma', 'louislam/uptime-kuma:1', 'running', 'Up 22 days (healthy)', '127.0.0.1:3001->3001/tcp', null, 'healthy'),
        ],
        'home-lab': [
          c('8f10e437f6ff', 'home-assistant', 'ghcr.io/home-assistant/home-assistant:2024.11', 'running', 'Up 9 days', '0.0.0.0:8123->8123/tcp', 'home'),
          c('9001f548e700', 'home-mqtt', 'eclipse-mosquitto:2', 'running', 'Up 9 days', '0.0.0.0:1883->1883/tcp', 'home'),
          c('a112a659d811', 'media-jellyfin', 'jellyfin/jellyfin:10.9', 'running', 'Up 9 days (healthy)', '0.0.0.0:8096->8096/tcp', 'media', 'healthy'),
          c('b223b760c922', 'media-syncthing', 'syncthing/syncthing:1.28', 'paused', 'Up 9 days (Paused)', '0.0.0.0:8384->8384/tcp', 'media'),
          c('c334c871b033', 'caddy-lan', 'caddy:2.8-alpine', 'running', 'Up 9 days', '0.0.0.0:80->80/tcp, 0.0.0.0:443->443/tcp', null),
        ],
      },
      services: {
        'web-1': [
          svc('caddy', 'Caddy web server', 'running', true, 1.2, 46 * MiB, 18 * 86400, ['80', '443']),
          svc('storefront-docs', 'Static docs preview server', 'running', true, 0.4, 62 * MiB, 6 * 86400, ['localhost:4100']),
          svc('nightly-sitemap', 'Generate XML sitemap', 'scheduled', true, 0.1, 14 * MiB, 0, [], [
            `${journalTs(600)} web-1 systemd[1]: Finished nightly-sitemap.service.`,
            `${journalTs(600)} web-1 sitemap[3102]: wrote 1,420 URLs`,
          ]),
          svc('deploy-webhook', 'Git deploy hook listener', 'stopped', true, 0.2, 28 * MiB, 0, ['localhost:9001'], [
            `${journalTs(1440)} web-1 systemd[1]: Stopped deploy-webhook.service.`,
          ]),
          svc('ssh', 'OpenBSD Secure Shell server', 'running', false, 0.1, 12 * MiB, 18 * 86400, ['22']),
          svc('docker', 'Docker Application Container Engine', 'running', false, 1.8, 184 * MiB, 18 * 86400, []),
          svc('containerd', 'containerd container runtime', 'running', false, 0.9, 128 * MiB, 18 * 86400, []),
          svc('cron', 'Regular background program processing daemon', 'running', false, 0.0, 4 * MiB, 18 * 86400, []),
          svc('log-shipper', 'Log forwarding agent', 'failed', false, 0, 0, 0, [], [
            `${journalTs(30)} web-1 log-shipper[2812]: dialing collector.example.com:4317`,
            `${journalTs(29)} web-1 log-shipper[2812]: tls handshake failed: certificate expired`,
            `${journalTs(29)} web-1 systemd[1]: log-shipper.service: Main process exited, code=exited, status=1/FAILURE`,
          ]),
        ],
        'db-1': [
          svc('postgresql@16-main', 'PostgreSQL Cluster 16-main', 'running', true, 4.6, 2.4 * GiB, 41 * 86400, ['localhost:5432']),
          svc('pg-backup-sync', 'Upload nightly dump to object storage', 'scheduled', true, 0.3, 22 * MiB, 0, []),
          svc('wal-archive-check', 'Verify WAL segment continuity', 'done', true, 0.1, 10 * MiB, 0, []),
          svc('ssh', 'OpenBSD Secure Shell server', 'running', false, 0.1, 11 * MiB, 41 * 86400, ['22']),
          svc('docker', 'Docker Application Container Engine', 'running', false, 1.2, 162 * MiB, 41 * 86400, []),
          svc('systemd-journald', 'Journal Service', 'running', false, 0.2, 92 * MiB, 41 * 86400, []),
        ],
        'home-lab': [
          svc('nginx', 'A high performance web server', 'running', true, 0.3, 18 * MiB, 9 * 86400, ['80']),
          svc('sensor-bridge', 'Read room temperature sensors', 'running', true, 0.5, 24 * MiB, 9 * 86400, ['localhost:9102']),
          svc('photo-sync', 'Sync LAN photos to NAS', 'failed', true, 0.4, 34 * MiB, 0, [], [
            `${journalTs(55)} home-lab photo-sync[1120]: mounting //nas.example.local/photos`,
            `${journalTs(55)} home-lab photo-sync[1120]: error: host is down`,
            `${journalTs(55)} home-lab systemd[1]: photo-sync.service: Failed with result 'exit-code'.`,
          ]),
          svc('ssh', 'OpenBSD Secure Shell server', 'running', false, 0.0, 10 * MiB, 9 * 86400, ['22']),
          svc('docker', 'Docker Application Container Engine', 'running', false, 1.4, 144 * MiB, 9 * 86400, []),
          svc('tailscaled', 'Tailscale node agent', 'running', false, 0.3, 48 * MiB, 9 * 86400, []),
        ],
      },
      processes: {
        'web-1': [
          { pid: 1842, name: 'node', user: 'deploy', command: 'node /home/deploy/apps/health-ping.mjs --interval 60', startedAt: now - 412800 * 1000, mem: 38 * MiB, cpu: 0.2, ports: ['localhost:8099'] },
        ],
        'db-1': [],
        'home-lab': [
          { pid: 912, name: 'python3', user: 'deploy', command: 'python3 /home/deploy/apps/energy-logger.py', startedAt: now - 781200 * 1000, mem: 31 * MiB, cpu: 0.4, ports: [] },
        ],
      },
      fs: {
        'web-1': makeFs('web-1'),
        'db-1': makeFs('db-1', {
          [`${HOME}/pg-notes.md`]: '# Database notes\n\n- Primary: PostgreSQL 16\n- Daily dump: 02:30 UTC\n',
          [`${HOME}/dumps/nightly.sql.gz`]: '-- sample backup placeholder (not a real database dump)\n',
        }),
        'home-lab': makeFs('home-lab', {
          [`${HOME}/apps/energy-logger.py`]: '# Sample logger\nprint("watts=142")\n',
        }),
      },
    };
  }

  function findServer(state, id) {
    return state.servers.find((s) => s.id === id) || Demo.fail(404, 'unknown server');
  }

  function requireUp(state, id) {
    const s = findServer(state, id);
    if (!s.up) Demo.fail(500, s.error || 'server unreachable');
    return s;
  }

  function snapshotServer(s, createdAt) {
    const base = { id: s.id, label: s.label, host: s.host, port: s.port, user: s.user, up: s.up };
    if (!s.up) return { ...base, error: s.error };
    const elapsed = Math.floor((Date.now() - createdAt) / 1000);
    // Mean-revert slightly so CPU drifts naturally without wandering to 0% or 100%.
    s.cpu = round1(clamp(s.cpu + (s.baseCpu - s.cpu) * 0.25 + (Math.random() - 0.5) * 7, 1, 96));
    const delta = (s.cpu - s.baseCpu) / 100;
    s.memUsed = Math.round(clamp(s.memUsed * (1 + (Math.random() - 0.5) * 0.02), s.memTotal * 0.1, s.memTotal * 0.95));
    const load = s.baseLoad.map((v, i) => Math.max(0.01, Math.round((v + delta * [1.4, 0.7, 0.3][i]) * 100) / 100));
    return {
      ...base,
      cpu: s.cpu,
      cores: s.cores,
      load,
      uptime: s.baseUptime + elapsed,
      mem: { total: s.memTotal, used: s.memUsed },
      disk: { total: s.diskTotal, used: Math.round(s.diskUsed) },
      temp: s.temp == null ? null : round1(clamp(s.temp + (s.cpu - s.baseCpu) * 0.18 + (Math.random() - 0.5) * 1.2, 38, 88)),
      fan: s.fan == null ? null : Math.round(clamp(s.fan + (s.cpu - s.baseCpu) * 28, 1200, 6200)),
    };
  }

  function containerOf(state, serverId, cid) {
    const list = state.containers[serverId] || [];
    return list.find((x) => x.name === cid || x.id === cid) || Demo.fail(404, `No such container: ${cid}`);
  }

  function serviceOf(state, serverId, name) {
    const list = state.services[serverId] || [];
    return list.find((x) => x.name === name) || Demo.fail(404, `Unit ${name}.service could not be found.`);
  }

  function textRes(lines, tail) {
    const n = Math.min(Math.max(parseInt(tail, 10) || 300, 1), 5000);
    return new Response(lines.slice(-n).join('\n'), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }

  function blobFor(state, serverId, path) {
    const key = `${serverId}:${path}`;
    if (fileBlobs.has(key)) return fileBlobs.get(key);
    const entry = state.fs[serverId]?.[path];
    if (!entry || entry.dir) return null;
    return new Blob([entry.content ?? ''], { type: 'application/octet-stream' });
  }

  // Files.jsx downloads by clicking a detached <a href="/api/servers/.../download?path=..."> element.
  const origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    const href = this.getAttribute('href');
    if (href?.startsWith('/api/servers/')) {
      const m = href.match(/^\/api\/servers\/([^/]+)\/download\?(.*)$/);
      if (m) {
        const serverId = decodeURIComponent(m[1]);
        const path = normPath(HOME, new URLSearchParams(m[2]).get('path') || '');
        const blob = blobFor(Demo.state, serverId, path);
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        this.href = url;
        this.download = path.split('/').pop() || 'download';
        origClick.call(this);
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        return;
      }
    }
    return origClick.call(this);
  };

  const fmtHuman = (n) => {
    const u = ['B', 'K', 'M', 'G', 'T'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) (n /= 1024), i++;
    return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)}${u[i]}`;
  };
  const fmtShellUp = (sec) => {
    const d = Math.floor(sec / 86400), h = Math.floor((sec % 86400) / 3600), m = Math.floor((sec % 3600) / 60);
    return `${d ? `${d} day${d === 1 ? '' : 's'}, ` : ''}${h}:${String(m).padStart(2, '0')}`;
  };

  function runCommand(state, server, cwd, line) {
    const tokens = (line.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || []).map((t) =>
      t.length >= 2 && (t[0] === '"' || t[0] === "'") && t[t.length - 1] === t[0] ? t.slice(1, -1) : t);
    if (!tokens.length) return { out: '', cwd };
    const [cmd, ...args] = tokens;
    const fs = state.fs[server.id] || {};
    const listDir = (dir) => {
      const prefix = dir === '/' ? '/' : dir + '/';
      const names = new Set();
      for (const k of Object.keys(fs)) {
        if (!k.startsWith(prefix) || k === dir) continue;
        const rest = k.slice(prefix.length);
        names.add(rest.split('/')[0]);
      }
      return [...names].sort();
    };

    switch (cmd) {
      case 'help':
        return { cwd, out: 'Demo commands: help, ls, cd, pwd, cat, uptime, free, df, docker ps, systemctl status, whoami, date, clear, echo, exit\r\n' };
      case 'whoami':
        return { cwd, out: `${server.user}\r\n` };
      case 'pwd':
        return { cwd, out: `${cwd}\r\n` };
      case 'date':
        return { cwd, out: `${new Date().toUTCString()}\r\n` };
      case 'clear':
        return { cwd, out: '\x1b[2J\x1b[H' };
      case 'echo': {
        const vars = { USER: server.user, HOME, HOSTNAME: server.id, PWD: cwd };
        return { cwd, out: args.join(' ').replace(/\$([A-Z_]+)/g, (_, k) => vars[k] ?? '') + '\r\n' };
      }
      case 'cd': {
        const target = normPath(cwd, args[0] || '~');
        const entry = fs[target];
        if (!entry) return { cwd, out: `bash: cd: ${args[0]}: No such file or directory\r\n` };
        if (!entry.dir) return { cwd, out: `bash: cd: ${args[0]}: Not a directory\r\n` };
        return { cwd: target, out: '' };
      }
      case 'ls': {
        const flags = args.filter((a) => a.startsWith('-')).join('');
        const target = normPath(cwd, args.find((a) => !a.startsWith('-')) || cwd);
        const entry = fs[target];
        if (!entry) return { cwd, out: `ls: cannot access '${target}': No such file or directory\r\n` };
        if (!entry.dir) return { cwd, out: `${target}\r\n` };
        const names = listDir(target).filter((n) => flags.includes('a') || !n.startsWith('.'));
        if (!flags.includes('l')) {
          return { cwd, out: names.map((n) => fs[normPath(target, n)]?.dir ? `\x1b[1;34m${n}\x1b[0m` : n).join('  ') + (names.length ? '\r\n' : '') };
        }
        const rows = names.map((n) => {
          const e = fs[normPath(target, n)];
          const mode = e.dir ? 'drwxr-xr-x' : '-rw-r--r--';
          const sz = String(e.size).padStart(7);
          const dt = (e.mtime || iso(60)).slice(0, 16).replace('T', ' ');
          const label = e.dir ? `\x1b[1;34m${n}\x1b[0m` : n;
          return `${mode} 1 ${server.user} ${server.user} ${sz} ${dt} ${label}`;
        });
        return { cwd, out: `total ${rows.length * 4}\r\n` + rows.join('\r\n') + (rows.length ? '\r\n' : '') };
      }
      case 'cat': {
        if (!args.length) return { cwd, out: 'cat: missing file operand\r\n' };
        const target = normPath(cwd, args[0]);
        const entry = fs[target];
        if (!entry) return { cwd, out: `cat: ${args[0]}: No such file or directory\r\n` };
        if (entry.dir) return { cwd, out: `cat: ${args[0]}: Is a directory\r\n` };
        const text = entry.content != null ? entry.content : `[binary file, ${entry.size} bytes]`;
        return { cwd, out: text.replace(/\r?\n/g, '\r\n') + (text.endsWith('\n') ? '' : '\r\n') };
      }
      case 'uptime': {
        const up = server.baseUptime + Math.floor((Date.now() - state.createdAt) / 1000);
        const now = new Date().toTimeString().slice(0, 8);
        return { cwd, out: ` ${now} up ${fmtShellUp(up)},  1 user,  load average: ${server.baseLoad.map((n) => n.toFixed(2)).join(', ')}\r\n` };
      }
      case 'free': {
        const human = args.includes('-h'), mb = args.includes('-m');
        const fmt = (v) => (human ? fmtHuman(v) : mb ? String(Math.round(v / MiB)) : String(Math.round(v / 1024))).padStart(9);
        const free = server.memTotal - server.memUsed;
        return {
          cwd,
          out: [
            '               total        used        free      shared  buff/cache   available',
            `Mem:   ${fmt(server.memTotal)}   ${fmt(server.memUsed)}   ${fmt(free * 0.45)}   ${fmt(32 * MiB)}   ${fmt(free * 0.55)}   ${fmt(free)}`,
            `Swap:  ${fmt(0)}   ${fmt(0)}   ${fmt(0)}`,
          ].join('\r\n') + '\r\n',
        };
      }
      case 'df': {
        const human = args.includes('-h');
        const fmt = (v) => (human ? fmtHuman(v) : String(Math.round(v / 1024))).padStart(7);
        const avail = server.diskTotal - server.diskUsed;
        const use = `${Math.round((server.diskUsed / server.diskTotal) * 100)}%`;
        return {
          cwd,
          out: [
            'Filesystem      Size    Used   Avail Use% Mounted on',
            `/dev/sda1    ${fmt(server.diskTotal)} ${fmt(server.diskUsed)} ${fmt(avail)}  ${use.padStart(3)} /`,
          ].join('\r\n') + '\r\n',
        };
      }
      case 'docker': {
        if (args[0] !== 'ps') return { cwd, out: `demo: only "docker ps [-a]" is simulated here\r\n` };
        const all = args.includes('-a');
        const list = (state.containers[server.id] || []).filter((x) => all || x.state === 'running');
        const rows = ['CONTAINER ID   IMAGE                              STATUS                          NAMES'];
        for (const x of list) {
          rows.push(`${x.id.padEnd(14)} ${x.image.slice(0, 32).padEnd(34)} ${x.status.slice(0, 30).padEnd(31)} ${x.name}`);
        }
        return { cwd, out: rows.join('\r\n') + '\r\n' };
      }
      case 'systemctl': {
        if (args[0] !== 'status') return { cwd, out: `demo: only "systemctl status [unit]" is simulated here\r\n` };
        const list = state.services[server.id] || [];
        const unitArg = args[1]?.replace(/\.service$/, '');
        if (!unitArg) {
          const rows = list.map((x) => `  ${x.name}.service`.padEnd(30) + `${x.state.padEnd(10)} ${x.description}`);
          return { cwd, out: rows.join('\r\n') + '\r\n' };
        }
        const u = list.find((x) => x.name === unitArg);
        if (!u) return { cwd, out: `Unit ${unitArg}.service could not be found.\r\n` };
        const active = u.state === 'running' ? 'active (running)' : u.state === 'failed' ? 'failed (Result: exit-code)' : `inactive (${u.state})`;
        return { cwd, out: `● ${u.name}.service - ${u.description}\r\n     Active: ${active}\r\n` + (u.logs.slice(-2).map((l) => '   ' + l).join('\r\n')) + '\r\n' };
      }
      case 'exit':
        return { cwd, out: 'logout\r\n', close: true };
      default:
        return { cwd, out: `${cmd}: command not found\r\n` };
    }
  }

  Demo.start({
    name: 'vps-manager',
    seed,
    where: 'bottom-right',
    lang: 'en',
    note: 'Sample servers only. Try actions, logs, uploads, or the terminal.',
    routes: [
      ['GET', /^\/api\/me$/, () => ({ user: 'demo@example.com' })],
      ['GET', /^\/api\/servers$/, ({ state }) => state.servers.map((s) => snapshotServer(s, state.createdAt))],
      ['GET', /^\/api\/servers\/([^/]+)\/containers$/, ({ state, params }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        return (state.containers[s.id] || []).map(({ id, name, image, state: st, status, ports, project }) => ({
          id, name, image, state: st, status, ports, project,
        }));
      }],
      ['POST', /^\/api\/servers\/([^/]+)\/containers\/([^/]+)\/([^/]+)$/, ({ state, params }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const cid = decodeURIComponent(params[1]);
        const action = decodeURIComponent(params[2]);
        if (!CONTAINER_RE.test(cid) || !ACTIONS.has(action)) Demo.fail(400, 'bad request');
        const item = containerOf(state, s.id, cid);
        if (action === 'stop') {
          item.state = 'exited';
          item.status = 'Exited (0) a few seconds ago';
          item.logs.push(`${iso()} received SIGTERM, stopped cleanly`);
        } else {
          item.state = 'running';
          item.status = 'Up a few seconds' + (item.health ? ` (${item.health})` : '');
          item.logs.push(`${iso()} container ${action === 'restart' ? 'restarted' : 'started'}`);
        }
        return { ok: true };
      }],
      ['GET', /^\/api\/servers\/([^/]+)\/containers\/([^/]+)\/logs$/, ({ state, params, query }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const cid = decodeURIComponent(params[1]);
        if (!CONTAINER_RE.test(cid)) Demo.fail(400, 'bad request');
        return textRes(containerOf(state, s.id, cid).logs, query.get('tail'));
      }],
      ['GET', /^\/api\/servers\/([^/]+)\/services$/, ({ state, params }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const now = Date.now();
        const services = (state.services[s.id] || []).map((u) => {
          const live = u.state === 'running' || u.state === 'starting';
          return {
            name: u.name,
            description: u.description,
            state: u.state,
            app: u.app,
            cpu: live ? round1(clamp((u.baseCpu || 0.1) * (0.85 + Math.random() * 0.35), 0, 100)) : null,
            mem: live ? u.baseMem : null,
            uptime: u.state === 'running' && u.startedAt ? Math.max(0, Math.floor((now - u.startedAt) / 1000)) : null,
            ports: u.ports,
          };
        }).sort((a, b) => (b.state === 'failed') - (a.state === 'failed') || a.name.localeCompare(b.name));
        const processes = (state.processes[s.id] || []).map((p) => ({
          pid: p.pid, name: p.name, user: p.user, command: p.command,
          uptime: Math.max(0, Math.floor((now - p.startedAt) / 1000)),
          mem: p.mem, cpu: round1(clamp(p.cpu * (0.85 + Math.random() * 0.35), 0, 100)), ports: p.ports,
        }));
        return { services, processes };
      }],
      ['POST', /^\/api\/servers\/([^/]+)\/services\/([^/]+)\/([^/]+)$/, ({ state, params }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const name = decodeURIComponent(params[1]);
        const action = decodeURIComponent(params[2]);
        if (!SERVICE_RE.test(name) || !ACTIONS.has(action)) Demo.fail(400, 'bad request');
        const u = serviceOf(state, s.id, name);
        if (!u.app) Demo.fail(403, 'system services are read-only here');
        if (action === 'stop') {
          u.state = 'stopped';
          u.startedAt = null;
          u.logs.push(`${journalTs()} ${s.id} systemd[1]: Stopped ${u.name}.service.`);
        } else {
          u.state = 'running';
          u.startedAt = Date.now();
          u.logs.push(`${journalTs()} ${s.id} systemd[1]: ${action === 'restart' ? 'Restarted' : 'Started'} ${u.name}.service.`);
        }
        return { ok: true };
      }],
      ['GET', /^\/api\/servers\/([^/]+)\/services\/([^/]+)\/logs$/, ({ state, params, query }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const name = decodeURIComponent(params[1]);
        if (!SERVICE_RE.test(name)) Demo.fail(400, 'bad request');
        return textRes(serviceOf(state, s.id, name).logs, query.get('tail'));
      }],
      ['POST', /^\/api\/servers\/([^/]+)\/upload$/, async ({ state, params, query, body }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const name = query.get('name') || '';
        const offset = Number(query.get('offset') || 0);
        if (!FILE_NAME_RE.test(name) || !Number.isSafeInteger(offset) || offset < 0) Demo.fail(400, 'bad file name');
        const dir = normPath(HOME, query.get('dir') || '~');
        const path = normPath(dir, name);
        const fs = (state.fs[s.id] ||= {});
        ensureDirs(fs, dir);
        const chunk = body instanceof Blob ? body : new Blob([typeof body === 'string' ? body : body ? JSON.stringify(body) : '']);
        const key = `${s.id}:${path}`;
        const prev = offset > 0 ? fileBlobs.get(key) : null;
        const full = prev && offset <= prev.size ? new Blob([prev.slice(0, offset), chunk, prev.slice(offset + chunk.size)]) : chunk;
        fileBlobs.set(key, full);
        let content = null;
        if (full.size <= 65536) {
          const text = await full.text();
          if (!text.includes('\0')) content = text;
        }
        fs[path] = { dir: false, size: full.size, mtime: iso(), content };
        return { ok: true, path };
      }],
      ['GET', /^\/api\/servers\/([^/]+)\/stat$/, ({ state, params, query }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const path = normPath(HOME, query.get('path') || '');
        const entry = state.fs[s.id]?.[path];
        if (!entry) Demo.fail(404, 'no such file');
        return { file: !entry.dir, dir: !!entry.dir, size: entry.size };
      }],
      ['GET', /^\/api\/servers\/([^/]+)\/download$/, ({ state, params, query }) => {
        const s = requireUp(state, decodeURIComponent(params[0]));
        const path = normPath(HOME, query.get('path') || '');
        const blob = blobFor(state, s.id, path);
        if (!blob) Demo.fail(404, 'no such file');
        return new Response(blob, {
          headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(path.split('/').pop())}`,
          },
        });
      }],
    ],
    sockets: [
      [/^\/ws\/term$/, ({ state, query, send, close }) => {
        const server = state.servers.find((x) => x.id === query.get('server'));
        if (!server || !server.up) {
          send(`\r\nCould not connect to ${server?.label || query.get('server')}: ${server?.error || 'unknown server'}\r\n`);
          close();
          return {};
        }
        let cwd = HOME, line = '', skipCrLf = false;
        const prompt = () => {
          const shown = cwd === HOME ? '~' : cwd.startsWith(HOME + '/') ? '~' + cwd.slice(HOME.length) : cwd;
          return `\x1b[1;32m${server.user}@${server.id}\x1b[0m:\x1b[1;34m${shown}\x1b[0m$ `;
        };
        send(`Welcome to ${server.id} (demo shell, Ubuntu 24.04.1 LTS)\r\nType "help" for available commands.\r\n\r\n${prompt()}`);
        return {
          message(raw) {
            let m;
            try { m = JSON.parse(raw); } catch { return; }
            if (m.t !== 'd' || typeof m.d !== 'string') return;
            const d = m.d;
            // Ignore ANSI escape sequences such as arrow keys from xterm/keybar.
            if (d.startsWith('\x1b')) return;
            for (const ch of d) {
              if (skipCrLf && ch === '\n') { skipCrLf = false; continue; }
              skipCrLf = false;
              if (ch === '\r' || ch === '\n') {
                skipCrLf = ch === '\r';
                send('\r\n');
                const res = runCommand(state, server, cwd, line);
                line = '';
                cwd = res.cwd;
                if (res.out) send(res.out);
                if (res.close) return close();
                send(prompt());
              } else if (ch === '\x7f' || ch === '\b') {
                if (line.length) { line = line.slice(0, -1); send('\b \b'); }
              } else if (ch === '\x03') {
                line = '';
                send(`^C\r\n${prompt()}`);
              } else if (ch === '\x0c') {
                send(`\x1b[2J\x1b[H${prompt()}${line}`);
              } else if (ch === '\x04' && !line) {
                send('logout\r\n');
                return close();
              } else if (ch >= ' ') {
                line += ch;
                send(ch);
              }
            }
          },
        };
      }],
    ],
  });
})();
