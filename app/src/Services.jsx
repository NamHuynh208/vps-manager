import { useCallback, useEffect, useState } from 'react';
import { X, LoaderCircle, Search } from 'lucide-react';
import { api, fmtBytes, fmtUptime } from './api.js';
import { Actions, Logs } from './Actions.jsx';

const FILTERS = [
  { id: 'apps', label: 'Apps', test: (s) => s.app || s.state === 'failed' }, // a failed system service must not hide
  { id: 'system', label: 'System', test: (s) => !s.app },
  { id: 'all', label: 'All', test: () => true },
];
const STATE_LABEL = { running: 'Running', starting: 'Starting', failed: 'Failed', stopped: 'Stopped', done: 'Completed', scheduled: 'On timer' };

// Everything running outside Docker: systemd services, and processes started by hand or by PM2.
export default function Services({ server }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [logsFor, setLogsFor] = useState(null);
  const [notice, setNotice] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('apps');

  const load = useCallback(async () => {
    try {
      setData(await api(`/api/servers/${server.id}/services`));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [server.id]);

  useEffect(() => {
    load();
    const t = setInterval(() => document.hidden || load(), 15000);
    return () => clearInterval(t);
  }, [load]);

  if (!server.up) return <div className="empty">This server is not answering over SSH, so its services can’t be listed.</div>;
  if (error && !data) return <div className="empty" role="alert">Couldn’t list services: {error} <button className="btn" onClick={load}>Try again</button></div>;
  if (!data) return <div className="empty"><LoaderCircle className="spin" size={18} aria-hidden /> Listing services…</div>;

  const urlOf = (name) => `/api/servers/${server.id}/services/${encodeURIComponent(name)}`;
  const items = [...data.services, ...data.processes.map((p) => ({ ...p, app: true, state: 'running', description: p.command }))];
  const needle = q.trim().toLowerCase();
  const test = FILTERS.find((f) => f.id === filter).test;
  const shown = items.filter((s) => test(s) && (!needle || `${s.name} ${s.description} ${s.ports.join(' ')}`.toLowerCase().includes(needle)));
  const groups = [
    ['Apps', 'systemd services you installed', shown.filter((s) => s.app && !s.pid)],
    ['Other processes', 'started by hand or by PM2, view only', shown.filter((s) => s.pid)],
    ['System', 'part of the OS, view only', shown.filter((s) => !s.app)],
  ].filter(([, , list]) => list.length);

  return (
    <div className="containers">
      {notice && (
        <p className={`notice ${notice.kind}`} role="status">
          {notice.text}
          <button className="icon-btn" aria-label="Dismiss" onClick={() => setNotice(null)}><X size={14} /></button>
        </p>
      )}
      <div className="toolbar">
        <label className="search">
          <Search size={16} aria-hidden />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name or port" aria-label="Filter services" />
        </label>
        <div className="segmented" role="group" aria-label="Show services">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label} <span className="count">{items.filter(f.test).length}</span>
            </button>
          ))}
        </div>
      </div>
      {!groups.length && <div className="empty">{needle ? 'No services match.' : `No apps outside Docker on ${server.label}.`}</div>}
      {groups.map(([title, hint, list]) => (
        <section key={title} className="group" aria-label={title}>
          <h2 className="group-head"><span>{title}</span><span className="group-count">{hint}</span></h2>
          <div className="table services" role="table">
            <div className="row head" role="row">
              <span role="columnheader">State</span>
              <span role="columnheader">Name</span>
              <span role="columnheader" className="hide-sm">Port</span>
              <span role="columnheader" className="hide-sm right">CPU</span>
              <span role="columnheader" className="hide-sm right">Memory</span>
              <span role="columnheader" className="right">{title === 'Other processes' ? 'Process' : 'Actions'}</span>
            </div>
            {list.map((s) => (
              <div key={s.pid || s.name} className={`row state-${s.state}`} role="row">
                <span role="cell" className="state">
                  <i aria-hidden />
                  <span>
                    {STATE_LABEL[s.state]}{s.uptime != null && <small className="hide-sm">{fmtUptime(s.uptime)}</small>}
                    {s.cpu != null && <small className="only-sm">{s.cpu}% · {fmtBytes(s.mem)}</small>}
                  </span>
                </span>
                <span role="cell" className="name" title={s.description}>{s.name}<small>{s.description}</small></span>
                <span role="cell" className="hide-sm mono ports" title={s.ports.join(', ')}>{s.ports.join(', ') || '–'}</span>
                <span role="cell" className="hide-sm right">{s.cpu == null ? '–' : `${s.cpu}%`}</span>
                <span role="cell" className="hide-sm right">{fmtBytes(s.mem)}</span>
                {s.pid
                  ? <span role="cell" className="actions pid">PID {s.pid} · {s.user}</span>
                  : <Actions url={urlOf(s.name)} name={s.name} running={['running', 'starting', 'done'].includes(s.state)} readOnly={!s.app}
                      onLogs={() => setLogsFor(s.name)} onDone={load} onNotice={setNotice} />}
              </div>
            ))}
          </div>
        </section>
      ))}
      {logsFor && <Logs url={urlOf(logsFor)} name={logsFor} onClose={() => setLogsFor(null)} />}
    </div>
  );
}
