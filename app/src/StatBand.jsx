import { fmtBytes, fmtUptime, pct } from './api.js';

// Recent history for a headline number; samples come from the 10s server poll.
function History({ points, label }) {
  if (points.length < 2) return <span className="history empty-history">collecting history…</span>;
  const w = 160, h = 36, max = 100;
  const step = w / (points.length - 1);
  const xy = points.map((v, i) => [i * step, h - (Math.min(v, max) / max) * (h - 2) - 1]);
  const line = xy.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg className="history" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img"
      aria-label={`${label} over the last ${Math.round((points.length * 10) / 60)} minutes`}>
      <path d={`${line} L${w} ${h} L0 ${h} Z`} className="history-fill" />
      <path d={line} className="history-line" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

function Stat({ label, value, unit = '%', detail, level, children }) {
  return (
    <div className={`stat ${level || ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}<small>{unit}</small></span>
      <span className="stat-detail">{detail}</span>
      {children}
    </div>
  );
}

const lvl = (v) => (v >= 90 ? 'hot' : v >= 75 ? 'warm' : '');

export default function StatBand({ server: s, history = [] }) {
  const mem = pct(s.mem.used, s.mem.total), disk = pct(s.disk.used, s.disk.total);
  return (
    <div className="stat-band">
      <Stat label="CPU" value={Math.round(s.cpu)} detail={`${s.cores} cores`} level={lvl(s.cpu)}>
        <History points={history.map((p) => p.cpu)} label="CPU" />
      </Stat>
      <Stat label="Memory" value={mem} detail={`${fmtBytes(s.mem.used)} of ${fmtBytes(s.mem.total)}`} level={lvl(mem)}>
        <History points={history.map((p) => p.mem)} label="Memory" />
      </Stat>
      <Stat label="Disk" value={disk} detail={`${fmtBytes(s.disk.total - s.disk.used)} free of ${fmtBytes(s.disk.total)}`} level={lvl(disk)}>
        <span className="stat-bar"><span style={{ inlineSize: `${disk}%` }} /></span>
      </Stat>
      {s.load && <Stat label="Load" value={s.load[0].toFixed(2)} unit="" detail={`5m ${s.load[1].toFixed(2)} · 15m ${s.load[2].toFixed(2)}`}
        level={s.load[0] > s.cores ? 'warm' : ''} />}
      {s.temp != null && (
        <Stat label="Temp" value={Math.round(s.temp)} unit="°C" detail={s.fan ? `fan ${s.fan} rpm` : 'CPU package'}
          level={s.temp >= 85 ? 'hot' : s.temp >= 70 ? 'warm' : ''} />
      )}
      <Stat label="Uptime" value={fmtUptime(s.uptime)} unit="" detail="since last boot" />
    </div>
  );
}
