import { useCallback, useEffect, useState } from 'react';
import { Boxes, Cog, SquareTerminal, RefreshCw } from 'lucide-react';
import { api, pct } from './api.js';
import Plate from './Plate.jsx';
import StatBand from './StatBand.jsx';
import Containers from './Containers.jsx';
import Services from './Services.jsx';
import Terminal from './Terminal.jsx';

const TABS = [
  { id: 'containers', label: 'Containers', Icon: Boxes, View: Containers },
  { id: 'services', label: 'Services', Icon: Cog, View: Services },
  { id: 'terminal', label: 'Terminal', Icon: SquareTerminal, View: Terminal },
];

// Deep link: #/<server>/<tab>
function readHash() {
  const [, server, tab] = location.hash.split('/');
  return { server: server || null, tab: TABS.some((t) => t.id === tab) ? tab : 'containers' };
}

export default function App() {
  const [servers, setServers] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [me, setMe] = useState(null);
  const [route, setRoute] = useState(readHash);

  const [history, setHistory] = useState({});

  const load = useCallback(async () => {
    try {
      const list = await api('/api/servers');
      setServers(list);
      // shortcut: history lives in the browser (last 60 polls ≈ 10 min); store server-side if longer history is needed
      setHistory((h) => Object.fromEntries(list.map((s) => [s.id, s.up
        ? [...(h[s.id] || []), { cpu: s.cpu, mem: pct(s.mem.used, s.mem.total) }].slice(-60)
        : h[s.id] || []])));
      setLoadError(null);
    } catch (e) {
      setLoadError(e.message);
    }
  }, []);

  useEffect(() => {
    api('/api/me').then((r) => setMe(r.user)).catch(() => {});
    load();
    const t = setInterval(() => document.hidden || load(), 10000);
    const onHash = () => setRoute(readHash());
    addEventListener('hashchange', onHash);
    return () => (clearInterval(t), removeEventListener('hashchange', onHash));
  }, [load]);

  const current = servers?.find((s) => s.id === route.server) || servers?.[0];
  const { View } = TABS.find((t) => t.id === route.tab);
  const go = (server, tab = route.tab) => (location.hash = `/${server}/${tab}`);

  return (
    <div className="shell">
      <aside className="rail" aria-label="Servers">
        <div className="rail-head">
          <div>
            <span className="wordmark">VPS manager</span>
            {servers && (
              <span className="fleet">
                {servers.filter((s) => s.up).length}/{servers.length} servers online
              </span>
            )}
          </div>
          <button className="icon-btn on-rail" onClick={load} aria-label="Refresh servers" title="Refresh">
            <RefreshCw size={16} />
          </button>
        </div>
        <nav className="plates">
          {servers === null && !loadError && [0, 1, 2].map((i) => <div key={i} className="plate skeleton" aria-hidden />)}
          {servers?.map((s) => (
            <Plate key={s.id} server={s} active={s.id === current?.id} onSelect={() => go(s.id)} />
          ))}
        </nav>
        {loadError && <p className="rail-error" role="alert">Can’t load servers: {loadError}</p>}
        {me && <p className="rail-foot">Signed in as {me}</p>}
      </aside>

      <main className="work">
        {current ? (
          <>
            <header className="work-head">
              <div>
                <h1>{current.label}</h1>
                <p className="meta">
                  <span className="mono">{current.host}</span>
                  <span>{current.port ? `${current.user}, SSH port ${current.port}` : `${current.user}@Tailscale`}</span>
                  {!current.up && <span className="bad">Unreachable: {current.error}</span>}
                </p>
              </div>
              {current.up && <StatBand server={current} history={history[current.id]} />}
              <div className="tabs" role="tablist" aria-label="Server views">
                {TABS.map(({ id, label, Icon }) => (
                  <button key={id} role="tab" aria-selected={route.tab === id} className="tab"
                    onClick={() => go(current.id, id)}>
                    <Icon size={16} aria-hidden /> {label}
                  </button>
                ))}
              </div>
            </header>
            <section className="work-body" role="tabpanel">
              <View key={current.id} server={current} />
            </section>
          </>
        ) : (
          <div className="empty">{loadError ? 'No server data yet.' : 'Loading servers…'}</div>
        )}
      </main>
    </div>
  );
}
