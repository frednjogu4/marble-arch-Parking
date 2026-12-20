import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { get, post, BUSINESS_TIMEZONE, listOutbox, onOutboxChange, syncOutbox, removeOutbox, type OutboxItem } from '../api';
import { useToast, Modal, Field, Badge } from '../ui';
import { Icon } from './Icons';
import type { HotelSettings } from '../types';

const SettingsCtx = createContext<HotelSettings>(null as any);
export const useSettings = () => useContext(SettingsCtx);

interface NavItem { to: string; label: string; icon?: string; perms: string[]; matchEnd?: boolean }
interface NavGroup { id: string; title: string; icon: string; items: NavItem[] }

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'ops',
    title: 'Parking Operations',
    icon: 'carIn',
    items: [
      { to: '/entry', label: 'Vehicle Entry', perms: ['sessions.entry'] },
      { to: '/exit', label: 'Vehicle Exit', perms: ['sessions.exit'] },
      { to: '/live', label: 'Live Parking', perms: ['spaces.view', 'sessions.view'] },
      { to: '/parking', label: 'Parking Records', perms: ['sessions.view'] }
    ]
  },
  {
    id: 'customers',
    title: 'Customers & Permits',
    icon: 'users',
    items: [
      { to: '/customers', label: 'Customers', perms: ['customers.view'] },
      { to: '/monthly', label: 'Monthly Parking', perms: ['monthly.view'] },
      { to: '/validations?type=guest', label: 'Hotel Guests', perms: ['validations.view'] },
      { to: '/promotions?tab=comp', label: 'Complimentary Parking', perms: ['complimentary.view', 'discounts.apply', 'promotions.manage'] }
    ]
  },
  {
    id: 'finance',
    title: 'Financial Management',
    icon: 'card',
    items: [
      { to: '/payments', label: 'Payments', perms: ['payments.view'] },
      { to: '/billing', label: 'Billing', perms: ['billing.view'] },
      { to: '/settlement', label: 'Settlements', perms: ['settlement.view'] },
      { to: '/reconciliation', label: 'Reconciliation', perms: ['recon.view'] }
    ]
  },
  {
    id: 'control',
    title: 'Management & Control',
    icon: 'chart',
    items: [
      { to: '/daily', label: 'Daily Reports', perms: ['reports.view', 'access.view'] },
      { to: '/shifts', label: 'Shift Management', perms: ['shifts.view'] },
      { to: '/reports', label: 'Reports & Analytics', perms: ['reports.view'] },
      { to: '/audit', label: 'Audit Logs', perms: ['audit.view'] }
    ]
  },
  {
    id: 'admin',
    title: 'System Administration',
    icon: 'settings',
    items: [
      { to: '/users', label: 'Users and Roles', perms: ['users.view'] },
      { to: '/access', label: 'Access Control', perms: ['access.view'] },
      { to: '/rates', label: 'Parking Rates', perms: ['settings.view'] },
      { to: '/promotions', label: 'Promotions', perms: ['discounts.apply', 'promotions.manage'] },
      { to: '/settings', label: 'Settings', perms: ['settings.view'] },
      { to: '/backups', label: 'Backup Management', perms: ['settings.manage'] }
    ]
  }
];

function ChangePassword({ onClose }: { onClose: () => void }) {
  const [cur, setCur] = useState('');
  const [nw, setNw] = useState('');
  const [cf, setCf] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { refresh } = useAuth();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nw !== cf) { toast('New passwords do not match', 'err'); return; }
    setBusy(true);
    try {
      await post('/api/auth/change-password', { current_password: cur, new_password: nw });
      toast('Password changed — other sessions revoked', 'ok');
      await refresh();
      onClose();
    } catch (err: any) { toast(err.message, 'err'); }
    finally { setBusy(false); }
  };
  return (
    <Modal title="Change password" onClose={onClose}>
      <form onSubmit={submit} className="form">
        <Field label="Current password"><input type="password" className="input" value={cur} onChange={e => setCur(e.target.value)} required /></Field>
        <Field label="New password (min 8 characters)"><input type="password" className="input" value={nw} onChange={e => setNw(e.target.value)} required /></Field>
        <Field label="Confirm new password"><input type="password" className="input" value={cf} onChange={e => setCf(e.target.value)} required /></Field>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </Modal>
  );
}

function OutboxModal({ items, onSync, onClose }: { items: OutboxItem[]; onSync: () => void; onClose: () => void }) {
  return (
    <Modal title={`Pending offline sync (${items.length})`} onClose={onClose} wide>
      <p className="muted">Records queued while offline have <b>not</b> been confirmed by the server yet. Replay uses idempotency keys to avoid duplicate charges.</p>
      {items.length === 0 ? <p className="muted">Outbox is empty — all records are synced.</p> : (
        <table className="table table-sm">
          <thead><tr><th>Action</th><th>Endpoint</th><th>Status</th><th>Attempts</th><th>Detail</th><th></th></tr></thead>
          <tbody>
            {items.map(it => (
              <tr key={it.id}>
                <td><b>{it.label}</b></td>
                <td className="muted">{it.method} {it.path}</td>
                <td><Badge tone={it.status === 'failed' || it.status === 'conflict' ? 'err' : 'warn'}>{it.status}</Badge></td>
                <td>{it.attempts}</td>
                <td className="muted">{it.error || 'Waiting to sync'}</td>
                <td><button className="btn btn-sm btn-danger" onClick={() => removeOutbox(it.id)}>Discard</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="btn-row" style={{ marginTop: 12 }}>
        <button className="btn btn-primary" onClick={onSync} disabled={items.length === 0}>Retry sync now</button>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function formatNairobiClock(d: Date) {
  const date = d.toLocaleDateString('en-GB', {
    timeZone: BUSINESS_TIMEZONE, weekday: 'short', day: '2-digit', month: 'short', year: 'numeric'
  });
  const time = d.toLocaleTimeString('en-GB', {
    timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false
  });
  return { date, time: `${time} EAT` };
}

function HotelCrownMark() {
  return (
    <svg width="36" height="32" viewBox="0 0 48 40" fill="none" aria-hidden="true">
      <rect x="6" y="16" width="8" height="20" rx="1" fill="#C9A44C" />
      <rect x="17" y="8" width="14" height="28" rx="1" fill="#E3C46C" />
      <rect x="34" y="14" width="8" height="22" rx="1" fill="#C9A44C" />
      <path d="M17 12L24 3L31 12" stroke="#F4DE9A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M3 36H45" stroke="#C9A44C" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M21 15H27M21 20H27M21 25H27" stroke="#101D35" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export default function Layout() {
  const { user, logout, has, noLogin } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const [settings, setSettings] = useState<HotelSettings | null>(null);
  const [sideOpen, setSideOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    ops: true, customers: true, finance: true, control: true, admin: true
  });
  const [q, setQ] = useState('');
  const [results, setResults] = useState<any | null>(null);
  const [showResults, setShowResults] = useState(false);
  const [notifs, setNotifs] = useState<any>({ stored: [], alerts: [], unread: 0 });
  const [showNotifs, setShowNotifs] = useState(false);
  const [showUser, setShowUser] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [showOutbox, setShowOutbox] = useState(false);
  const [outboxItems, setOutboxItems] = useState<OutboxItem[]>([]);
  const [online, setOnline] = useState(navigator.onLine);
  const [occ, setOcc] = useState<any>(null);
  const [shift, setShift] = useState<any>(null);
  const [clock, setClock] = useState(() => formatNairobiClock(new Date()));
  const searchTimer = useRef<any>(null);

  const loadSettings = async () => {
    try { const r = await get<{ data: HotelSettings }>('/api/settings'); setSettings(r.data); }
    catch {}
  };
  const loadNotifs = async () => {
    try { setNotifs(await get('/api/notifications')); } catch {}
  };
  const loadChips = async () => {
    try {
      const s = await get<any>('/api/spaces?pageSize=1');
      setOcc(s.occupancy);
    } catch {}
    if (has('shifts.view')) {
      try { const sh = await get<any>('/api/shifts/current'); setShift(sh.data); } catch {}
    }
  };

  useEffect(() => {
    loadSettings();
    loadNotifs();
    loadChips();
    setOutboxItems(listOutbox());
    const onSettings = () => loadSettings();
    window.addEventListener('ma:settings', onSettings);
    const onOnline = async () => {
      setOnline(true);
      const r = await syncOutbox();
      if (r.synced) toast(`Synced ${r.synced} offline record(s)`, 'ok');
      if (r.pausedAuth) toast('Offline sync paused — please sign in again.', 'warn');
      if (r.conflicts.length) toast(`${r.conflicts.length} offline conflict(s) require review`, 'err');
      if (r.failed.length) toast(`${r.failed.length} offline record(s) failed — review queue`, 'err');
      loadChips();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    const offOb = onOutboxChange(() => setOutboxItems(listOutbox()));
    const timer = setInterval(() => { loadNotifs(); loadChips(); }, 60000);
    const clk = setInterval(() => setClock(formatNairobiClock(new Date())), 1000);
    return () => {
      window.removeEventListener('ma:settings', onSettings);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      offOb();
      clearInterval(timer);
      clearInterval(clk);
    };
  }, []);

  useEffect(() => {
    clearTimeout(searchTimer.current);
    if (!q.trim()) { setResults(null); return; }
    searchTimer.current = setTimeout(async () => {
      try {
        const r = await get<any>(`/api/search?q=${encodeURIComponent(q.trim())}`);
        setResults(r);
        setShowResults(true);
      } catch {}
    }, 250);
  }, [q]);

  const doSync = async () => {
    const r = await syncOutbox();
    if (r.synced) toast(`Synced ${r.synced} record(s)`, 'ok');
    if (r.pausedAuth) toast('Sync paused — sign in again to keep queued records safe.', 'warn');
    if (r.conflicts.length) toast(`${r.conflicts.length} conflict(s) require review`, 'err');
    if (r.failed.length) toast(`${r.failed.length} item(s) failed — review queue`, 'err');
    if (!r.synced && !r.failed.length && !r.conflicts.length && !r.pausedAuth) toast('Outbox is empty', 'info');
    loadChips();
  };

  const toggleGroup = (id: string) => setOpenGroups(g => ({ ...g, [id]: !g[id] }));

  const visibleGroups = NAV_GROUPS
    .map(g => ({ ...g, items: g.items.filter(n => has(...n.perms)) }))
    .filter(g => g.items.length > 0);

  const curFull = loc.pathname + loc.search;
  let bcGroup = 'Dashboard';
  let bcPage = 'Overview';
  if (loc.pathname !== '/') {
    bcGroup = 'Workspace';
    bcPage = loc.pathname.replace('/', '');
    for (const g of visibleGroups) {
      const exact = g.items.find(it => it.to === curFull || (it.to === loc.pathname && !loc.search));
      if (exact) { bcGroup = g.title; bcPage = exact.label; break; }
      const base = g.items.find(it => it.to.split('?')[0] === loc.pathname);
      if (base) { bcGroup = g.title; bcPage = base.label; }
    }
    if (loc.pathname === '/notifications') { bcGroup = 'Overview'; bcPage = 'Notifications'; }
  }

  const outboxCount = outboxItems.length;
  const outboxIssues = outboxItems.filter(i => i.status === 'failed' || i.status === 'conflict').length;
  const initials = (user?.full_name || 'MA').split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  return (
    <SettingsCtx.Provider value={settings as any}>
      <div className={`ma-shell ${collapsed ? 'is-collapsed' : ''}`}>
        {sideOpen && <div className="ma-backdrop no-print" onClick={() => setSideOpen(false)} />}

        {/* Deep Navy Luxury Sidebar */}
        <aside className={`ma-sidebar no-print ${sideOpen ? 'open' : ''} ${collapsed ? 'collapsed' : ''}`} aria-label="Primary navigation">
          <div className="ma-brand">
            {settings?.logo_data
              ? <img src={settings.logo_data} alt="Marble Arch Hotel logo" className="ma-brand-logo" />
              : <HotelCrownMark />}
            {!collapsed && (
              <>
                <div className="ma-brand-name">MARBLE ARCH</div>
                <div className="ma-brand-sub">HOTEL NAIROBI</div>
                <div className="ma-brand-tag">Experience Excellence</div>
              </>
            )}
          </div>

          <nav className="ma-nav">
            {has('dashboard.view') && (
              <NavLink
                to="/"
                end
                className={({ isActive }) => 'ma-nav-top' + (isActive ? ' active' : '')}
                title={collapsed ? 'Dashboard' : undefined}
                onClick={() => setSideOpen(false)}
              >
                <Icon name="dashboard" size={18} />
                {!collapsed && <span>Dashboard</span>}
              </NavLink>
            )}

            {visibleGroups.map(g => {
              const isOpen = collapsed ? false : Boolean(openGroups[g.id]);
              const groupHasActive = g.items.some(it => it.to === curFull || it.to.split('?')[0] === loc.pathname);
              return (
                <div key={g.id} className="ma-group">
                  <button
                    type="button"
                    className={`ma-group-btn ${groupHasActive ? 'has-active' : ''}`}
                    title={collapsed ? g.title : undefined}
                    onClick={() => {
                      if (collapsed) { setCollapsed(false); setOpenGroups(o => ({ ...o, [g.id]: true })); }
                      else toggleGroup(g.id);
                    }}
                  >
                    <span className="ma-group-icon"><Icon name={g.icon} size={17} /></span>
                    {!collapsed && (
                      <>
                        <span className="ma-group-title">{g.title}</span>
                        <span className={`ma-chev ${isOpen ? 'open' : ''}`}><Icon name="chevronRight" size={14} /></span>
                      </>
                    )}
                  </button>
                  {isOpen && (
                    <div className="ma-group-items">
                      {g.items.map(it => {
                        const active = it.to === curFull || (it.to === loc.pathname && !loc.search);
                        return (
                          <NavLink
                            key={it.to + it.label}
                            to={it.to}
                            className={() => 'ma-sub-link' + (active ? ' active' : '')}
                            onClick={() => setSideOpen(false)}
                          >
                            {it.label}
                          </NavLink>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </nav>

          {!collapsed && (
            <div className="ma-side-foot">
              <div className="ma-side-rule" />
              <div className="ma-side-motto">— Marble Arch Hotel Nairobi</div>
            </div>
          )}
        </aside>

        {/* Main Column */}
        <div className="ma-main">
          {/* Clean White Topbar */}
          <header className="ma-topbar no-print">
            <div className="ma-tb-left">
              <button
                className="ma-icon-btn"
                onClick={() => {
                  if (window.innerWidth <= 900) setSideOpen(s => !s);
                  else setCollapsed(c => !c);
                }}
                aria-label="Toggle sidebar"
              >
                <Icon name="menu" size={20} />
              </button>
              <nav className="ma-crumb" aria-label="Breadcrumb">
                <span className="ma-crumb-root">{bcGroup}</span>
                <span className="ma-crumb-sep">&rsaquo;</span>
                <span className="ma-crumb-cur">{bcPage}</span>
              </nav>
            </div>

            <div className="ma-search-wrap">
              <span className="ma-search-ico"><Icon name="search" size={16} /></span>
              <input
                className="ma-search-input"
                placeholder="Search vehicles, customers, or transactions…"
                aria-label="Global search"
                value={q}
                onChange={e => setQ(e.target.value)}
                onFocus={() => results && setShowResults(true)}
                onBlur={() => setTimeout(() => setShowResults(false), 200)}
              />
              {showResults && results && (
                <div className="search-drop">
                  {results.sessions?.map((s: any) => (
                    <div key={'s' + s.id} className="search-row" onMouseDown={() => { nav(`/parking?ticket=${s.ticket_no}`); setShowResults(false); }}>
                      <b>{s.registration}</b> <span className="muted">{s.ticket_no} · {s.status}</span>
                    </div>
                  ))}
                  {results.customers?.map((c: any) => (
                    <div key={'c' + c.id} className="search-row" onMouseDown={() => { nav(`/customers?q=${encodeURIComponent(c.name)}`); setShowResults(false); }}>
                      <b>{c.name}</b> <span className="muted">Customer · {c.phone}</span>
                    </div>
                  ))}
                  {results.subscriptions?.map((s: any) => (
                    <div key={'m' + s.id} className="search-row" onMouseDown={() => { nav(`/monthly?q=${s.registration}`); setShowResults(false); }}>
                      <b>{s.registration}</b> <span className="muted">Monthly · {s.customer_name} · {s.status}</span>
                    </div>
                  ))}
                  {results.payments?.map((p: any) => (
                    <div key={'p' + p.id} className="search-row" onMouseDown={() => { nav(`/payments?q=${p.reference}`); setShowResults(false); }}>
                      <b>{p.reference}</b> <span className="muted">{p.method} · {p.amount}</span>
                    </div>
                  ))}
                  {!results.sessions?.length && !results.customers?.length && !results.subscriptions?.length && !results.payments?.length && (
                    <div className="search-row muted">No matching records</div>
                  )}
                </div>
              )}
            </div>

            <div className="ma-tb-right">
              {outboxCount > 0 && (
                <button
                  className={`ma-sync-pill ${outboxIssues ? 'is-err' : 'is-warn'}`}
                  onClick={() => setShowOutbox(true)}
                  title="Review offline queue"
                >
                  <Icon name="refresh" size={14} /> {outboxCount} queued
                </button>
              )}

              <div className={`ma-status-block ${online ? 'is-ok' : 'is-off'}`}>
                <span className="ma-status-dot" />
                <div className="ma-status-text">
                  <b>{online ? 'Online' : 'Offline'}</b>
                  <span>{online ? (shift ? `Shift #${shift.id} Open` : 'All Systems OK') : 'Queued Locally'}</span>
                </div>
              </div>

              <div className="ma-clock" title="Africa/Nairobi (EAT)">
                <Icon name="calendar" size={16} />
                <div>
                  <b>{clock.date}</b>
                  <span>{clock.time}</span>
                </div>
              </div>

              <div className="bell-wrap">
                <button className="ma-icon-btn ma-bell" onClick={() => { setShowNotifs(!showNotifs); setShowUser(false); }} aria-label="Notifications">
                  <Icon name="bell" size={19} />
                  {notifs.unread > 0 && <span className="ma-bell-badge">{notifs.unread > 99 ? '99+' : notifs.unread}</span>}
                </button>
                {showNotifs && (
                  <div className="drop">
                    <div className="drop-head"><b>Notifications</b>
                      <span>
                        <button className="link" onClick={async () => { await post('/api/notifications/read-all'); loadNotifs(); }}>Mark read</button>
                        {' · '}<button className="link" onClick={() => { nav('/notifications'); setShowNotifs(false); }}>View all</button>
                      </span>
                    </div>
                    {[...(notifs.alerts || []), ...(notifs.stored || []).filter((n: any) => !n.read_at)].slice(0, 8).map((n: any) => (
                      <div key={n.id} className="drop-row"><b>{n.title}</b><div className="muted">{n.message}</div></div>
                    ))}
                    {notifs.unread === 0 && <div className="drop-row muted">No new notifications</div>}
                  </div>
                )}
              </div>

              <div className="bell-wrap">
                <button className="ma-user-btn" onClick={() => { setShowUser(!showUser); setShowNotifs(false); }} aria-label="Account menu">
                  <span className="ma-avatar">{initials}</span>
                  <span className="ma-user-meta">
                    <b>{user?.full_name || 'User'}</b>
                    <span>{user?.role_name || ''}</span>
                  </span>
                </button>
                {showUser && (
                  <div className="drop drop-right">
                    <div className="drop-row">
                      <b>{user?.full_name}</b>
                      <div className="muted">@{user?.username} · {user?.role_name}</div>
                      {occ && <div className="muted" style={{ marginTop: 4 }}>{occ.available}/{occ.usable_capacity ?? occ.total} bays free</div>}
                    </div>
                    <div className="drop-row"><button className="link" onClick={() => { setShowPw(true); setShowUser(false); }}>Change password</button></div>
                    {!noLogin && <div className="drop-row"><button className="link" onClick={logout}>Sign out</button></div>}
                  </div>
                )}
              </div>
            </div>
          </header>

          {!Array.isArray(user?.permissions) && (
            <div className="pw-banner no-print" role="alert">
              Your account permissions were not returned by the parking API. Ask your administrator to connect the correct backend, then sign in again.
            </div>
          )}
          {Array.isArray(user?.permissions) && user.permissions.length === 0 && (
            <div className="pw-banner no-print" role="alert">
              Your account has no assigned permissions. Ask an administrator to review your access.
            </div>
          )}
          {!noLogin && user?.must_change_password === 1 && (
            <div className="pw-banner no-print">
              Security notice: You are using a temporary password. <button className="link" onClick={() => setShowPw(true)}>Change it now</button>.
            </div>
          )}

          <main className="ma-content">
            <Outlet />
          </main>

          <footer className="ma-footer no-print">
            <div className="ma-foot-left">
              <span className="ma-foot-pin">●</span>
              <b>Marble Arch Hotel, Nairobi</b>
              <span className="ma-foot-sep">|</span>
              <span>A Legacy of Hospitality</span>
            </div>
            <div className="ma-foot-right">
              <span className={`ma-foot-pill ${online ? 'ok' : 'warn'}`}>
                {online ? '✓ System Online' : 'Offline Mode'}
              </span>
              <span className="ma-foot-sec">Enterprise Parking Platform</span>
            </div>
          </footer>

          <nav className="bottom-nav no-print" aria-label="Mobile quick navigation">
            {has('dashboard.view') && <NavLink to="/" end><Icon name="dashboard" size={19} /><span>Home</span></NavLink>}
            {has('sessions.entry') && <NavLink to="/entry"><Icon name="carIn" size={19} /><span>Entry</span></NavLink>}
            {has('sessions.exit') && <NavLink to="/exit"><Icon name="carOut" size={19} /><span>Exit</span></NavLink>}
            <NavLink to="/live"><Icon name="grid" size={19} /><span>Bays</span></NavLink>
            <NavLink to="/parking"><Icon name="parking" size={19} /><span>Records</span></NavLink>
          </nav>
        </div>
      </div>
      {showPw && <ChangePassword onClose={() => setShowPw(false)} />}
      {showOutbox && <OutboxModal items={outboxItems} onSync={doSync} onClose={() => setShowOutbox(false)} />}
    </SettingsCtx.Provider>
  );
}
