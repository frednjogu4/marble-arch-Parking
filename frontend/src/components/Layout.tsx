import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { get, post, listOutbox, onOutboxChange, syncOutbox, removeOutbox, type OutboxItem } from '../api';
import { useToast, Modal, Field, Badge } from '../ui';
import { Icon } from './Icons';
import type { HotelSettings } from '../types';

// ---------- settings context ----------
const SettingsCtx = createContext<HotelSettings>(null as any);
export const useSettings = () => useContext(SettingsCtx);

interface NavItem { to: string; label: string; icon: string; perms: string[]; matchEnd?: boolean }
interface NavGroup { code: string; title: string; items: NavItem[] }

const NAV_GROUPS: NavGroup[] = [
  {
    code: '01',
    title: 'OVERVIEW',
    items: [
      { to: '/', label: 'Dashboard', icon: 'dashboard', perms: ['dashboard.view'], matchEnd: true },
      { to: '/notifications', label: 'Notifications', icon: 'bell', perms: ['notifications.view', 'dashboard.view'] }
    ]
  },
  {
    code: '02',
    title: 'GATE OPERATIONS',
    items: [
      { to: '/entry', label: 'Vehicle Entry', icon: 'carIn', perms: ['sessions.entry'] },
      { to: '/exit', label: 'Vehicle Exit', icon: 'carOut', perms: ['sessions.exit'] },
      { to: '/live', label: 'Live Parking', icon: 'grid', perms: ['spaces.view', 'sessions.view'] },
      { to: '/validations', label: 'Validations', icon: 'ticket', perms: ['validations.view'] },
      { to: '/parking', label: 'Ticket Lookup', icon: 'parking', perms: ['sessions.view'] }
    ]
  },
  {
    code: '03',
    title: 'REVENUE & FINANCE',
    items: [
      { to: '/payments', label: 'Payments', icon: 'card', perms: ['payments.view'] },
      { to: '/shifts', label: 'Shifts', icon: 'clock', perms: ['shifts.view'] },
      { to: '/reconciliation', label: 'Reconciliation', icon: 'scale', perms: ['recon.view'] },
      { to: '/reports', label: 'Financial Reports', icon: 'chart', perms: ['reports.view'] },
      { to: '/daily', label: 'Daily Report', icon: 'fileText', perms: ['reports.view', 'access.view'] },
      { to: '/promotions', label: 'Promotions', icon: 'tag', perms: ['discounts.apply', 'promotions.manage'] }
    ]
  },
  {
    code: '04',
    title: 'CUSTOMERS',
    items: [
      { to: '/customers', label: 'Customer Records', icon: 'users', perms: ['customers.view'] },
      { to: '/monthly', label: 'Monthly Parking', icon: 'calendar', perms: ['monthly.view'] },
      { to: '/customers?view=history', label: 'Customer History', icon: 'history', perms: ['customers.view', 'sessions.view'] }
    ]
  },
  {
    code: '05',
    title: 'ADMINISTRATION',
    items: [
      { to: '/users', label: 'Users and Roles', icon: 'users', perms: ['users.view'] },
      { to: '/access', label: 'Access Control', icon: 'shield', perms: ['access.view'] },
      { to: '/audit', label: 'Audit Logs', icon: 'fileText', perms: ['audit.view'] }
    ]
  },
  {
    code: '06',
    title: 'CONFIGURATION',
    items: [
      { to: '/settings', label: 'System Settings', icon: 'settings', perms: ['settings.view'] },
      { to: '/billing', label: 'Billing & Invoices', icon: 'receipt', perms: ['billing.view'] },
      { to: '/settlement', label: 'Settlement', icon: 'dollar', perms: ['settlement.view'] },
      { to: '/rates', label: 'Parking Rates', icon: 'tag', perms: ['settings.view'] },
      { to: '/backups', label: 'Backup Management', icon: 'database', perms: ['settings.manage'] }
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
    <Modal title={`Offline Sync Queue (${items.length})`} onClose={onClose} wide>
      <p className="muted" style={{ marginTop: 0 }}>
        Records below are stored locally and have <b>NOT</b> been confirmed by the server yet. Retry when connectivity returns or discard conflicts after reviewing.
      </p>
      {items.length === 0 ? (
        <p className="muted">All records are synchronized.</p>
      ) : (
        <table className="table table-sm">
          <thead><tr><th>Action</th><th>Endpoint</th><th>Status</th><th>Attempts</th><th>Detail</th><th></th></tr></thead>
          <tbody>
            {items.map(it => (
              <tr key={it.id}>
                <td><b>{it.label}</b><div className="muted">{new Date(it.ts).toLocaleString('en-GB')}</div></td>
                <td className="muted">{it.method} {it.path}</td>
                <td><Badge tone={it.status === 'conflict' || it.status === 'failed' ? 'err' : 'warn'}>{it.status}</Badge></td>
                <td>{it.attempts}</td>
                <td className="muted">{it.error || 'Waiting to sync'}</td>
                <td><button className="btn btn-sm btn-danger" onClick={() => removeOutbox(it.id)}>Discard</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="btn-row">
        <button className="btn btn-primary" onClick={onSync} disabled={items.length === 0}>
          <Icon name="refresh" size={14} /> Retry sync now
        </button>
        <button className="btn" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

export default function Layout() {
  const { user, has, logout, noLogin } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [settings, setSettings] = useState<HotelSettings | null>(null);
  const [sideOpen, setSideOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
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
    try {
      const c = await get<any>('/api/shifts/current');
      setShift(c.data);
    } catch {}
  };

  useEffect(() => {
    loadSettings();
    loadNotifs();
    loadChips();
    setOutboxItems(listOutbox());
    const off = onOutboxChange(() => setOutboxItems(listOutbox()));
    const on = () => setOnline(true);
    const offn = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', offn);
    const t = setInterval(() => { loadNotifs(); loadChips(); }, 60000);
    const hs = () => loadSettings();
    window.addEventListener('ma:settings', hs);
    return () => {
      off(); window.removeEventListener('online', on); window.removeEventListener('offline', offn);
      clearInterval(t); window.removeEventListener('ma:settings', hs);
    };
  }, []);

  useEffect(() => {
    clearTimeout(searchTimer.current);
    if (q.trim().length < 2) { setResults(null); return; }
    searchTimer.current = setTimeout(async () => {
      try {
        setResults(await get('/api/search?q=' + encodeURIComponent(q.trim())));
        setShowResults(true);
      } catch {}
    }, 350);
  }, [q]);

  const doSync = async () => {
    const r = await syncOutbox();
    if (r.synced) toast(`Synced ${r.synced} record(s)`, 'ok');
    if (r.pausedAuth) toast('Sync paused — please sign in again to keep queued records safe.', 'warn');
    if (r.conflicts.length) toast(`${r.conflicts.length} conflict(s) require review`, 'err');
    if (r.failed.length) toast(`${r.failed.length} item(s) failed — review queue`, 'err');
    if (!r.synced && !r.failed.length && !r.conflicts.length && !r.pausedAuth) toast('Outbox is empty', 'info');
    loadChips();
  };

  const visibleGroups = NAV_GROUPS
    .map(g => ({ ...g, items: g.items.filter(n => has(...n.perms)) }))
    .filter(g => g.items.length > 0);

  return (
    <SettingsCtx.Provider value={settings as any}>
      <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
        {sideOpen && <div className="sidebar-backdrop no-print" onClick={() => setSideOpen(false)} />}
        <aside className={`sidebar no-print ${sideOpen ? 'open' : ''} ${collapsed ? 'collapsed' : ''}`} aria-label="Primary navigation">
          <div className="brand">
            {settings?.logo_data
              ? <img src={settings.logo_data} alt="Marble Arch Hotel logo" className="brand-logo" />
              : <div className="brand-mark">MA</div>}
            {!collapsed && (
              <div className="brand-text">
                <div className="brand-name">{settings?.hotel_name || 'Marble Arch Hotel'}</div>
                <div className="brand-sub">Command Centre</div>
              </div>
            )}
            <button
              className="collapse-btn"
              onClick={() => setCollapsed(c => !c)}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              <Icon name={collapsed ? 'chevronRight' : 'chevronLeft'} size={16} />
            </button>
          </div>

          <nav className="nav">
            {visibleGroups.map(group => (
              <div key={group.code} className="nav-group">
                {!collapsed && (
                  <div className="nav-group-label">
                    <span className="nav-group-num">{group.code}.</span> {group.title}
                  </div>
                )}
                {group.items.map(n => (
                  <NavLink
                    key={n.to + n.label}
                    to={n.to}
                    end={Boolean(n.matchEnd)}
                    className={({ isActive }) => 'nav-link' + (isActive && !n.to.includes('?') ? ' active' : '')}
                    title={collapsed ? n.label : undefined}
                    onClick={() => setSideOpen(false)}
                  >
                    <span className="nav-icon"><Icon name={n.icon} size={17} /></span>
                    {!collapsed && <span className="nav-label">{n.label}</span>}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>

          <div className="side-foot">
            <div className="side-user-avatar">{user?.full_name?.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}</div>
            {!collapsed && (
              <div className="side-user-meta">
                <div className="side-user-name">{user?.full_name}</div>
                <div className="side-user-role">{user?.role_name}</div>
              </div>
            )}
          </div>
        </aside>

        <div className="main">
          <header className="topbar no-print">
            <button className="icon-btn hamburger" onClick={() => setSideOpen(!sideOpen)} aria-label="Toggle navigation menu">
              <Icon name="menu" size={20} />
            </button>
            <div className="search-wrap">
              <span className="search-icon-svg"><Icon name="search" size={16} /></span>
              <input
                className="input search-input"
                placeholder="Search plate, ticket, customer, phone, ref…"
                aria-label="Global search"
                value={q} onChange={e => setQ(e.target.value)}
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

            <div className="top-chips">
              {!online && (
                <span className="chip chip-err" role="status">
                  <Icon name="wifiOff" size={14} /> Offline
                </span>
              )}
              {occ && (
                <span className="chip chip-bay" title="Available usable parking spaces">
                  <Icon name="parking" size={14} /> {occ.available}/{occ.usable_capacity ?? occ.total} free
                </span>
              )}
              {has('shifts.open', 'shifts.close', 'shifts.view') && (
                <button className={`chip ${shift ? 'chip-ok' : 'chip-warn'}`} onClick={() => nav('/shifts')} title={shift ? 'Shift open' : 'No open shift'}>
                  <Icon name="clock" size={14} /> {shift ? `Shift #${shift.id}` : 'No shift'}
                </button>
              )}
              {outboxItems.length > 0 && (
                <button className="chip chip-warn" onClick={() => setShowOutbox(true)} title="Offline records pending sync — click to review">
                  <Icon name="alert" size={14} /> {outboxItems.length} pending sync
                </button>
              )}
              <div className="bell-wrap">
                <button className="icon-btn" onClick={() => { setShowNotifs(!showNotifs); setShowUser(false); }} aria-label="Notifications">
                  <Icon name="bell" size={19} />
                  {notifs.unread > 0 && <span className="dot">{notifs.unread}</span>}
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
                <button className="user-chip" onClick={() => { setShowUser(!showUser); setShowNotifs(false); }} aria-label="Account menu">
                  {user?.full_name?.split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase()}
                </button>
                {showUser && (
                  <div className="drop drop-right">
                    <div className="drop-row"><b>{user?.full_name}</b><div className="muted">{user?.username} · {user?.role_name}</div></div>
                    <div className="drop-row"><button className="link" onClick={() => { setShowPw(true); setShowUser(false); }}><Icon name="key" size={13} /> Change password</button></div>
                    {!noLogin && <div className="drop-row"><button className="link" onClick={logout}><Icon name="logout" size={13} /> Sign out</button></div>}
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

          <main className="content">
            <Outlet />
          </main>

          <nav className="bottom-nav no-print" aria-label="Mobile quick navigation">
            {has('dashboard.view') && <NavLink to="/" end><Icon name="dashboard" size={19} /><span>Home</span></NavLink>}
            {has('sessions.entry') && <NavLink to="/entry"><Icon name="carIn" size={19} /><span>Entry</span></NavLink>}
            {has('sessions.exit') && <NavLink to="/exit"><Icon name="carOut" size={19} /><span>Exit</span></NavLink>}
            <NavLink to="/live"><Icon name="grid" size={19} /><span>Bays</span></NavLink>
            <NavLink to="/parking"><Icon name="parking" size={19} /><span>Tickets</span></NavLink>
          </nav>
        </div>
      </div>
      {showPw && <ChangePassword onClose={() => setShowPw(false)} />}
      {showOutbox && <OutboxModal items={outboxItems} onSync={doSync} onClose={() => setShowOutbox(false)} />}
    </SettingsCtx.Provider>
  );
}
