import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ApiError, get, post, fmtDT, errMsg, listOutbox, onOutboxChange, syncOutbox, removeOutbox, type OutboxItem } from '../api';
import { useToast, Badge, Empty, CenterSpin } from '../ui';

export default function Notifications() {
  const toast = useToast();
  const [n, setN] = useState<any>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [outbox, setOutbox] = useState<OutboxItem[]>(() => listOutbox());

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      setN(await get('/api/notifications'));
    } catch (e: any) {
      setError(e instanceof ApiError && e.status === 404
        ? 'The connected API does not provide notifications. Ask your administrator to connect the correct parking backend.'
        : errMsg(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
    return onOutboxChange(() => setOutbox(listOutbox()));
  }, []);

  const retrySync = async () => {
    const r = await syncOutbox();
    if (r.synced) toast(`Synced ${r.synced} record(s)`, 'ok');
    if (r.pausedAuth) toast('Sync paused — please sign in again.', 'warn');
    if (r.conflicts.length) toast(`${r.conflicts.length} conflict(s) require review`, 'err');
    if (r.failed.length) toast(`${r.failed.length} item(s) failed`, 'err');
  };

  const mark = async (id: any) => {
    try {
      await post(`/api/notifications/${id}/read`);
      load();
    } catch (e: any) { toast(errMsg(e), 'err'); }
  };
  const markAll = async () => {
    try {
      await post('/api/notifications/read-all');
      load();
    } catch (e: any) { toast(errMsg(e), 'err'); }
  };

  if (!n && loading) return <CenterSpin />;
  if (!n) return (
    <div className="page">
      <div className="card" role="alert">
        <h2>Notifications unavailable</h2>
        <p>{error || 'Could not load notifications.'}</p>
        <button className="btn" onClick={load}>Try again</button>
      </div>
    </div>
  );

  return (
    <div className="page">
      {error && <div className="alert alert-err" role="alert">{error} <button className="link" onClick={load}>Try again</button></div>}
      <div className="page-head">
        <h2>Notifications ({n.unread} unread)</h2>
        <button className="btn btn-sm" onClick={markAll}>Mark all read</button>
      </div>
      {outbox.length > 0 && (
        <div className="card">
          <div className="page-head" style={{ marginBottom: 10 }}>
            <h3>Offline Sync Outbox ({outbox.length})</h3>
            <button className="btn btn-primary btn-sm" onClick={retrySync}>Retry sync</button>
          </div>
          <p className="muted">These records are stored locally in your browser and have NOT yet been confirmed by the server.</p>
          <table className="table table-sm">
            <thead><tr><th>Action</th><th>Status</th><th>Attempts</th><th>Detail</th><th></th></tr></thead>
            <tbody>
              {outbox.map(it => (
                <tr key={it.id}>
                  <td><b>{it.label}</b><div className="muted">{it.method} {it.path}</div></td>
                  <td><Badge tone={it.status === 'failed' || it.status === 'conflict' ? 'err' : 'warn'}>{it.status}</Badge></td>
                  <td>{it.attempts}</td>
                  <td className="muted">{it.error || 'Waiting to sync'}</td>
                  <td><button className="btn btn-sm btn-danger" onClick={() => removeOutbox(it.id)}>Discard</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {n.alerts?.length > 0 && (
        <div className="card">
          <h3>⚠️ Subscription alerts</h3>
          {n.alerts.map((a: any) => (
            <div key={a.id} className="notif-row">
              <div><b>{a.title}</b><div className="muted">{a.message}</div></div>
              <Link className="btn btn-sm" to={a.link}>Open</Link>
            </div>
          ))}
        </div>
      )}
      <div className="card">
        <h3>System notifications</h3>
        {n.stored?.length === 0 && <Empty title="No notifications" />}
        {n.stored?.map((x: any) => (
          <div key={x.id} className={`notif-row ${x.read_at ? 'read' : ''}`}>
            <div>
              <b>{x.title}</b> {!x.read_at && <Badge tone="warn">new</Badge>}
              <div className="muted">{x.message}</div>
              <div className="muted">{fmtDT(x.created_at)} · {x.type}</div>
            </div>
            <span>
              {x.link && <Link className="btn btn-sm" to={x.link}>Open</Link>}
              {' '}{!x.read_at && <button className="btn btn-sm" onClick={() => mark(x.id)}>Mark read</button>}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
