// What runs on a server outside Docker: systemd services plus processes started by hand (or by PM2).
// Pure helpers like parse.js, tested by server/check.js.

// Sections are split by "@@name" lines. CPU use is the difference between two samples one second apart.
// Memory is the cgroup's anonymous memory: systemd's own MemoryCurrent also counts disk cache (gigabytes for containerd).
// shortcut: a packaged app (nginx...) that is both disabled and stopped is not listed, use list-unit-files (+0.5 s) if needed
import { IN_CONTAINER } from './parse.js';

// Container without systemd: every process, using as few commands as possible (see CONTAINER_STATS).
const CONTAINER_SERVICES = `
cd /proc; p=; for d in [0-9]*; do p="$p $d"; done
sample() {
  read -r t _ < uptime; printf '@@time%s\\n%s\\n@@stat%s\\n' $1 $t $1
  for d in $p; do { read -r l < $d/stat; } 2>/dev/null && echo "$l"; done
}
sample 1; sleep 1; sample 2
read -r q per < /sys/fs/cgroup/cpu.max; [ "$q" = max ] && q=$(($(nproc) * per))
printf '@@cores\\n%d.%02d\\n@@self\\n0::/\\n@@ps\\n' $((q / per)) $((q * 100 / per % 100))
p=\${p# }; ps -o pid=,user:32=,rss=,etimes=,args= -p "\${p// /,}"
echo @@ports; ss -tlnpH
`;

const HOST_SERVICES = `
u=$( { systemctl list-units --type=service --all --no-legend --plain | awk '{print $1}'; ls /etc/systemd/system; } |
  grep -E '^[A-Za-z0-9][A-Za-z0-9_.:-]*(@[A-Za-z0-9_.:-]+)?[.]service$' | sort -u)
p=$(grep -lE 'user[.]slice|/pm2-' /proc/[0-9]*/cgroup 2>/dev/null | cut -d/ -f3)
sample() {
  echo "@@time$1"; cut -d' ' -f1 /proc/uptime
  echo "@@cpu$1"; find /sys/fs/cgroup/system.slice -path '*.service/cpu.stat' -exec grep -H '^usage_usec' {} + 2>/dev/null
  echo "@@stat$1"; cat $(printf '/proc/%s/stat ' $p) 2>/dev/null
}
sample 1; sleep 1; sample 2
echo @@cores; nproc
echo @@mem; find /sys/fs/cgroup/system.slice -path '*.service/memory.stat' -exec grep -H '^anon ' {} + 2>/dev/null
echo @@units; systemctl show $u -p Id,Description,LoadState,ActiveState,SubState,FragmentPath,ActiveEnterTimestampMonotonic,TriggeredBy
echo @@ps; ps -o pid=,user:32=,rss=,etimes=,args= -p "$(echo $p | tr ' ' ,)"
echo @@self; cat /proc/self/cgroup
echo @@cgroups; grep -H '^0::' /proc/[0-9]*/cgroup 2>/dev/null
echo @@ports; sudo -n ss -tlnpH 2>/dev/null || ss -tlnpH
`;

export const SERVICES_CMD = `if ${IN_CONTAINER}; then ${CONTAINER_SERVICES}
else ${HOST_SERVICES}
fi`;

// Goes into a shell command; ".service" is always appended, so no other unit type can be named.
export const SERVICE_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.:@-]{0,200}$/;

// Only apps can be started/stopped from the web. Everything else is the OS: stopping the wrong one
// (ssh, tailscaled, network, fan control) would cut this app off or harm the machine.
const CORE_RE = /^(sshd?|tailscaled|docker|containerd|dbus|NetworkManager|networking|wpa_supplicant|mbpfan|systemd-.*|snap\..*)\.service$/;
const PACKAGED_APP_RE = /^(nginx|apache2|caddy|haproxy|postgresql|mysql|mariadb|mongod|redis|redis-server|memcached|rabbitmq-server|grafana-server|prometheus|php[\d.]*-fpm)(@.+)?\.service$/;
export const isApp = (id, path) => !CORE_RE.test(id) && (path.startsWith('/etc/systemd/system/') || PACKAGED_APP_RE.test(id));

export const parseProps = (text) => text.trim().split(/\n\n+/).filter(Boolean).map((block) =>
  Object.fromEntries(block.split('\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)])));

function stateOf(u) {
  if (u.ActiveState === 'failed') return 'failed';
  if (u.ActiveState === 'active' || u.ActiveState === 'reloading') return u.SubState === 'exited' ? 'done' : 'running';
  if (u.ActiveState === 'inactive') return /\.timer\b/.test(u.TriggeredBy || '') ? 'scheduled' : 'stopped';
  return 'starting'; // activating (includes waiting to auto-restart) or deactivating
}

// Session plumbing, not apps. A shell running a script ("bash bot.sh") is kept, an idle prompt is not.
const PLUMBING_RE = /^(sshd.*|systemd|\(sd-pam\)|dbus-daemon|dbus-broker.*|mpris-proxy|ssh-agent|gpg-agent|sftp-server|tmux: .*|screen|sudo|su|login|agetty|PM2 .*|tini|proot|(\/\.)?altare-sshd)$/;
const IDLE_SHELL_RE = /^-?(\/\S*\/)?(ba|z|da|fi)?sh( -[il]+| --login| \/entrypoint\.sh)*$/;

export function parseServices(text) {
  const sec = {};
  for (const part of text.split(/^@@/m).slice(1)) {
    const nl = part.indexOf('\n');
    sec[part.slice(0, nl)] = part.slice(nl + 1).trim();
  }
  const lines = (name) => (sec[name] || '').split('\n').filter(Boolean);
  const seconds = Number(sec.time2) - Number(sec.time1);
  // Share of the whole machine, so the numbers add up to the CPU figure in the header.
  const share = (cpuSeconds) => (cpuSeconds >= 0 && seconds > 0 ? Math.round((cpuSeconds / seconds / Number(sec.cores)) * 1000) / 10 : null);

  const cgroup = new Map(lines('cgroups').map((l) => {
    const [, pid, path] = l.match(/^\/proc\/(\d+)\/cgroup:0::(.*)$/);
    return [pid, path];
  }));
  const unitOf = (pid) => (cgroup.get(pid) || '').match(/^\/system\.slice\/(?:.*\/)?([^/]+\.service)(?:\/|$)/)?.[1];

  const ports = {}; // by unit id and by pid
  for (const l of lines('ports')) {
    const addr = l.trim().split(/\s+/)[3];
    const [, host, port] = addr.match(/^(.*):(\d+)$/) || [];
    if (!port || l.includes('"docker-proxy"')) continue; // published container ports
    const label = /^(127\.|\[::1\])/.test(host) ? `localhost:${port}` : port;
    for (const [, pid] of l.matchAll(/pid=(\d+)/g)) {
      for (const key of [unitOf(pid), pid]) if (key) (ports[key] ||= new Set()).add(label);
    }
  }
  const portsOf = (key) => [...(ports[key] || [])].sort((a, b) => a.match(/\d+$/) - b.match(/\d+$/));

  const perUnit = (name) => new Map(lines(name).map((l) => {
    const [, id, value] = l.match(/([^/]+)\/[a-z]+\.stat:\w+ (\d+)$/);
    return [id, Number(value)];
  }));
  const cpu1 = perUnit('cpu1'), cpu2 = perUnit('cpu2'), mem = perUnit('mem');
  const units = new Map(parseProps(sec.units || '').filter((u) => u.LoadState === 'loaded').map((u) => [u.Id, u])); // aliases share an Id
  const services = [...units.values()].filter((u) => !u.Id.startsWith('user@')).map((u) => {
    const state = stateOf(u);
    const live = state === 'running' || state === 'starting';
    return {
      name: u.Id.replace(/\.service$/, ''), description: u.Description, state, app: isApp(u.Id, u.FragmentPath),
      cpu: live ? share((cpu2.get(u.Id) - cpu1.get(u.Id)) / 1e6) : null,
      mem: live ? mem.get(u.Id) ?? null : null,
      uptime: state === 'running' ? Math.max(0, Math.floor(Number(sec.time2) - Number(u.ActiveEnterTimestampMonotonic) / 1e6)) : null,
      ports: portsOf(u.Id),
    };
  }).filter((s) => s.app || ['running', 'starting', 'failed'].includes(s.state))
    .sort((a, b) => (b.state === 'failed') - (a.state === 'failed') || a.name.localeCompare(b.name));

  const stat = (name) => new Map(lines(name).map((l) => {
    const end = l.lastIndexOf(')'); // the command name may itself contain spaces and brackets
    const f = l.slice(end + 2).split(' ');
    return [l.slice(0, l.indexOf(' ')), { comm: l.slice(l.indexOf('(') + 1, end), ticks: Number(f[11]) + Number(f[12]) }];
  }));
  const t1 = stat('stat1'), t2 = stat('stat2');
  const self = (sec.self || '').replace(/^0::/, '');
  const processes = lines('ps').flatMap((l) => {
    const [, pid, user, rss, age, command] = l.match(/^\s*(\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s+(.*)$/) || [];
    const now = t2.get(pid);
    // Under 10 s is this app's own polling or a one-off command.
    if (!now || Number(age) < 10 || (self !== '/' && cgroup.get(pid) === self) || PLUMBING_RE.test(now.comm) || IDLE_SHELL_RE.test(command)) return [];
    return [{
      pid: Number(pid), name: now.comm, user, command: command.slice(0, 300), uptime: Number(age), mem: Number(rss) * 1024,
      cpu: share((now.ticks - t1.get(pid)?.ticks) / 100), ports: portsOf(pid), // USER_HZ is 100 on Linux
    }];
  });
  return { services, processes };
}
