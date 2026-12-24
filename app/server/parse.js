// Pure helpers, kept separate so server/check.js can test them without SSH.

// True only in a container with a memory limit (Altare sandbox): a real host has no memory.max at the cgroup root.
export const IN_CONTAINER = '{ read -r lim < /sys/fs/cgroup/memory.max; } 2>/dev/null && [ "$lim" != max ]';

// A container's /proc shows its host's totals, so print the cgroup limits in the same line format as HOST_STATS.
// bash builtins only: the sandbox runs under proot, where every process started costs ~100 ms of CPU.
// CPU is the average since the previous poll (kept in a file), so this command does not mostly measure itself.
// Disk use is a du refreshed in the background at most once an hour.
const CONTAINER_STATS = String.raw`
f=/tmp/.vps-manager; now=${'$'}{EPOCHREALTIME//[!0-9]/}
read -r q per < /sys/fs/cgroup/cpu.max; [ "$q" = max ] && q=$(($(nproc) * per))
while read -r k v; do [ $k = usage_usec ] && used=$v; done < /sys/fs/cgroup/cpu.stat
while read -r k v; do [ $k = inactive_file ] && cache=$v; done < /sys/fs/cgroup/memory.stat
read -r mem < /sys/fs/cgroup/memory.current; read -r up _ < /proc/uptime; read -ra p1 < /proc/1/stat
while IFS= read -r -d '' v; do case $v in SERVER_DISK=*) disk=${'$'}{v#*=};; esac; done < /proc/1/environ
prev='0 0 0 0 0'; duAt=0; du=0
{ read -r prev < $f-cpu; read -r duAt du < $f-du; } 2>/dev/null
cur="$used 0 0 $((now / 1000 * (q / 1000) / (per / 1000) * 1000 - used)) 0"; echo "$cur" > $f-cpu
if [ $((now / 1000000 - duAt)) -gt 3600 ]; then
  echo "$((now / 1000000)) $du" > $f-du
  setsid bash -c "d=\$(du -sxB1 / 2>/dev/null); echo $((now / 1000000)) \${d%%[!0-9]*} > $f-du" >/dev/null 2>&1 </dev/null &
fi
echo "cpu $prev"; echo "cpu $cur"; printf '%d.%02d\n' $((q / per)) $((q * 100 / per % 100)); echo '- - -'
echo $((${'$'}{up%.*} - p1[21] / 100)); echo "$lim $((lim - mem + cache))"; echo "$((disk * 1048576)) $du"; echo '- -'
`;

const HOST_STATS = [
  'head -1 /proc/stat', 'sleep 0.5', 'head -1 /proc/stat',
  'nproc', 'cat /proc/loadavg', 'cat /proc/uptime',
  "free -b | awk 'NR==2{print $2, $7}'",
  "df -B1 / | awk 'NR==2{print $2, $3}'",
  // CPU package temperature (else hottest thermal zone, '-' on VMs without sensors) and Apple SMC fan rpm.
  't=-; m=0; for z in /sys/class/thermal/thermal_zone*; do [ -r $z/temp ] || continue; v=$(cat $z/temp); '
    + '[ "$(cat $z/type)" = x86_pkg_temp ] && { t=$v; break; }; [ "$v" -gt "$m" ] && m=$v t=$v; done; '
    + 'echo "$t $(cat /sys/devices/platform/applesmc.768/fan1_input 2>/dev/null || echo -)"',
].join('; ');

export const STATS_CMD = `if ${IN_CONTAINER}; then ${CONTAINER_STATS}
else ${HOST_STATS}; fi`;

export function parseStats(text) {
  const l = text.trim().split('\n');
  const cpu = (line) => line.trim().split(/\s+/).slice(1).map(Number);
  const a = cpu(l[0]), b = cpu(l[1]);
  const idle = (b[3] + b[4]) - (a[3] + a[4]);
  const total = b.reduce((s, v) => s + v, 0) - a.reduce((s, v) => s + v, 0);
  const [memTotal, memAvail] = l[5].split(' ').map(Number);
  const [diskTotal, diskUsed] = l[6].split(' ').map(Number);
  const [temp, fan] = (l[7] || '- -').trim().split(/\s+/);
  return {
    cpu: total > 0 ? Math.min(100, Math.round((1 - idle / total) * 1000) / 10) : 0,
    cores: Number(l[2]),
    load: l[3].startsWith('-') ? null : l[3].split(' ').slice(0, 3).map(Number), // null: only the host's load is visible
    uptime: Math.floor(Number(l[4].trim().split(' ')[0])),
    mem: { total: memTotal, used: memTotal - memAvail },
    disk: { total: diskTotal, used: diskUsed },
    temp: temp && temp !== '-' ? Math.round(Number(temp) / 100) / 10 : null, // millidegrees -> °C
    fan: fan && fan !== '-' ? Number(fan) : null,
  };
}

export const PS_CMD = "command -v docker >/dev/null || exit 0; docker ps -a --format '{{json .}}'";

export function parseContainers(text) {
  return text.trim().split('\n').filter(Boolean).map((line) => {
    const c = JSON.parse(line);
    return {
      id: c.ID, name: c.Names, image: c.Image, state: c.State, status: c.Status,
      ports: c.Ports, project: (c.Labels.match(/com\.docker\.compose\.project=([^,]+)/) || [])[1] || null,
    };
  });
}

// File transfer paths. SFTP resolves relative paths from the login home, so "~" and "~/x" map onto that.
export function remotePath(p = '') {
  p = String(p).trim();
  if (p.includes('\0')) throw new Error('bad path');
  if (p === '' || p === '~' || p === '~/') return '.';
  return p.startsWith('~/') ? p.slice(2) : p;
}
export const joinPath = (dir, name) => (dir === '.' ? name : `${dir.replace(/\/+$/, '')}/${name}`);
// A plain file name: no slash, not "." or "..".
export const FILE_NAME_RE = /^(?!\.{1,2}$)[^/\0]{1,255}$/;
export const CHUNK_MAX = 64 * 1024 * 1024; // Cloudflare caps request bodies at 100 MB, the client sends 20 MB

// Container names/ids go into a shell command, so only allow docker's own charset.
export const CONTAINER_RE = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
export const ACTIONS = new Set(['start', 'stop', 'restart']);

// The Access cookie also travels with requests from sibling subdomains, so a browser request must come from our own page.
export function sameOrigin({ origin, host }) {
  if (!origin) return true; // same-origin GETs and non-browser clients send none
  try {
    return new URL(origin).host === host;
  } catch {
    return false; // "null" from sandboxed pages
  }
}
