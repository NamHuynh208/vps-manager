import { useEffect, useRef, useState } from 'react';
import { Upload, Download, X, Check, LoaderCircle, TriangleAlert } from 'lucide-react';
import { api, fmtBytes } from './api.js';

const CHUNK = 20 * 1024 * 1024; // Cloudflare rejects request bodies over 100 MB, so big files go up in pieces

function postChunk(url, blob, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.upload.onprogress = (e) => onProgress(e.loaded);
    xhr.onload = () => {
      if (xhr.status === 200) return resolve();
      let msg = `HTTP ${xhr.status}`;
      try { msg = JSON.parse(xhr.responseText).error || msg; } catch { /* not JSON */ }
      reject(new Error(msg));
    };
    xhr.onerror = () => reject(new Error('network error'));
    xhr.send(blob);
  });
}

async function uploadFile(serverId, dir, file, onProgress) {
  let offset = 0;
  do { // runs once for an empty file, so it is still created
    const blob = file.slice(offset, offset + CHUNK);
    const q = new URLSearchParams({ dir, name: file.name, offset });
    await postChunk(`/api/servers/${serverId}/upload?${q}`, blob, (n) => onProgress(offset + n));
    offset += blob.size;
  } while (offset < file.size);
}

function useDialog(open) {
  const ref = useRef();
  useEffect(() => { if (open) ref.current?.showModal(); }, [open]);
  return ref;
}

// Upload / Download buttons plus the transfer list, in the style of Google Cloud's SSH-in-browser.
export default function Files({ server }) {
  const [mode, setMode] = useState(null); // 'upload' | 'download' | null
  const [items, setItems] = useState([]);
  const patch = (id, p) => setItems((list) => list.map((t) => (t.id === id ? { ...t, ...p } : t)));

  async function startUpload(dir, files) {
    const queued = files.map((f) => ({ id: crypto.randomUUID(), kind: 'up', name: f.name, size: f.size, done: 0, state: 'queued', file: f }));
    setItems((list) => [...queued, ...list]);
    for (const t of queued) {
      patch(t.id, { state: 'busy' });
      try {
        await uploadFile(server.id, dir, t.file, (done) => patch(t.id, { done }));
        patch(t.id, { state: 'ok', done: t.size, file: null, where: dir || '~' });
      } catch (e) {
        patch(t.id, { state: 'bad', error: e.message, file: null });
      }
    }
  }

  return (
    <>
      <button className="btn file-btn" onClick={() => setMode('upload')}><Upload size={15} aria-hidden /><span className="btn-text">Upload</span></button>
      <button className="btn file-btn" onClick={() => setMode('download')}><Download size={15} aria-hidden /><span className="btn-text">Download</span></button>
      {mode === 'upload' && <UploadDialog server={server} onClose={() => setMode(null)} onStart={startUpload} />}
      {mode === 'download' && (
        <DownloadDialog server={server} onClose={() => setMode(null)}
          onStart={(path, size) => setItems((list) => [{ id: crypto.randomUUID(), kind: 'down', name: path, size, state: 'ok' }, ...list])} />
      )}
      {items.length > 0 && <Transfers items={items} onClear={() => setItems((l) => l.filter((t) => t.state === 'busy' || t.state === 'queued'))} />}
    </>
  );
}

function UploadDialog({ server, onClose, onStart }) {
  const ref = useDialog(true);
  const [dir, setDir] = useState('~');
  const [files, setFiles] = useState([]);
  const submit = (e) => {
    e.preventDefault();
    if (!files.length) return;
    onStart(dir.trim(), files);
    ref.current.close();
  };
  return (
    <dialog ref={ref} className="file-dialog" onClose={onClose} aria-label={`Upload files to ${server.label}`}>
      <form onSubmit={submit}>
        <header className="file-head">
          <h3>Upload to {server.label}</h3>
          <button type="button" className="icon-btn" onClick={() => ref.current.close()} aria-label="Close"><X size={18} /></button>
        </header>
        <label className="field">
          <span>Destination folder</span>
          <input className="mono" value={dir} onChange={(e) => setDir(e.target.value)} placeholder="~" spellCheck={false} />
          <small>Files go into this folder on {server.label}. A file with the same name is overwritten.</small>
        </label>
        <label className="field">
          <span>Files</span>
          <input type="file" multiple onChange={(e) => setFiles([...e.target.files])} />
          {files.length > 0 && <small>{files.length} file{files.length > 1 ? 's' : ''}, {fmtBytes(files.reduce((s, f) => s + f.size, 0))}</small>}
        </label>
        <footer className="file-foot">
          <button type="button" className="btn" onClick={() => ref.current.close()}>Cancel</button>
          <button className="btn primary" disabled={!files.length}><Upload size={15} aria-hidden /> Upload</button>
        </footer>
      </form>
    </dialog>
  );
}

function DownloadDialog({ server, onClose, onStart }) {
  const ref = useDialog(true);
  const [path, setPath] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    const p = path.trim();
    if (!p) return;
    setBusy(true);
    setError(null);
    try {
      const st = await api(`/api/servers/${server.id}/stat?${new URLSearchParams({ path: p })}`);
      if (!st.file) throw new Error(st.dir ? 'That path is a folder. Enter the path of a file.' : 'Not a regular file.');
      const a = document.createElement('a');
      a.href = `/api/servers/${server.id}/download?${new URLSearchParams({ path: p })}`;
      a.download = '';
      a.click();
      onStart(p, st.size);
      ref.current.close();
    } catch (err) {
      setError(/no such file/i.test(err.message) ? `No file at ${p}` : err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <dialog ref={ref} className="file-dialog" onClose={onClose} aria-label={`Download a file from ${server.label}`}>
      <form onSubmit={submit}>
        <header className="file-head">
          <h3>Download from {server.label}</h3>
          <button type="button" className="icon-btn" onClick={() => ref.current.close()} aria-label="Close"><X size={18} /></button>
        </header>
        <label className="field">
          <span>File path</span>
          <input className="mono" value={path} onChange={(e) => setPath(e.target.value)} placeholder="~/backup.tar.gz or /var/log/syslog"
            spellCheck={false} autoFocus aria-invalid={!!error} aria-describedby="download-help" />
          <small id="download-help" className={error ? 'bad' : ''} role={error ? 'alert' : undefined}>
            {error || `Full path, or a path starting with ~ for the home folder of ${server.user || 'the SSH user'}.`}
          </small>
        </label>
        <footer className="file-foot">
          <button type="button" className="btn" onClick={() => ref.current.close()}>Cancel</button>
          <button className="btn primary" disabled={!path.trim() || busy}>
            {busy ? <LoaderCircle className="spin" size={15} aria-hidden /> : <Download size={15} aria-hidden />} Download
          </button>
        </footer>
      </form>
    </dialog>
  );
}

function Transfers({ items, onClear }) {
  const active = items.some((t) => t.state === 'busy' || t.state === 'queued');
  return (
    <section className="transfers" aria-label="File transfers">
      <header>
        <span>Transfers</span>
        {!active && <button className="link-btn" onClick={onClear}>Clear</button>}
      </header>
      <ul>
        {items.map((t) => (
          <li key={t.id} className={`transfer ${t.state}`}>
            <span className="transfer-icon" aria-hidden>
              {t.state === 'busy' ? <LoaderCircle className="spin" size={15} /> : t.state === 'bad' ? <TriangleAlert size={15} />
                : t.state === 'ok' ? <Check size={15} /> : t.kind === 'up' ? <Upload size={15} /> : <Download size={15} />}
            </span>
            <span className="transfer-name mono" title={t.name}>{t.name}</span>
            <span className="transfer-meta">
              {t.state === 'bad' ? t.error
                : t.kind === 'down' ? `download started · ${fmtBytes(t.size)}`
                : t.state === 'ok' ? `uploaded to ${t.where} · ${fmtBytes(t.size)}`
                : t.state === 'queued' ? 'waiting'
                : `${fmtBytes(t.done)} of ${fmtBytes(t.size)}`}
            </span>
            {t.kind === 'up' && t.state === 'busy' && (
              <span className="transfer-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100}
                aria-valuenow={t.size ? Math.round((t.done / t.size) * 100) : 100} aria-label={`Uploading ${t.name}`}>
                <span style={{ inlineSize: `${t.size ? (t.done / t.size) * 100 : 100}%` }} />
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
