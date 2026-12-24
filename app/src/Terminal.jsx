import { useEffect, useRef, useState } from 'react';
import { Terminal as XTerm } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { Plug, LoaderCircle } from 'lucide-react';
import Files from './Files.jsx';

// Phone keyboards have no Esc/Tab/Ctrl/arrows; this bar sends them.
const KEYS = [
  ['Esc', '\x1b'], ['Tab', '\t'], ['Ctrl', 'ctrl'], ['↑', '\x1b[A'], ['↓', '\x1b[B'], ['←', '\x1b[D'], ['→', '\x1b[C'], ['|', '|'], ['~', '~'], ['/', '/'],
];

function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export default function Terminal({ server }) {
  const host = useRef();
  const ws = useRef();
  const ctrl = useRef(false);
  const [status, setStatus] = useState('connecting');
  const [ctrlOn, setCtrlOn] = useState(false);
  const [session, setSession] = useState(0);

  useEffect(() => {
    if (!server.up) return;
    const term = new XTerm({
      fontFamily: '"JetBrains Mono", ui-monospace, monospace',
      fontSize: matchMedia('(max-width: 720px)').matches ? 12 : 13,
      cursorBlink: true,
      theme: {
        background: cssVar('--term-bg'), foreground: cssVar('--term-fg'),
        cursor: cssVar('--signal'), selectionBackground: cssVar('--term-sel'),
      },
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.current);
    fit.fit();

    setStatus('connecting');
    const sock = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws/term?server=${server.id}`);
    ws.current = sock;
    const send = (m) => sock.readyState === 1 && sock.send(JSON.stringify(m));
    const resize = () => { fit.fit(); send({ t: 'r', c: term.cols, r: term.rows }); };

    sock.onopen = () => { setStatus('live'); resize(); term.focus(); };
    sock.onmessage = (e) => term.write(e.data);
    sock.onclose = () => setStatus('closed');
    term.onData((d) => {
      if (ctrl.current && d.length === 1) {
        d = String.fromCharCode(d.toUpperCase().charCodeAt(0) & 31);
        ctrl.current = false;
        setCtrlOn(false);
      }
      send({ t: 'd', d });
    });
    const ro = new ResizeObserver(resize);
    ro.observe(host.current);
    ws.current.term = term;

    return () => { ro.disconnect(); sock.close(); term.dispose(); };
  }, [server.id, server.up, session]);

  if (!server.up) return <div className="empty">This server is not answering over SSH, so a shell can’t be opened.</div>;

  const press = (v) => {
    if (v === 'ctrl') return setCtrlOn((ctrl.current = !ctrl.current));
    ws.current?.readyState === 1 && ws.current.send(JSON.stringify({ t: 'd', d: v }));
    ws.current?.term?.focus();
  };

  return (
    <div className={`terminal ${status}`}>
      <div className="term-bar">
        <span className="term-status" role="status">
          {status === 'connecting' && <><LoaderCircle className="spin" size={14} aria-hidden /> Connecting to {server.label}…</>}
          {status === 'live' && <><i className="live-dot" aria-hidden /> Live shell on {server.label}</>}
          {status === 'closed' && <>Session ended</>}
        </span>
        <span className="term-actions">
          {status === 'closed' && (
            <button className="btn" onClick={() => setSession((n) => n + 1)}><Plug size={15} aria-hidden /><span className="btn-text">Reconnect</span></button>
          )}
          <Files server={server} />
        </span>
      </div>
      <div className="term-host" ref={host} />
      <div className="keybar" aria-label="Extra keys">
        {KEYS.map(([label, v]) => (
          <button key={label} className={`key ${v === 'ctrl' && ctrlOn ? 'on' : ''}`} aria-pressed={v === 'ctrl' ? ctrlOn : undefined}
            onMouseDown={(e) => e.preventDefault()} onClick={() => press(v)}>{label}</button>
        ))}
      </div>
    </div>
  );
}
