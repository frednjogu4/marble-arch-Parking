import React, { useEffect, useState } from 'react';
import { get, post, fmtDT, fmtMoney, errMsg } from '../api';
import { useToast, Badge, CenterSpin, Empty } from '../ui';
import { Icon } from '../components/Icons';
import { useSettings } from '../components/Layout';

function fmtBytes(n: number) {
  if (!n) return '0 B';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export default function Backups() {
  const toast = useToast();
  const settings = useSettings();
  const cur = settings?.currency || 'KES';
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [verifyingId, setVerifyingId] = useState<number | null>(null);
  const [verifyResult, setVerifyResult] = useState<any>(null);

  const load = async () => {
    try {
      setData(await get('/api/admin/backups'));
    } catch (e: any) {
      toast(errMsg(e), 'err');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const runBackup = async () => {
    setRunning(true);
    try {
      const r = await post<any>('/api/admin/backups/run');
      toast(`Backup created & verified: ${r.data.filename}`, 'ok');
      await load();
    } catch (e: any) {
      toast(errMsg(e), 'err');
    } finally {
      setRunning(false);
    }
  };

  const verifyRestore = async (id: number) => {
    setVerifyingId(id);
    setVerifyResult(null);
    try {
      const r = await post<any>(`/api/admin/backups/${id}/verify`);
      setVerifyResult(r.data);
      toast(r.data.ok ? 'Isolated temp restore verification passed' : 'Restore verification FAILED', r.data.ok ? 'ok' : 'err');
      await load();
    } catch (e: any) {
      toast(errMsg(e), 'err');
    } finally {
      setVerifyingId(null);
    }
  };

  if (loading) return <CenterSpin />;
  if (!data) return <div className="page"><div className="card">Failed to load backup management.</div></div>;

  const h = data.health || {};
  const fin = data.financial || {};
  const logs: any[] = data.data || [];

  return (
    <div className="page">
      <div className="page-head">
        <h2>Backup Management & Database Protection</h2>
        <button className="btn btn-primary" onClick={runBackup} disabled={running}>
          <Icon name="database" size={16} /> {running ? 'Creating backup…' : 'Create consistent backup'}
        </button>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Database Integrity & Health</h3>
          <table className="kv"><tbody>
            <tr><td>SQLite integrity check</td><td><Badge tone={h.integrity_ok ? 'ok' : 'err'}>{h.integrity_ok ? 'OK' : 'FAILED'}</Badge></td></tr>
            <tr><td>Foreign-key enforcement</td><td><Badge tone={h.foreign_keys_enabled ? 'ok' : 'err'}>{h.foreign_keys_enabled ? 'ENABLED' : 'OFF'}</Badge></td></tr>
            <tr><td>Foreign-key violations</td><td><Badge tone={h.fk_ok ? 'ok' : 'err'}>{h.fk_ok ? '0 violations' : `${h.fk_violations?.length || 0} found`}</Badge></td></tr>
            <tr><td>Journal mode</td><td><b>{String(h.journal_mode || '').toUpperCase()}</b></td></tr>
            <tr><td>Database file size</td><td>{fmtBytes(h.size_bytes)}</td></tr>
            <tr><td>Retention policy</td><td>{data.retention_days} days (keep min {data.keep_min})</td></tr>
            <tr><td>Scheduled interval</td><td>{data.schedule_hours > 0 ? `Every ${data.schedule_hours}h` : 'Manual / external cron'}</td></tr>
          </tbody></table>
          <p className="muted">Restore tests always run against an isolated temporary database in <code>os.tmpdir()</code>. The active production database is never modified during testing.</p>
        </div>

        <div className="card">
          <h3>Financial Reconciliation Snapshot</h3>
          <table className="kv"><tbody>
            <tr><td>Settled payments ({fin.payments_settled_count})</td><td><b>{fmtMoney(fin.payments_settled_total, cur)}</b></td></tr>
            <tr><td>Parking sessions paid ({fin.sessions_count})</td><td>{fmtMoney(fin.sessions_paid_total, cur)}</td></tr>
            <tr><td>Monthly subscription payments ({fin.subscription_payments_count})</td><td>{fmtMoney(fin.subscription_payments_total, cur)}</td></tr>
            <tr><td>Invoices paid ({fin.invoices_count})</td><td>{fmtMoney(fin.invoices_paid_total, cur)}</td></tr>
            <tr><td>Discounts applied ({fin.discounts_count})</td><td>{fmtMoney(fin.discounts_total, cur)}</td></tr>
            <tr><td>Processed refunds ({fin.refunds_processed_count})</td><td>{fmtMoney(fin.refunds_processed_total, cur)}</td></tr>
          </tbody></table>
          <div className="muted">Captured: {fmtDT(fin.captured_at)}</div>
        </div>
      </div>

      {verifyResult && (
        <div className={`alert ${verifyResult.ok ? 'alert-ok' : 'alert-err'}`}>
          <b>Temp Restore Test ({verifyResult.filename}):</b>{' '}
          {verifyResult.ok ? 'PASSED' : 'FAILED'} · SHA-256: {verifyResult.sha256_ok ? 'Match' : 'Mismatch'} ·
          Integrity: {verifyResult.integrity_ok ? 'OK' : 'FAIL'} ·
          FKs: {verifyResult.fk_ok ? 'OK' : 'FAIL'} ·
          Settled payments in restored DB: {fmtMoney(verifyResult.financial?.payments_settled_total || 0, cur)} ({verifyResult.financial?.payments_settled_count || 0} txns)
        </div>
      )}

      <div className="card">
        <h3>Backup History</h3>
        {logs.length === 0 ? (
          <Empty title="No backups recorded yet" hint="Click 'Create consistent backup' above to generate a verified SQLite online backup." />
        ) : (
          <div className="table-scroll">
            <table className="table table-sm table-cards">
              <thead>
                <tr><th>Created</th><th>Filename</th><th>Trigger</th><th>Size</th><th>SHA-256</th><th>Checks</th><th>Restore Test</th><th></th></tr>
              </thead>
              <tbody>
                {logs.map(b => (
                  <tr key={b.id}>
                    <td data-l="Created">{fmtDT(b.created_at)}</td>
                    <td data-l="Filename"><b>{b.filename}</b>{b.error_message && <div className="muted">{b.error_message}</div>}</td>
                    <td data-l="Trigger"><Badge tone="info">{b.trigger_type}</Badge></td>
                    <td data-l="Size">{fmtBytes(b.size_bytes)}</td>
                    <td data-l="SHA-256" className="muted"><code>{b.sha256 ? b.sha256.slice(0, 12) + '…' : '-'}</code></td>
                    <td data-l="Checks">
                      <Badge tone={b.status === 'ok' ? 'ok' : b.status === 'pruned' ? 'muted' : 'err'}>{b.status}</Badge>
                    </td>
                    <td data-l="Restore Test">
                      {b.restore_verified_at
                        ? <Badge tone={b.restore_status === 'verified' ? 'ok' : 'err'}>{b.restore_status}</Badge>
                        : <span className="muted">Not tested</span>}
                    </td>
                    <td className="actions">
                      {b.status === 'ok' && (
                        <button
                          className="btn btn-sm"
                          disabled={verifyingId === b.id}
                          onClick={() => verifyRestore(b.id)}
                        >
                          {verifyingId === b.id ? 'Testing…' : 'Verify restore'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
