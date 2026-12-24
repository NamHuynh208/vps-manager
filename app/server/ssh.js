import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from 'ssh2';

const KEY = readFileSync(process.env.SSH_KEY_PATH || '/run/secrets/ssh_key');
export const SERVERS = JSON.parse(readFileSync(process.env.SERVERS_PATH || '/config/servers.json', 'utf8'));

export function findServer(id) {
  return SERVERS.find((s) => s.id === id);
}

export function connect(server) {
  return new Promise((resolve, reject) => {
    const conn = new Client();
    conn
      .on('ready', () => resolve(conn))
      .on('error', reject)
      .connect({ host: server.host, port: server.port || 22, username: server.user, privateKey: KEY, readyTimeout: 8000,
        // Servers reached over the internet instead of Tailscale must pin "hostKey" (the SHA256:... from ssh-keygen -lf).
        hostVerifier: (key) => !server.hostKey || server.hostKey === `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}` });
  });
}

// Runs fn(sftp) on a fresh connection and closes it afterwards.
export async function withSftp(server, fn) {
  const conn = await connect(server);
  try {
    const sftp = await new Promise((resolve, reject) => conn.sftp((err, s) => (err ? reject(err) : resolve(s))));
    return await fn(sftp);
  } finally {
    conn.end();
  }
}

// shortcut: one SSH connection per request (~300ms), add pooling if the UI feels slow
export async function exec(server, command, { timeoutMs = 15000 } = {}) {
  const conn = await connect(server);
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SSH command timed out')), timeoutMs);
      conn.exec(command, (err, stream) => {
        if (err) return clearTimeout(timer), reject(err);
        let out = '', errOut = '';
        stream
          .on('data', (d) => (out += d))
          .on('close', (code) => {
            clearTimeout(timer);
            code === 0 ? resolve(out) : reject(new Error(errOut.trim() || `exit ${code}`));
          });
        stream.stderr.on('data', (d) => (errOut += d));
      });
    });
  } finally {
    conn.end();
  }
}
