import assert from 'node:assert/strict';
import { parseStats, parseContainers, CONTAINER_RE, ACTIONS, sameOrigin, remotePath, joinPath, FILE_NAME_RE } from './parse.js';
import { parseServices, SERVICE_RE, isApp } from './services.js';

const s = parseStats(`cpu  100 0 100 700 100 0 0 0 0 0
cpu  150 0 150 750 150 0 0 0 0 0
4
0.50 0.40 0.30 1/200 999
3600.5 100.0
1000 400
2000 500`);
assert.equal(s.cpu, 50);
assert.equal(s.cores, 4);
assert.deepEqual(s.load, [0.5, 0.4, 0.3]);
assert.equal(s.uptime, 3600);
assert.deepEqual(s.mem, { total: 1000, used: 600 });
assert.deepEqual(s.disk, { total: 2000, used: 500 });
assert.equal(s.temp, null); // no sensor line (old output / VM)
const base = `cpu  1 0 1 7 1 0 0 0 0 0
cpu  2 0 2 8 2 0 0 0 0 0
2
0 0 0 1/2 3
10 1
1000 400
2000 500`;
const t = parseStats(`${base}
57250 5729`);
assert.equal(t.temp, 57.3);
assert.equal(t.fan, 5729);
const v = parseStats(`${base}
- -`);
assert.equal(v.temp, null);
assert.equal(v.fan, null);

const box = parseStats(`cpu 1000 0 0 9000 0
cpu 1300 0 0 9700 0
1.25
- - -
   3600
1000 400
2000 500
- -`);
assert.deepEqual([box.cpu, box.cores, box.load, box.uptime], [30, 1.25, null, 3600]);

const c = parseContainers('{"ID":"abc","Names":"web-1","Image":"nginx","State":"running","Status":"Up 2h","Ports":"","Labels":"a=b,com.docker.compose.project=shop"}\n');
assert.equal(c[0].project, 'shop');
assert.equal(c[0].state, 'running');

assert.equal(remotePath(''), '.');
assert.equal(remotePath(' ~ '), '.');
assert.equal(remotePath('~/up/x'), 'up/x');
assert.equal(remotePath('/var/log'), '/var/log');
assert.throws(() => remotePath('a\0b'));
assert.equal(joinPath('.', 'f.txt'), 'f.txt');
assert.equal(joinPath('/', 'f.txt'), '/f.txt');
assert.equal(joinPath('/tmp/', 'f.txt'), '/tmp/f.txt');
for (const bad of ['', '.', '..', 'a/b', 'x'.repeat(256), 'a\0']) assert.ok(!FILE_NAME_RE.test(bad), bad);
for (const ok of ['report.pdf', '.env', 'ảnh chụp (1).png', '...']) assert.ok(FILE_NAME_RE.test(ok), ok);

for (const bad of ['a;rm -rf /', '$(id)', 'a b', '-v', '', 'x'.repeat(200)]) assert.ok(!CONTAINER_RE.test(bad), bad);
for (const ok of ['uscc-trial-db-1', 'abc123', 'hub_beszel.1']) assert.ok(CONTAINER_RE.test(ok), ok);
assert.ok(!ACTIONS.has('rm'));

const unit = (id, path, active, sub, extra = '') => `Id=${id}.service
Description=${id} = demo
LoadState=loaded
ActiveState=${active}
SubState=${sub}
FragmentPath=${path}/${id}.service
ActiveEnterTimestampMonotonic=40000000
TriggeredBy=${extra}`;
const ETC = '/etc/systemd/system', LIB = '/usr/lib/systemd/system';
const sv = parseServices(`@@time1
100.0
@@cpu1
/sys/fs/cgroup/system.slice/web.service/cpu.stat:usage_usec 1000000
@@stat1
50 (my (bot) x) S 1 1 1 0 -1 0 0 0 0 0 100 0 0 0
@@time2
101.0
@@cpu2
/sys/fs/cgroup/system.slice/web.service/cpu.stat:usage_usec 2000000
@@stat2
50 (my (bot) x) S 1 1 1 0 -1 0 0 0 0 0 130 20 0 0
51 (bash) S 1 1 1 0 -1 0 0 0 0 0 1 1 0 0
52 (sleep) S 1 1 1 0 -1 0 0 0 0 0 1 1 0 0
53 (node) S 1 1 1 0 -1 0 0 0 0 0 1 1 0 0
@@cores
2
@@mem
/sys/fs/cgroup/system.slice/web.service/memory.stat:anon 1024
@@units
${[unit('web', ETC, 'active', 'running'), unit('web', ETC, 'active', 'running'), unit('old', ETC, 'inactive', 'dead'), unit('job', ETC, 'inactive', 'dead', 'job.timer'),
    unit('stack', ETC, 'active', 'exited'), unit('cron', LIB, 'active', 'running'), unit('idle', LIB, 'inactive', 'dead'), unit('broken', LIB, 'failed', 'failed')].join('\n\n')}
@@ps
     50 ubuntu  2048  500 python bot.py --x
     51 ubuntu  2048  500 -bash
     52 ubuntu  2048  500 sleep 1
     53 ubuntu  2048  2 node quick.js
@@self
0::/user.slice/me.scope
@@cgroups
/proc/7/cgroup:0::/system.slice/web.service
/proc/50/cgroup:0::/user.slice/a.scope
/proc/52/cgroup:0::/user.slice/me.scope
@@ports
LISTEN 0 5 127.0.0.1:8090 0.0.0.0:* users:(("python3",pid=7,fd=3))
LISTEN 0 5 0.0.0.0:80 0.0.0.0:* users:(("python3",pid=7,fd=4))
LISTEN 0 5 [::]:80 [::]:* users:(("python3",pid=7,fd=5))
LISTEN 0 5 *:9000 *:* users:(("my",pid=50,fd=5))
LISTEN 0 5 0.0.0.0:443 0.0.0.0:* users:(("docker-proxy",pid=7,fd=7))
`);
assert.deepEqual(sv.services.map((x) => [x.name, x.state, x.app]), [
  ['broken', 'failed', false], ['cron', 'running', false], ['job', 'scheduled', true], ['old', 'stopped', true], ['stack', 'done', true], ['web', 'running', true],
]);
assert.deepEqual(sv.services.at(-1), { name: 'web', description: 'web = demo', state: 'running', app: true, cpu: 50, mem: 1024, uptime: 61, ports: ['80', 'localhost:8090'] });
assert.deepEqual(sv.processes, [{ pid: 50, name: 'my (bot) x', user: 'ubuntu', command: 'python bot.py --x', uptime: 500, mem: 2048 * 1024, cpu: 25, ports: ['9000'] }]);

for (const id of ['ssh', 'sshd', 'tailscaled', 'docker', 'systemd-networkd', 'snap.x']) assert.ok(!isApp(`${id}.service`, `${ETC}/${id}.service`), id);
assert.ok(isApp('nginx.service', `${LIB}/nginx.service`));
assert.ok(!isApp('cron.service', `${LIB}/cron.service`));
assert.ok(!isApp('ghost.service', '')); // unknown unit
for (const bad of ["a';id;'", 'a b', '-H', '', 'a/b', '$(id)']) assert.ok(!SERVICE_RE.test(bad), bad);
for (const ok of ['postgresql@16-main', 'cloudflared-blog', 'user.x']) assert.ok(SERVICE_RE.test(ok), ok);

const host = 'ssh.example.com';
assert.ok(sameOrigin({ host }));
assert.ok(sameOrigin({ host, origin: 'https://ssh.example.com' }));
for (const origin of ['https://blog.example.com', 'https://ssh.example.com.evil.test', 'null']) assert.ok(!sameOrigin({ host, origin }), origin);

console.log('check ok');
