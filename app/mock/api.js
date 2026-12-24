// Dev-only fixtures (`npm run dev:mock`) so the UI can be reviewed without SSH or auth. Never bundled.
const GB = 1024 ** 3;
const servers = [
  { id: 'web-1', label: 'web-1', host: '192.0.2.10', user: 'ubuntu', up: true, cpu: 12.4, cores: 2, load: [0.31, 0.27, 0.22], uptime: 1036800, mem: { total: 14 * GB, used: 3.1 * GB }, disk: { total: 48 * GB, used: 7.2 * GB } },
  { id: 'web-2', label: 'web-2', host: '192.0.2.24', user: 'ubuntu', up: true, cpu: 41.8, cores: 2, load: [0.92, 0.71, 0.64], uptime: 777600, temp: 57.3, fan: 5729, mem: { total: 8.7 * GB, used: 4.6 * GB }, disk: { total: 48 * GB, used: 37.4 * GB } },
  { id: 'home-lab', label: 'home-lab', host: '192.0.2.40', user: 'admin', up: false, error: 'Timed out while waiting for handshake' },
];
const c = (name, image, project, state = 'running', status = 'Up 9 days') => ({ id: name, name, image, project, state, status, ports: '' });
const containers = {
  'web-1': [
    c('hub-portainer-1', 'portainer/portainer-ce:lts', 'hub'), c('hub-beszel-1', 'henrygd/beszel:latest', 'hub'),
    c('hub-cloudflared-1', 'cloudflare/cloudflared:latest', 'hub'),
    c('chat-bot-1', 'chat-bot', 'chat'), c('chat-synapse-1', 'matrixdotorg/synapse:v1.141.0', 'chat'),
    c('chat-bridge-1', 'dock.mau.dev/mautrix/meta:v26.11', 'chat', 'restarting', 'Restarting (1) 12 seconds ago'),
    c('llm-proxy', 'ghcr.io/example/llm-proxy:latest', null), c('cloudflared-llm-proxy', 'cloudflare/cloudflared:latest', null),
  ],
  'web-2': [
    c('sitework-web-1', 'sitework-web', 'sitework', 'running', 'Up 6 days (healthy)'), c('sitework-ocr-service-1', 'sitework-ocr-service', 'sitework', 'running', 'Up 6 days (healthy)'),
    c('sitework-caddy-1', 'caddy:2-alpine', 'sitework'), c('sitework-postgres-1', 'postgres:16-alpine', 'sitework', 'running', 'Up 3 hours (healthy)'),
    c('agent-beszel-agent-1', 'henrygd/beszel-agent:latest', 'agent'), c('agent-portainer-agent-1', 'portainer/agent:lts', 'agent', 'exited', 'Exited (0) 2 hours ago'),
  ],
};
const svc = (name, description, o = {}) => ({ name, description, state: 'running', app: true, cpu: 0.1, mem: 17 * 1024 ** 2, uptime: 112143, ports: [], ...o });
const idle = { cpu: null, mem: null, uptime: null };
const services = {
  'web-1': {
    services: [
      svc('multipathd', 'Device-Mapper Multipath Device Controller', { app: false, state: 'failed', ...idle }),
      svc('chat', 'Chat Compose stack', { state: 'done', ...idle }), svc('cloudflared-update', 'Update cloudflared', { state: 'scheduled', ...idle }),
      svc('keepalive', 'Adaptive CPU and memory load', { cpu: 19.7, mem: 2057 * 1024 ** 2 }), svc('old-bot', 'Old bot', { state: 'stopped', ...idle }),
      svc('trip-split', 'Trip expense splitter', { ports: ['localhost:8090'] }), svc('ssh', 'OpenBSD Secure Shell server', { app: false, ports: ['22'] }),
      svc('snap.oracle-cloud-agent.oracle-cloud-agent', 'Service for snap application oracle-cloud-agent.oracle-cloud-agent', { app: false }),
    ],
    processes: [{ pid: 4121, name: 'node', user: 'ubuntu', command: 'node /home/ubuntu/demo/server.js --port 3000', uptime: 5400, cpu: 1.2, mem: 88 * 1024 ** 2, ports: ['3000'] }],
  },
  'web-2': { services: [], processes: [] },
};
const logs = Array.from({ length: 60 }, (_, i) => `2026-11-29T06:${String(i).padStart(2, '0')}:12.481Z ${i % 9 === 0 ? 'WARN' : 'INFO'} request handled path=/api/health status=200 duration=${(i * 7) % 90}ms`).join('\n');

export default function mockApi() {
  return {
    name: 'mock-api',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url.startsWith('/api/')) return next();
        const json = (d, code = 200) => { res.statusCode = code; res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(d)); };
        const m = req.url.match(/^\/api\/servers\/([^/]+)\/(containers|services)(?:\/([^/]+)\/(\w+))?/);
        if (req.url === '/api/me') return json({ user: 'owner@example.com' });
        if (req.url === '/api/servers') return setTimeout(() => json(servers.map((s) => (s.up ? { ...s, cpu: Math.max(1, s.cpu + (Math.random() - 0.5) * 12) } : s))), 400);
        if (m && !m[3]) return setTimeout(() => json({ containers, services }[m[2]][m[1]] || []), 300);
        if (m && m[4] === 'logs') return res.end(logs);
        if (m) return setTimeout(() => json({ ok: true }), 900);
        json({ error: 'not found' }, 404);
      });
    },
  };
}
