import { fmtBytes, pct } from './api.js';

function Meter({ label, value, detail }) {
  const level = value >= 90 ? 'hot' : value >= 75 ? 'warm' : '';
  return (
    <div className="meter">
      <span className="meter-label">{label}</span>
      <span className={`meter-bar ${level}`} role="meter" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={`${label} ${value}%`}>
        <span style={{ inlineSize: `${Math.min(value, 100)}%` }} />
      </span>
      <span className="meter-value" title={detail}>{value}%</span>
    </div>
  );
}

// A server rendered as its enamel address plate: name in signage caps, Tailscale IP as the house number.
export default function Plate({ server: s, active, onSelect }) {
  const [a, b, c, d] = s.host.split('.');
  return (
    <button className={`plate ${s.up ? '' : 'down'} ${active ? 'active' : ''}`} onClick={onSelect}
      aria-current={active ? 'page' : undefined}>
      <span className="plate-rim">
        <span className="plate-top">
          <span className="plate-name">{s.label}</span>
          <span className={`plate-state ${s.up ? 'ok' : 'bad'}`}>{s.up ? 'Online' : 'Down'}{s.up && s.temp != null ? ` · ${Math.round(s.temp)}°C` : ''}</span>
        </span>
        <span className="plate-number" aria-label={`IP ${s.host}`}>
          <span className="dim">{a}.{b}.</span>{c}.{d}
        </span>
        {s.up ? (
          <span className="meters">
            <Meter label="CPU" value={Math.round(s.cpu)} detail={`${s.cores} cores`} />
            <Meter label="RAM" value={pct(s.mem.used, s.mem.total)} detail={`${fmtBytes(s.mem.used)} / ${fmtBytes(s.mem.total)}`} />
            <Meter label="Disk" value={pct(s.disk.used, s.disk.total)} detail={`${fmtBytes(s.disk.used)} / ${fmtBytes(s.disk.total)}`} />
          </span>
        ) : (
          <span className="plate-error">No SSH response</span>
        )}
      </span>
    </button>
  );
}
