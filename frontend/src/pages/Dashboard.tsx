import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, fmtMoney, fmtD, fmtDT, fmtDur, errMsg, listOutbox, onOutboxChange } from '../api';
import { useAuth } from '../auth';
import { Badge, CenterSpin, Empty, Pagination, statusTone, BarChart, PieChart } from '../ui';
import { Icon } from '../components/Icons';
import { useSettings } from '../components/Layout';

export default function Dashboard() {
  const [d, setD] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revTab, setRevTab] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [outboxCount, setOutboxCount] = useState(() => listOutbox().length);
  const [outboxFailed, setOutboxFailed] = useState(() => listOutbox().filter(i => i.status === 'failed' || i.status === 'conflict').length);

  // Live vehicle activity table state
  const [activity, setActivity] = useState<any>(null);
  const [actQ, setActQ] = useState('');
  const [actStatus, setActStatus] = useState('active');
  const [actDate, setActDate] = useState('');
  const [actPage, setActPage] = useState(1);
  const [actLoading, setActLoading] = useState(false);

  const { has } = useAuth();
  const settings = useSettings();
  const cur = settings?.currency || 'KES';

  const load = async () => {
    setError('');
    try {
      setD(await get('/api/dashboard'));
    } catch (e: any) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  const loadActivity = async (page = actPage) => {
    if (!has('sessions.view')) return;
    setActLoading(true);
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: '10',
        ...(actStatus ? { status: actStatus } : {}),
        ...(actDate ? { date: actDate } : {}),
        ...(actQ.trim() ? { q: actQ.trim() } : {})
      });
      setActivity(await get('/api/dashboard/activity?' + qs.toString()));
      setActPage(page);
    } catch {
      setActivity(null);
    } finally {
      setActLoading(false);
    }
  };

  useEffect(() => {
    load();
    loadActivity(1);
    const offOb = onOutboxChange(() => {
      const items = listOutbox();
      setOutboxCount(items.length);
      setOutboxFailed(items.filter(i => i.status === 'failed' || i.status === 'conflict').length);
    });
    const t = setInterval(() => {
      load();
      loadActivity(1);
    }, 60000);
    return () => {
      offOb();
      clearInterval(t);
    };
  }, []);

  if (loading) return <CenterSpin />;
  if (error && !d) {
    return (
      <div className="page">
        <div className="card cc-error" role="alert">
          <h3>Unable to load Operations Command Centre</h3>
          <p className="muted">{error}</p>
          <button className="btn btn-primary" onClick={load}>Retry connection</button>
        </div>
      </div>
    );
  }
  if (!d) return null;

  const o = d.occupancy;
  const usable = o.usable_capacity ?? Math.max(0, o.total - o.out_of_service);
  const occPct = o.occupancy_pct != null ? Number(o.occupancy_pct) : (usable > 0 ? Math.round((o.occupied / usable) * 1000) / 10 : 0);
  const occTone = occPct >= 90 ? 'err' : occPct >= 75 ? 'warn' : 'ok';
  const finRestricted = Boolean(d.financial_restricted);
  const rev = d.revenue;

  // Combine server alerts + live client offline sync alerts
  const alerts: any[] = [...(d.alerts || [])];
  if (outboxCount > 0) {
    alerts.unshift({
      id: 'offline-sync',
      severity: outboxFailed > 0 ? 'critical' : 'warning',
      category: 'connectivity',
      title: outboxFailed > 0 ? 'Offline sync failures require review' : 'Pending offline synchronization',
      message: `${outboxCount} local record(s) waiting to sync${outboxFailed > 0 ? ` (${outboxFailed} failed/conflict)` : ''}. Not yet saved on server.`,
      link: '/notifications'
    });
  }

  const dailySeries = (d.revenue_series_daily || []).map((r: any) => ({
    label: fmtD(r.d).slice(0, 6),
    value: Number(r.total || 0)
  }));
  const weeklySeries = (d.revenue_series_weekly || []).map((r: any) => ({
    label: String(r.label || '').slice(-3),
    value: Number(r.total || 0)
  }));
  const monthlySeries = (d.revenue_series_monthly || []).map((r: any) => ({
    label: String(r.label || '').slice(2),
    value: Number(r.total || 0)
  }));
  const activeChartSeries = revTab === 'daily' ? dailySeries : revTab === 'weekly' ? weeklySeries : monthlySeries;

  const methodPie = rev ? [
    { label: 'Cash', value: Number(rev.cash || 0) },
    { label: 'M-Pesa', value: Number(rev.mpesa || 0) },
    { label: 'Card', value: Number(rev.card || 0) }
  ] : [];

  const revDelta = rev && rev.yesterday > 0
    ? Math.round(((rev.today - rev.yesterday) / rev.yesterday) * 100)
    : null;

  const quickActions = [
    { label: 'Vehicle Entry', to: '/entry', icon: 'carIn', perm: 'sessions.entry', tone: 'gold' },
    { label: 'Vehicle Exit', to: '/exit', icon: 'carOut', perm: 'sessions.exit', tone: 'default' },
    { label: 'Ticket Lookup', to: '/parking', icon: 'ticket', perm: 'sessions.view', tone: 'default' },
    { label: 'Record Payment', to: '/payments', icon: 'card', perm: 'payments.view', tone: 'default' },
    { label: 'Customer Lookup', to: '/customers', icon: 'users', perm: 'customers.view', tone: 'default' },
    { label: 'Monthly Parking', to: '/monthly', icon: 'calendar', perm: 'monthly.view', tone: 'default' },
    { label: d.my_shift ? 'Close Shift' : 'Open Shift', to: '/shifts', icon: 'clock', perm: 'shifts.view', tone: d.my_shift ? 'ok' : 'warn' },
    { label: 'Reconciliation', to: '/reconciliation', icon: 'scale', perm: 'recon.view', tone: 'default' }
  ].filter(a => has(a.perm));

  // Ring geometry for occupancy gauge (r = 52 => circumference ~326.73)
  const C = 2 * Math.PI * 52;
  const occDash = Math.min(C, (Math.max(0, Math.min(100, occPct)) / 100) * C);
  const ringColor = occPct >= 90 ? '#ef4444' : occPct >= 75 ? '#c9943e' : '#22c55e';

  return (
    <div className="page cc-page">
      {/* Command Centre Header */}
      <div className="cc-hero">
        <div>
          <div className="cc-eyebrow">Marble Arch Hotel Nairobi</div>
          <h1 className="cc-title">Operations Command Centre</h1>
          <div className="cc-subtitle">
            Live telemetry · {fmtD(new Date().toISOString().slice(0, 10))} · {d.my_shift ? `Active shift #${d.my_shift.id} (${d.my_shift.station})` : 'No open shift on this account'}
          </div>
        </div>
        <div className="cc-hero-actions">
          {has('sessions.entry') && (
            <Link className="btn btn-gold" to="/entry">
              <Icon name="carIn" size={16} /> New Entry
            </Link>
          )}
          <button className="btn btn-ghost" onClick={() => { load(); loadActivity(actPage); }}>
            <Icon name="refresh" size={15} /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="alert alert-err" role="alert">{error}</div>}

      {/* Executive KPI Section (8 real database metrics) */}
      <section aria-label="Executive KPIs">
        <div className="cc-kpi-grid">
          <div className={`cc-kpi cc-kpi-${occTone}`}>
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Currently Parked</span>
              <Icon name="parking" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val">{o.active_sessions}</div>
            <div className="cc-kpi-meta">Live · {o.paid} paid · {o.monthly} monthly · {o.complimentary} comp</div>
          </div>

          <div className="cc-kpi">
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Entries Today</span>
              <Icon name="carIn" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val">{d.entered_today}</div>
            <div className="cc-kpi-meta">Today · Avg stay {fmtDur(d.avg_duration_minutes || 0)}</div>
          </div>

          <div className="cc-kpi">
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Exits Today</span>
              <Icon name="carOut" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val">{d.exited_today}</div>
            <div className="cc-kpi-meta">Today · {d.long_stay_count || 0} long-stay (24h+)</div>
          </div>

          <div className={`cc-kpi cc-kpi-${o.available === 0 ? 'err' : 'ok'}`}>
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Available Spaces</span>
              <Icon name="grid" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val">{o.available}</div>
            <div className="cc-kpi-meta">Of {usable} usable ({o.out_of_service} unavailable)</div>
          </div>

          <div className="cc-kpi cc-kpi-gold">
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Revenue Today</span>
              <Icon name="dollar" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val cc-kpi-money">
              {finRestricted ? 'Restricted' : fmtMoney(rev?.today || 0, cur)}
            </div>
            <div className="cc-kpi-meta">
              {finRestricted
                ? 'Requires finance permission'
                : revDelta != null ? `${revDelta >= 0 ? '+' : ''}${revDelta}% vs yesterday` : 'Today · Excludes complimentary'}
            </div>
          </div>

          <div className={`cc-kpi ${!finRestricted && (rev?.outstanding || 0) > 0 ? 'cc-kpi-warn' : ''}`}>
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Outstanding Payments</span>
              <Icon name="receipt" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val cc-kpi-money">
              {finRestricted ? 'Restricted' : fmtMoney(rev?.outstanding || 0, cur)}
            </div>
            <div className="cc-kpi-meta">
              {finRestricted ? 'Requires finance permission' : `${rev?.outstanding_count || 0} active unpaid ticket(s)`}
            </div>
          </div>

          <div className="cc-kpi">
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Monthly Customers</span>
              <Icon name="calendar" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val">{d.monthly.active}</div>
            <div className="cc-kpi-meta">Active · {d.monthly.expiring?.length || 0} expiring in 7d</div>
          </div>

          <div className={`cc-kpi cc-kpi-${d.active_attendants > 0 ? 'ok' : 'warn'}`}>
            <div className="cc-kpi-top">
              <span className="cc-kpi-label">Active Attendants</span>
              <Icon name="users" size={16} className="cc-kpi-icon" />
            </div>
            <div className="cc-kpi-val">{d.active_attendants ?? 0}</div>
            <div className="cc-kpi-meta">Open shift(s) right now</div>
          </div>
        </div>
      </section>

      {/* Quick Operational Actions */}
      {quickActions.length > 0 && (
        <section className="cc-panel" aria-label="Quick operational actions">
          <div className="cc-panel-head">
            <h3>Quick Operational Actions</h3>
          </div>
          <div className="cc-actions-grid">
            {quickActions.map(a => (
              <Link key={a.to + a.label} to={a.to} className={`cc-action cc-action-${a.tone}`}>
                <span className="cc-action-icon"><Icon name={a.icon} size={18} /></span>
                <span>{a.label}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Live Occupancy + Operational Alerts */}
      <div className="cc-grid-2">
        <section className="cc-panel" aria-label="Live parking occupancy">
          <div className="cc-panel-head">
            <h3>Live Parking Occupancy</h3>
            <Link className="link" to="/live">View bay map →</Link>
          </div>
          <div className="cc-occ-body">
            <svg viewBox="0 0 130 130" className="cc-gauge" role="img" aria-label={`${occPct}% occupancy`}>
              <circle cx="65" cy="65" r="52" fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="13" />
              <circle
                cx="65" cy="65" r="52" fill="none" stroke={ringColor} strokeWidth="13"
                strokeDasharray={`${occDash} ${C}`} strokeLinecap="round" transform="rotate(-90 65 65)"
              />
              <text x="65" y="63" textAnchor="middle" className="cc-gauge-val">{occPct}%</text>
              <text x="65" y="80" textAnchor="middle" className="cc-gauge-sub">OCCUPIED</text>
            </svg>
            <div className="cc-occ-stats">
              <div className="cc-occ-row"><span>Total capacity</span><b>{o.total}</b></div>
              <div className="cc-occ-row"><span>Usable capacity</span><b>{usable}</b></div>
              <div className="cc-occ-row"><span className="dot-lbl"><i className="sw sw-occupied" />Occupied</span><b>{o.occupied}</b></div>
              <div className="cc-occ-row"><span className="dot-lbl"><i className="sw sw-available" />Available</span><b className="txt-ok">{o.available}</b></div>
              <div className="cc-occ-row"><span className="dot-lbl"><i className="sw sw-reserved" />Reserved</span><b>{o.reserved}</b></div>
              <div className="cc-occ-row"><span className="dot-lbl"><i className="sw sw-oos" />Disabled / Unavailable</span><b>{o.out_of_service}</b></div>
            </div>
          </div>
          <div className="cc-formula">
            Occupancy % = ({o.occupied} occupied ÷ {usable} usable) × 100 = <b>{occPct}%</b>
          </div>
        </section>

        <section className="cc-panel" aria-label="Operational alerts">
          <div className="cc-panel-head">
            <h3>Operational Alerts</h3>
            <Badge tone={alerts.some(a => a.severity === 'critical') ? 'err' : alerts.length ? 'warn' : 'ok'}>
              {alerts.length ? `${alerts.length} active` : 'All clear'}
            </Badge>
          </div>
          {alerts.length === 0 ? (
            <div className="cc-clear">
              <Icon name="check" size={26} />
              <div>
                <b>All systems nominal</b>
                <div className="muted">No active operational, payment, shift, or backup alerts.</div>
              </div>
            </div>
          ) : (
            <div className="cc-alerts-list">
              {alerts.slice(0, 7).map((a: any) => (
                <Link key={a.id} to={a.link} className={`cc-alert-item cc-alert-${a.severity}`}>
                  <span className="cc-alert-icon"><Icon name="alert" size={16} /></span>
                  <div className="cc-alert-body">
                    <div className="cc-alert-title">{a.title}</div>
                    <div className="cc-alert-msg">{a.message}</div>
                  </div>
                  <span className="cc-alert-arrow">→</span>
                </Link>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Revenue Intelligence Section */}
      {!finRestricted && rev && (
        <section className="cc-panel" aria-label="Revenue intelligence">
          <div className="cc-panel-head">
            <div>
              <h3>Revenue Intelligence</h3>
              <div className="muted">Settled cash, M-Pesa & card collections · Complimentary parking excluded from revenue</div>
            </div>
            <div className="cc-seg" role="tablist" aria-label="Revenue chart timeframe">
              {(['daily', 'weekly', 'monthly'] as const).map(tab => (
                <button
                  key={tab}
                  role="tab"
                  aria-selected={revTab === tab}
                  className={`cc-seg-btn ${revTab === tab ? 'on' : ''}`}
                  onClick={() => setRevTab(tab)}
                >
                  {tab === 'daily' ? 'Daily (14d)' : tab === 'weekly' ? 'Weekly (8w)' : 'Monthly (6m)'}
                </button>
              ))}
            </div>
          </div>

          <div className="cc-rev-strip">
            <div className="cc-rev-cell"><span>Today</span><b>{fmtMoney(rev.today, cur)}</b></div>
            <div className="cc-rev-cell"><span>Yesterday</span><b>{fmtMoney(rev.yesterday, cur)}</b></div>
            <div className="cc-rev-cell"><span>7-Day Total</span><b>{fmtMoney(rev.week, cur)}</b></div>
            <div className="cc-rev-cell"><span>Month to Date</span><b className="txt-gold">{fmtMoney(rev.month, cur)}</b></div>
            <div className="cc-rev-cell"><span>Refunds (Today)</span><b className={rev.refunds_today > 0 ? 'txt-err' : ''}>{fmtMoney(rev.refunds_today, cur)}</b></div>
            <div className="cc-rev-cell"><span>Complimentary Today</span><b>{rev.complimentary_today} vehicle(s)</b></div>
          </div>

          <div className="cc-grid-rev-charts">
            <div className="cc-chart-box">
              <div className="cc-chart-sub">{revTab === 'daily' ? 'Daily collections (last 14 days)' : revTab === 'weekly' ? 'Weekly collections (last 8 weeks)' : 'Monthly collections (last 6 months)'}</div>
              {activeChartSeries.length === 0 || activeChartSeries.every((x: any) => x.value === 0)
                ? <Empty title="No revenue recorded in this period" />
                : <BarChart data={activeChartSeries} goldLast />}
            </div>
            <div className="cc-chart-box">
              <div className="cc-chart-sub">Today's payment method breakdown ({cur})</div>
              <PieChart
                data={methodPie}
                center={rev.today > 0 ? `${Math.round(rev.today)}` : '0'}
              />
              <div className="cc-method-summary">
                <div><span>Cash:</span> <b>{fmtMoney(rev.cash, cur)}</b></div>
                <div><span>M-Pesa:</span> <b>{fmtMoney(rev.mpesa, cur)}</b></div>
                <div><span>Card:</span> <b>{fmtMoney(rev.card, cur)}</b></div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Live Vehicle Activity Table */}
      {has('sessions.view') && (
        <section className="cc-panel" aria-label="Live vehicle activity">
          <div className="cc-panel-head">
            <div>
              <h3>Live Vehicle Activity</h3>
              <div className="muted">Real-time entries, duration, status, attendant & expected/actual fees</div>
            </div>
            <Link className="link" to="/parking">Full ticket log →</Link>
          </div>

          <div className="filters cc-filters">
            <input
              className="input"
              placeholder="Search plate or ticket…"
              aria-label="Filter by plate or ticket"
              value={actQ}
              onChange={e => setActQ(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && loadActivity(1)}
            />
            <select className="input" aria-label="Filter by status" value={actStatus} onChange={e => setActStatus(e.target.value)}>
              <option value="active">Active (Parked)</option>
              <option value="exited">Exited</option>
              <option value="voided">Voided</option>
              <option value="">All statuses</option>
            </select>
            <input
              type="date"
              className="input"
              aria-label="Filter by date"
              value={actDate}
              onChange={e => setActDate(e.target.value)}
            />
            <button className="btn btn-primary btn-sm" onClick={() => loadActivity(1)}>Apply</button>
          </div>

          {actLoading && !activity ? <CenterSpin /> : null}
          {activity && activity.data.length === 0 && (
            <Empty title="No vehicle activity matches your filters" hint="Try clearing filters or registering a new entry." />
          )}
          {activity && activity.data.length > 0 && (
            <>
              <div className="table-scroll">
                <table className="table table-sm table-cards">
                  <thead>
                    <tr>
                      <th>Ticket</th>
                      <th>Registration</th>
                      <th>Category</th>
                      <th>Entry Time</th>
                      <th>Duration</th>
                      <th>Status</th>
                      <th>Attendant</th>
                      <th style={{ textAlign: 'right' }}>Expected / Paid</th>
                    </tr>
                  </thead>
                  <tbody>
                    {activity.data.map((row: any) => (
                      <tr key={row.id}>
                        <td data-l="Ticket"><Link to={`/parking?ticket=${row.ticket_no}`}><b>{row.ticket_no}</b></Link></td>
                        <td data-l="Registration"><span className="plate-chip">{row.registration}</span></td>
                        <td data-l="Category">{row.category_name}</td>
                        <td data-l="Entry Time" className="muted">{fmtDT(row.entry_time)}</td>
                        <td data-l="Duration">{fmtDur(row.duration_minutes)}</td>
                        <td data-l="Status"><Badge tone={statusTone(row.status)}>{row.status}</Badge></td>
                        <td data-l="Attendant">{row.attendant_name || row.attendant_username || '-'}</td>
                        <td data-l="Fee" style={{ textAlign: 'right' }}>
                          {row.category_kind === 'complimentary'
                            ? <Badge tone="info">Comp</Badge>
                            : <span className="money">{fmtMoney(row.status === 'active' ? row.expected_fee : row.actual_fee, cur)}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={activity.page} totalPages={activity.totalPages} total={activity.total} onPage={loadActivity} />
            </>
          )}
        </section>
      )}
    </div>
  );
}
