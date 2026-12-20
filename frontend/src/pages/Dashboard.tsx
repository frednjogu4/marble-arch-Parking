import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { get, fmtMoney, fmtD, todayStr, errMsg, listOutbox, onOutboxChange, BUSINESS_TIMEZONE } from '../api';
import { useAuth } from '../auth';
import { CenterSpin } from '../ui';
import { Icon } from '../components/Icons';
import { useSettings } from '../components/Layout';

function MiniSparkline({ values, stroke = 'rgba(255,255,255,0.75)' }: { values: number[]; stroke?: string }) {
  const pts = values.length >= 2 ? values : [0, 0];
  const max = Math.max(1, ...pts);
  const w = 88, h = 24;
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * w;
    const y = h - 3 - (Math.max(0, v) / max) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(' ');
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="kpi-spark" aria-hidden="true">
      <polyline fill="none" stroke={stroke} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" points={coords} />
    </svg>
  );
}

function RevenueAreaChart({ points, cur }: { points: { label: string; rawDate: string; value: number }[]; cur: string }) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const W = 540, H = 190, PL = 48, PR = 16, PT = 22, PB = 28;
  const plotW = W - PL - PR;
  const plotH = H - PT - PB;
  const maxVal = Math.max(100, ...points.map(p => p.value));
  const niceMax = Math.ceil(maxVal / Math.pow(10, Math.floor(Math.log10(maxVal)))) * Math.pow(10, Math.floor(Math.log10(maxVal)));
  const stepX = points.length > 1 ? plotW / (points.length - 1) : plotW;

  const coords = points.map((p, i) => ({
    ...p,
    x: PL + i * stepX,
    y: PT + plotH - (p.value / niceMax) * plotH
  }));

  const linePath = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');
  const areaPath = coords.length
    ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${(PT + plotH).toFixed(1)} L ${coords[0].x.toFixed(1)} ${(PT + plotH).toFixed(1)} Z`
    : '';

  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => ({
    y: PT + plotH - f * plotH,
    label: niceMax * f >= 1000 ? `${Math.round((niceMax * f) / 1000)}K` : String(Math.round(niceMax * f))
  }));

  const activePt = hoverIdx != null && coords[hoverIdx] ? coords[hoverIdx] : coords[coords.length - 1];
  const labelEvery = points.length > 40 ? 15 : points.length > 12 ? 5 : 1;

  return (
    <div className="rev-area-wrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="rev-area-svg" role="img" aria-label="Revenue trend chart">
        <defs>
          <linearGradient id="maGoldArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#C9A44C" stopOpacity="0.42" />
            <stop offset="100%" stopColor="#C9A44C" stopOpacity="0.03" />
          </linearGradient>
        </defs>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={PL} y1={t.y} x2={W - PR} y2={t.y} stroke="#E8ECF2" strokeDasharray={i === 0 ? '' : '3 3'} />
            <text x={PL - 8} y={t.y + 4} textAnchor="end" fontSize="10" fill="#64748B" fontWeight="600">{t.label}</text>
          </g>
        ))}
        {areaPath && <path d={areaPath} fill="url(#maGoldArea)" />}
        {linePath && <path d={linePath} fill="none" stroke="#C9A44C" strokeWidth="2.6" strokeLinejoin="round" strokeLinecap="round" />}
        {coords.map((c, i) => {
          const showDot = points.length <= 14 || i === hoverIdx || i === coords.length - 1;
          return (
            <g key={c.rawDate} onMouseEnter={() => setHoverIdx(i)} onMouseLeave={() => setHoverIdx(null)} style={{ cursor: 'pointer' }}>
              <rect x={c.x - Math.max(4, stepX / 2)} y={PT} width={Math.max(8, stepX)} height={plotH} fill="transparent" />
              {showDot && (
                <circle
                  cx={c.x} cy={c.y} r={i === hoverIdx ? 5.5 : 4}
                  fill="#FFFFFF" stroke="#C9A44C" strokeWidth="2.5"
                />
              )}
              {(i % labelEvery === 0 || i === coords.length - 1) && (
                <text x={c.x} y={H - 8} textAnchor="middle" fontSize="10" fill="#64748B" fontWeight="600">
                  {c.label}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {activePt && (
        <div className="rev-callout">
          <b>{fmtMoney(activePt.value, cur)}</b>
          <span>{fmtD(activePt.rawDate)}</span>
        </div>
      )}
    </div>
  );
}

function PaymentDonut({ cash, mpesa, card, total, cur }: { cash: number; mpesa: number; card: number; total: number; cur: string }) {
  const safeTotal = total > 0 ? total : 1;
  const segments = [
    { label: 'M-Pesa', value: mpesa, color: '#203D65', pct: total > 0 ? (mpesa / safeTotal) * 100 : 0 },
    { label: 'Cash', value: cash, color: '#C9A44C', pct: total > 0 ? (cash / safeTotal) * 100 : 0 },
    { label: 'Card', value: card, color: '#101D35', pct: total > 0 ? (card / safeTotal) * 100 : 0 }
  ];
  const R = 48, C = 2 * Math.PI * R;
  let offset = 0;

  return (
    <div className="pm-body">
      <div className="pm-ring-wrap">
        <svg viewBox="0 0 124 124" className="pm-ring" role="img" aria-label="Payment method breakdown">
          <circle cx="62" cy="62" r={R} fill="none" stroke="#E8ECF2" strokeWidth="18" />
          {total > 0 && segments.map(s => {
            const len = (s.value / safeTotal) * C;
            const dash = `${len} ${C - len}`;
            const curOffset = offset;
            offset += len;
            if (len <= 0) return null;
            return (
              <circle
                key={s.label} cx="62" cy="62" r={R} fill="none" stroke={s.color} strokeWidth="18"
                strokeDasharray={dash} strokeDashoffset={-curOffset} transform="rotate(-90 62 62)"
              />
            );
          })}
        </svg>
        <div className="pm-center">
          <small>{cur}</small>
          <b>{total >= 1000 ? `${(total / 1000).toFixed(total % 1000 === 0 ? 0 : 1)}K` : Math.round(total).toLocaleString('en-KE')}</b>
          <span>Today</span>
        </div>
      </div>
      <div className="pm-legend">
        {segments.map(s => (
          <div key={s.label} className="pm-leg-row">
            <span className="pm-dot" style={{ background: s.color }} />
            <div>
              <div className="pm-leg-lbl">{s.label}</div>
              <div className="pm-leg-pct">{s.pct.toFixed(1)}%</div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function NairobiSkylineSvg() {
  return (
    <svg viewBox="0 0 360 110" className="hero-skyline" fill="none" aria-hidden="true">
      <path
        d="M0 95 L0 70 L18 70 L18 55 L34 55 L34 78 L48 78 L48 36 L68 36 L68 20 L74 10 L80 20 L80 36 L94 36 L94 82 L110 82 L110 46 L132 46 L132 72 L150 72 L150 28 L168 28 L168 18 L178 18 L178 28 L188 28 L188 64 L212 64 L212 42 L232 42 L232 78 L254 78 L254 32 L276 32 L276 74 L296 74 L296 50 L318 50 L318 82 L340 82 L340 62 L360 62 L360 95"
        stroke="rgba(227, 196, 108, 0.55)" strokeWidth="1.4"
      />
      <path d="M0 96 Q 130 62, 240 94 T 360 72" stroke="#C9A44C" strokeWidth="2.4" fill="none" opacity="0.85" />
    </svg>
  );
}

function fmtShortTime(iso: string | null | undefined) {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  return d.toLocaleTimeString('en-GB', { timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false });
}

export default function Dashboard() {
  const [d, setD] = useState<any>(null);
  const [recent, setRecent] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [revRange, setRevRange] = useState<'7' | '30' | '90'>('7');
  const [bizDate, setBizDate] = useState(() => todayStr());
  const [outboxCount, setOutboxCount] = useState(() => listOutbox().length);
  const [outboxIssues, setOutboxIssues] = useState(() => listOutbox().filter(i => i.status === 'failed' || i.status === 'conflict').length);

  const { has } = useAuth();
  const settings = useSettings();
  const cur = settings?.currency || 'KES';

  const load = async (dt = bizDate) => {
    setError('');
    try {
      const [dash, act] = await Promise.all([
        get(`/api/dashboard?date=${encodeURIComponent(dt)}`),
        has('sessions.view') ? get('/api/dashboard/activity?page=1&pageSize=5').catch(() => ({ data: [] })) : Promise.resolve({ data: [] })
      ]);
      setD(dash);
      setRecent(act.data || []);
    } catch (e: any) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load(bizDate);
    const off = onOutboxChange(() => {
      const items = listOutbox();
      setOutboxCount(items.length);
      setOutboxIssues(items.filter(i => i.status === 'failed' || i.status === 'conflict').length);
    });
    const t = setInterval(() => load(bizDate), 60000);
    return () => { off(); clearInterval(t); };
  }, []);

  if (loading) return <CenterSpin />;
  if (error && !d) {
    return (
      <div className="dash-error-card" role="alert">
        <h3>Unable to load Dashboard</h3>
        <p className="muted">{error}</p>
        <button className="btn btn-primary" onClick={() => load()}>Retry</button>
      </div>
    );
  }
  if (!d) return null;

  const o = d.occupancy;
  const usable = o.usable_capacity ?? Math.max(0, o.total - o.out_of_service);
  const occPct = o.occupancy_pct != null ? Number(o.occupancy_pct) : (usable > 0 ? Math.round((o.occupied / usable) * 1000) / 10 : 0);
  const finRestricted = Boolean(d.financial_restricted);
  const rev = d.revenue;

  // Real sparkline data from 7-day traffic & revenue series
  const traffic7 = d.traffic_series || [];
  const entriesSpark = traffic7.map((r: any) => Number(r.entries || 0));
  const exitsSpark = traffic7.map((r: any) => Number(r.exits || 0));
  const revSpark = (d.revenue_series_daily || []).slice(-7).map((r: any) => Number(r.total || 0));
  const revDelta = rev && rev.yesterday > 0 ? Math.round(((rev.today - rev.yesterday) / rev.yesterday) * 100) : null;

  // Revenue Trend chart series
  const rawSeries = revRange === '7'
    ? (d.revenue_series_daily || []).slice(-7)
    : revRange === '30'
      ? (d.revenue_series_daily30 || d.revenue_series_daily || [])
      : (d.revenue_series_daily90 || d.revenue_series_daily30 || []);
  const chartPoints = rawSeries.map((r: any) => ({
    rawDate: r.d,
    label: fmtD(r.d).slice(0, 6),
    value: Number(r.total || 0)
  }));

  // Alerts list (real backend alerts + live offline sync alert)
  const alerts: any[] = [...(d.alerts || [])];
  if (outboxCount > 0) {
    alerts.unshift({
      id: 'offline-sync',
      severity: outboxIssues > 0 ? 'critical' : 'warning',
      title: outboxIssues > 0 ? 'Offline sync failure' : 'Offline sync pending',
      message: `${outboxCount} local record(s) awaiting sync`,
      link: '/notifications'
    });
  }

  // Monthly subscription performance buckets (real DB counts)
  const subBuckets: { label: string; active: number; expiring: number }[] = d.monthly?.buckets || [];
  const subMax = Math.max(1, ...subBuckets.flatMap(b => [b.active, b.expiring]));

  // Occupancy ring geometry
  const OR = 44, OC = 2 * Math.PI * OR;
  const occDash = Math.min(OC, (Math.max(0, Math.min(100, occPct)) / 100) * OC);
  const occColor = occPct >= 90 ? '#D64545' : occPct >= 75 ? '#E6A23C' : '#16865B';

  // Quick Actions (6 navy & gold rounded tiles matching mockup, RBAC filtered)
  const quickActions = [
    { label: 'Vehicle Entry', to: '/entry', icon: 'carIn', perm: 'sessions.entry', style: 'navy' },
    { label: 'Vehicle Exit', to: '/exit', icon: 'carOut', perm: 'sessions.exit', style: 'gold' },
    { label: 'Live Parking Map', to: '/live', icon: 'grid', perm: 'spaces.view', style: 'navy' },
    { label: 'Manage Customers', to: '/customers', icon: 'users', perm: 'customers.view', style: 'gold' },
    { label: 'View Reports', to: '/reports', icon: 'chart', perm: 'reports.view', style: 'navy' },
    { label: 'Settings', to: '/settings', icon: 'settings', perm: 'settings.view', style: 'navy' }
  ].filter(a => has(a.perm));

  return (
    <div className="dash-wrap">
      {/* Luxury Marble Arch Hotel Hero Banner */}
      <section className="ma-hero">
        <img src="/hotel-banner.jpg" alt="Marble Arch Hotel Nairobi at dusk" className="ma-hero-img" />
        <div className="ma-hero-overlay" />
        <div className="ma-hero-content">
          <h1 className="ma-hero-title">
            <span>Marble Arch Hotel Nairobi</span>
            <strong>Parking Management System</strong>
          </h1>
          <p className="ma-hero-sub">Smart Parking. Better Experience.</p>
        </div>
        <NairobiSkylineSvg />
        <div className="ma-hero-controls no-print">
          <input
            type="date"
            className="ma-hero-date"
            aria-label="Filter dashboard by business date"
            value={bizDate}
            onChange={e => { setBizDate(e.target.value); load(e.target.value); }}
          />
          <button className="ma-hero-refresh" onClick={() => load(bizDate)} aria-label="Refresh dashboard">
            <Icon name="refresh" size={15} /> Refresh
          </button>
        </div>
      </section>

      {error && <div className="alert alert-err" role="alert">{error}</div>}

      {/* Row 1: Vibrant Executive KPI Tiles (Real DB Metrics) */}
      <section className="kpi-row-6" aria-label="Key performance indicators">
        <div className="kpi-tile kpi-blue">
          <div className="kpi-tile-main">
            <span className="kpi-tile-ico"><Icon name="parking" size={22} /></span>
            <div>
              <div className="kpi-tile-val">{o.active_sessions}</div>
              <div className="kpi-tile-lbl">Vehicles Parked</div>
            </div>
          </div>
          <div className="kpi-tile-foot">
            <span className="kpi-pill">{o.paid} paid · {o.monthly} mo</span>
            <MiniSparkline values={entriesSpark} />
          </div>
        </div>

        <div className="kpi-tile kpi-green">
          <div className="kpi-tile-main">
            <span className="kpi-tile-ico"><Icon name="grid" size={22} /></span>
            <div>
              <div className="kpi-tile-val">{o.available}</div>
              <div className="kpi-tile-lbl">Available Spaces</div>
            </div>
          </div>
          <div className="kpi-tile-foot">
            <span className="kpi-pill">{usable} usable</span>
            <MiniSparkline values={exitsSpark} />
          </div>
        </div>

        <div className="kpi-tile kpi-royal">
          <div className="kpi-tile-main">
            <span className="kpi-tile-ico"><Icon name="carIn" size={22} /></span>
            <div>
              <div className="kpi-tile-val">{d.entered_today}</div>
              <div className="kpi-tile-lbl">Today's Entries</div>
            </div>
          </div>
          <div className="kpi-tile-foot">
            <span className="kpi-pill">Comp: {d.complimentary_today ?? 0}</span>
            <MiniSparkline values={entriesSpark} />
          </div>
        </div>

        <div className="kpi-tile kpi-indigo">
          <div className="kpi-tile-main">
            <span className="kpi-tile-ico"><Icon name="carOut" size={22} /></span>
            <div>
              <div className="kpi-tile-val">{d.exited_today}</div>
              <div className="kpi-tile-lbl">Today's Exits</div>
            </div>
          </div>
          <div className="kpi-tile-foot">
            <span className="kpi-pill">Monthly: {d.monthly?.active ?? 0}</span>
            <MiniSparkline values={exitsSpark} />
          </div>
        </div>

        <div className="kpi-tile kpi-gold">
          <div className="kpi-tile-main">
            <span className="kpi-tile-ico"><Icon name="dollar" size={22} /></span>
            <div>
              <div className="kpi-tile-val kpi-val-money">
                {finRestricted ? 'Restricted' : `${cur} ${(rev?.today || 0).toLocaleString('en-KE')}`}
              </div>
              <div className="kpi-tile-lbl">Today's Revenue</div>
            </div>
          </div>
          <div className="kpi-tile-foot">
            <span className="kpi-pill">
              {finRestricted ? 'No access' : revDelta != null ? `${revDelta >= 0 ? '↑ +' : '↓ '}${revDelta}% vs yday` : 'Verified'}
            </span>
            {!finRestricted && <MiniSparkline values={revSpark} />}
          </div>
        </div>

        <div className="kpi-tile kpi-red">
          <div className="kpi-tile-main">
            <span className="kpi-tile-ico"><Icon name="alert" size={22} /></span>
            <div>
              <div className="kpi-tile-val">
                {finRestricted ? '—' : (rev?.outstanding_count || 0)}
              </div>
              <div className="kpi-tile-lbl">Outstanding</div>
            </div>
          </div>
          <div className="kpi-tile-foot">
            <span className="kpi-pill">
              {finRestricted ? 'Restricted' : fmtMoney(rev?.outstanding || 0, cur)}
            </span>
          </div>
        </div>
      </section>

      {/* Row 2: Revenue Trend + Payment Methods + Occupancy + Alerts */}
      <section className="dash-row-mid">
        {/* Revenue Trend Card */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="chart" size={18} /> Revenue Trend</h3>
            {!finRestricted && (
              <div className="seg-pills" role="tablist" aria-label="Revenue trend range">
                {(['7', '30', '90'] as const).map(r => (
                  <button
                    key={r}
                    role="tab"
                    aria-selected={revRange === r}
                    className={`seg-pill ${revRange === r ? 'on' : ''}`}
                    onClick={() => setRevRange(r)}
                  >
                    {r} Days
                  </button>
                ))}
              </div>
            )}
          </div>
          {finRestricted
            ? <div className="dash-empty-box">Financial revenue analytics require finance role permissions.</div>
            : <RevenueAreaChart points={chartPoints} cur={cur} />}
        </div>

        {/* Payment Methods Card */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="card" size={18} /> Payment Methods</h3>
          </div>
          {finRestricted
            ? <div className="dash-empty-box">Restricted to authorized finance roles.</div>
            : <PaymentDonut cash={rev?.cash || 0} mpesa={rev?.mpesa || 0} card={rev?.card || 0} total={rev?.today || 0} cur={cur} />}
        </div>

        {/* Parking Occupancy Card */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="parking" size={18} /> Parking Occupancy</h3>
          </div>
          <div className="occ-card-body">
            <div className="occ-ring-wrap">
              <svg viewBox="0 0 112 112" className="occ-ring-svg" role="img" aria-label={`${occPct}% occupancy`}>
                <circle cx="56" cy="56" r={OR} fill="none" stroke="#E8ECF2" strokeWidth="13" />
                <circle
                  cx="56" cy="56" r={OR} fill="none" stroke={occColor} strokeWidth="13"
                  strokeDasharray={`${occDash} ${OC}`} strokeLinecap="round" transform="rotate(-90 56 56)"
                />
              </svg>
              <div className="occ-ring-center">
                <b>{occPct}%</b>
                <span>Occupancy</span>
              </div>
            </div>
            <div className="occ-card-stats">
              <div><span>Total Capacity</span><b>{usable}</b></div>
              <div><span>Occupied</span><b style={{ color: '#D64545' }}>{o.occupied}</b></div>
              <div><span>Available</span><b style={{ color: '#16865B' }}>{o.available}</b></div>
            </div>
          </div>
        </div>

        {/* Management Alerts Card */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="bell" size={18} /> Management Alerts</h3>
            <Link to="/notifications" className="dash-link">View All &rarr;</Link>
          </div>
          {alerts.length === 0 ? (
            <div className="alerts-empty">
              <Icon name="check" size={22} />
              <span>All systems nominal. No pending alerts.</span>
            </div>
          ) : (
            <div className="mgmt-alerts">
              {alerts.slice(0, 4).map(a => (
                <Link key={a.id} to={a.link} className={`mgmt-alert is-${a.severity}`}>
                  <span className="mgmt-alert-ico"><Icon name={a.severity === 'critical' ? 'alert' : 'bell'} size={15} /></span>
                  <div className="mgmt-alert-txt">
                    <b>{a.title}</b>
                    <span>{a.message}</span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Row 3: Recent Activity + Quick Actions + Monthly Subscription Performance */}
      <section className="dash-row-bot">
        {/* Recent Activity */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="clock" size={18} /> Recent Activity</h3>
            {has('sessions.view') && <Link to="/parking" className="dash-link">View All &rarr;</Link>}
          </div>
          {recent.length === 0 ? (
            <div className="dash-empty-box">No recent vehicle activity recorded yet.</div>
          ) : (
            <div className="ra-list">
              {recent.map((r: any) => {
                const isExit = r.status === 'exited';
                return (
                  <div key={r.id} className="ra-row">
                    <span className="ra-plate">{r.registration}</span>
                    <span className={`ra-pill ${isExit ? 'is-exit' : 'is-entry'}`}>
                      {isExit ? 'Exit' : 'Entry'}
                    </span>
                    <span className="ra-desc">
                      {isExit && r.actual_paid > 0
                        ? `Paid ${fmtMoney(r.actual_paid, cur)}`
                        : (r.category_name || 'Parking')}
                    </span>
                    <span className="ra-time">{fmtShortTime(isExit ? r.exit_time : r.entry_time)}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Quick Actions */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="sliders" size={18} /> Quick Actions</h3>
          </div>
          <div className="qa-grid-6">
            {quickActions.map(a => (
              <Link key={a.to + a.label} to={a.to} className={`qa-tile qa-${a.style}`}>
                <Icon name={a.icon} size={22} />
                <span>{a.label}</span>
              </Link>
            ))}
          </div>
        </div>

        {/* Monthly Subscription Performance */}
        <div className="dash-card">
          <div className="dash-card-head">
            <h3><Icon name="calendar" size={18} /> Monthly Subscription Performance</h3>
            <div className="sub-legend">
              <span><i style={{ background: '#203D65' }} />Active</span>
              <span><i style={{ background: '#C9A44C' }} />Expiring</span>
            </div>
          </div>
          {subBuckets.every(b => b.active === 0 && b.expiring === 0) ? (
            <div className="dash-empty-box">No monthly subscriptions recorded for this month yet.</div>
          ) : (
            <div className="sub-bars">
              {subBuckets.map(b => (
                <div key={b.label} className="sub-col">
                  <div className="sub-pair">
                    <div className="sub-bar-wrap">
                      <small>{b.active}</small>
                      <i className="sub-b-active" style={{ height: `${Math.max(4, Math.round((b.active / subMax) * 100))}%` }} />
                    </div>
                    <div className="sub-bar-wrap">
                      <small>{b.expiring}</small>
                      <i className="sub-b-exp" style={{ height: `${Math.max(4, Math.round((b.expiring / subMax) * 100))}%` }} />
                    </div>
                  </div>
                  <span className="sub-lbl">{b.label}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
