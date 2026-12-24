import { useCallback, useEffect, useRef, useState } from 'react';
import { Play, Square, RotateCw, ScrollText, X, LoaderCircle } from 'lucide-react';
import { api } from './api.js';

// Logs / Restart / Stop / Start buttons for one container or service. `url` is its API path.
export function Actions({ url, name, running, readOnly, onLogs, onDone, onNotice }) {
  const [busy, setBusy] = useState(null);
  const [confirming, setConfirming] = useState(null);
  const timer = useRef();

  async function run(action) {
    // Stop and restart interrupt a live service: first press arms, second press within 4s runs.
    if (action !== 'start' && confirming !== action) {
      setConfirming(action);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setConfirming(null), 4000);
      return;
    }
    clearTimeout(timer.current);
    setConfirming(null);
    setBusy(action);
    try {
      await api(`${url}/${action}`, { method: 'POST' });
      onNotice({ kind: 'ok', text: `${name}: ${action} done.` });
      await onDone();
    } catch (e) {
      onNotice({ kind: 'bad', text: `${name}: ${action} failed. ${e.message}` });
    } finally {
      setBusy(null);
    }
  }

  const actionBtn = (action, Icon, label) => (
    <button className={`btn ${confirming === action ? 'arm' : ''}`} disabled={!!busy} onClick={() => run(action)}
      aria-label={confirming === action ? `Confirm ${label.toLowerCase()} ${name}` : `${label} ${name}`}>
      {busy === action ? <LoaderCircle className="spin" size={15} aria-hidden /> : <Icon size={15} aria-hidden />}
      <span className="btn-text">{confirming === action ? `Confirm ${label.toLowerCase()}` : label}</span>
    </button>
  );

  return (
    <span role="cell" className="actions">
      <button className="btn" onClick={onLogs} aria-label={`Logs for ${name}`}>
        <ScrollText size={15} aria-hidden /><span className="btn-text">Logs</span>
      </button>
      {!readOnly && (running ? <>{actionBtn('restart', RotateCw, 'Restart')}{actionBtn('stop', Square, 'Stop')}</> : actionBtn('start', Play, 'Start'))}
    </span>
  );
}

export function Logs({ url, name, onClose }) {
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  const [tail, setTail] = useState(300);
  const pre = useRef();
  const dialog = useRef();

  const load = useCallback(async () => {
    setError(null);
    try {
      setText(await api(`${url}/logs?tail=${tail}`));
    } catch (e) {
      setError(e.message);
    }
  }, [url, tail]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { dialog.current.showModal(); }, []);
  useEffect(() => { if (pre.current) pre.current.scrollTop = pre.current.scrollHeight; }, [text]);

  return (
    <dialog ref={dialog} className="logs" onClose={onClose} aria-label={`Logs for ${name}`}>
      <header className="logs-head">
        <h3><span className="mono">{name}</span></h3>
        <label className="tail">Last
          <select value={tail} onChange={(e) => setTail(Number(e.target.value))}>
            {[100, 300, 1000, 5000].map((n) => <option key={n} value={n}>{n}</option>)}
          </select> lines
        </label>
        <button className="btn" onClick={load}><RotateCw size={15} aria-hidden /><span className="btn-text">Reload</span></button>
        <button className="icon-btn" onClick={() => dialog.current.close()} aria-label="Close logs"><X size={18} /></button>
      </header>
      {error ? <p className="empty" role="alert">Couldn’t read logs: {error}</p>
        : text === null ? <p className="empty"><LoaderCircle className="spin" size={18} aria-hidden /> Reading logs…</p>
        : <pre ref={pre} className="logs-body" tabIndex={0}>{text || 'No log output.'}</pre>}
    </dialog>
  );
}
