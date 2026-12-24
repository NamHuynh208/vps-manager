import { useCallback, useEffect, useState } from 'react';
import { X, LoaderCircle, Search } from 'lucide-react';
import { api } from './api.js';
import { Actions, Logs } from './Actions.jsx';

const FILTERS = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'running', label: 'Running', test: (c) => c.state === 'running' },
  { id: 'stopped', label: 'Stopped', test: (c) => c.state !== 'running' },
];
// docker ps status ends with "(healthy)", "(unhealthy)" or "(health: starting)" when a healthcheck exists
const HEALTH_RE = /\s*\((healthy|unhealthy|health: starting)\)\s*$/;

const STATE_LABEL = { running: 'Running', exited: 'Exited', restarting: 'Restarting', paused: 'Paused', created: 'Created', dead: 'Dead' };

export default function Containers({ server }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState(null);
  const [logsFor, setLogsFor] = useState(null);
  const [notice, setNotice] = useState(null);
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState('all');

  const load = useCallback(async () => {
    try {
      setList(await api(`/api/servers/${server.id}/containers`));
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

  if (!server.up) return <div className="empty">This server is not answering over SSH, so its containers can’t be listed.</div>;
  if (error && !list) return <div className="empty" role="alert">Couldn’t list containers: {error} <button className="btn" onClick={load}>Try again</button></div>;
  if (!list) return <div className="empty"><LoaderCircle className="spin" size={18} aria-hidden /> Listing containers…</div>;
  if (!list.length) return <div className="empty">No containers on {server.label}.</div>;

  const urlOf = (c) => `/api/servers/${server.id}/containers/${encodeURIComponent(c.name)}`;
  const needle = q.trim().toLowerCase();
  const test = FILTERS.find((f) => f.id === filter).test;
  const shown = list.filter((c) => test(c) && (!needle || `${c.name} ${c.image} ${c.project || ''}`.toLowerCase().includes(needle)));
  const groups = Object.entries(
    shown.reduce((acc, c) => ((acc[c.project || 'Standalone'] ||= []).push(c), acc), {}),
  ).sort(([a], [b]) => (a === 'Standalone') - (b === 'Standalone') || a.localeCompare(b));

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
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, image or project"
            aria-label="Filter containers" />
        </label>
        <div className="segmented" role="group" aria-label="Show containers">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label} <span className="count">{list.filter(f.test).length}</span>
            </button>
          ))}
        </div>
      </div>
      {!groups.length && <div className="empty">No containers match.</div>}
      {groups.map(([project, items]) => {
        const all = list.filter((c) => (c.project || 'Standalone') === project);
        const running = all.filter((c) => c.state === 'running').length;
        return (
          <section key={project} className="group" aria-label={`Project ${project}`}>
            <h2 className="group-head">
              <span>{project}</span>
              <span className={`ratio ${running < all.length ? 'warn' : ''}`} aria-hidden>
                <span style={{ inlineSize: `${(running / all.length) * 100}%` }} />
              </span>
              <span className={`group-count ${running < all.length ? 'warn' : ''}`}>{running}/{all.length} running</span>
            </h2>
            <div className="table" role="table">
              <div className="row head" role="row">
                <span role="columnheader">State</span>
                <span role="columnheader">Name</span>
                <span role="columnheader" className="hide-sm">Image</span>
                <span role="columnheader" className="hide-sm">Status</span>
                <span role="columnheader" className="right">Actions</span>
              </div>
              {items.map((c) => (
                <Row key={c.id} c={c} url={urlOf(c)} onLogs={() => setLogsFor(c)} onDone={load} onNotice={setNotice} />
              ))}
            </div>
          </section>
        );
      })}
      {logsFor && <Logs url={urlOf(logsFor)} name={logsFor.name} onClose={() => setLogsFor(null)} />}
    </div>
  );
}

function Row({ c, url, onLogs, onDone, onNotice }) {
  const health = c.status.match(HEALTH_RE)?.[1];
  const prefix = c.project && c.name.startsWith(`${c.project}-`) ? `${c.project}-` : '';
  const running = c.state === 'running' || c.state === 'restarting' || c.state === 'paused';
  return (
    <div className={`row state-${c.state}`} role="row">
      <span role="cell" className="state"><i aria-hidden />{STATE_LABEL[c.state] || c.state}</span>
      <span role="cell" className="name" title={c.name}>
        {prefix && <span className="prefix">{prefix}</span>}{c.name.slice(prefix.length)}
        {health && <span className={`health ${health.replace('health: ', '')}`}>{health.replace('health: ', '')}</span>}
      </span>
      <span role="cell" className="image hide-sm mono" title={c.image}>{c.image}</span>
      <span role="cell" className="status hide-sm">{c.status.replace(HEALTH_RE, '')}</span>
      <Actions url={url} name={c.name} running={running} onLogs={onLogs} onDone={onDone} onNotice={onNotice} />
    </div>
  );
}
