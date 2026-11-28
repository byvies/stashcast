import { useState, useEffect } from 'react';
import { supabase } from './supabase';
import Dashboard from './Dashboard';
import Forecast from './Forecast';
import Inventory from './Inventory';
import MarkupConfig from './MarkupConfig';
import SalesImport from './SalesImport';
import POS from './POS';
import Settings from './Settings';
import Login from './Login';
import FloatingAI from './FloatingAI';

const MANAGER_NAV = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'forecast', label: 'Demand Forecast' },
  { id: 'inventory', label: 'Inventory List' },
  { id: 'markup', label: 'Markup Configuration' },
  { id: 'sales-import', label: 'Sales Import' },
  { id: 'pos', label: 'POS / Sales' },
  { id: 'settings', label: 'Settings' },
];

const SALESMAN_NAV = [
  { id: 'pos', label: 'POS / Sales' },
  { id: 'settings', label: 'Settings' },
];

export default function App() {
  const [session, setSession] = useState(null);
  const [role, setRole] = useState(null);
  const [activePage, setActivePage] = useState('dashboard');
  const [forecastTarget, setForecastTarget] = useState(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('stashcast_theme') || 'light';
  });

  // Apply light/dark theme globally whenever it changes
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('stashcast_theme', theme);
  }, [theme]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      if (session) fetchUserRole(session.user.email);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setSession(session);
      if (session) {
        fetchUserRole(session.user.email);
      } else {
        setRole(null);
        setIsSidebarOpen(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  async function fetchUserRole(email) {
    const { data } = await supabase
      .from('Salesman')
      .select('role')
      .eq('email', email)
      .single();

    if (data) {
      setRole(data.role);
      setActivePage(data.role === 'Manager' ? 'dashboard' : 'pos');
    }
  }

  async function handleLogout() {
    setIsSidebarOpen(false);
    await supabase.auth.signOut();
  }

  function navigateTo(pageId, productName = null) {
    if (productName) setForecastTarget(productName);
    setActivePage(pageId);
    setIsSidebarOpen(false);
  }

  if (!session) {
    return <Login />;
  }

  if (!role) {
    return (
      <div style={{ fontFamily: 'system-ui, sans-serif', padding: '40px', textAlign: 'center', color: 'var(--text-muted)' }}>
        Loading workspace...
      </div>
    );
  }

  const navItems = role === 'Manager' ? MANAGER_NAV : SALESMAN_NAV;
  const currentTitle = navItems.find((item) => item.id === activePage)?.label || 'StashCast';

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', minHeight: '100vh', background: 'var(--bg-app)', color: 'var(--text-primary)' }}>
      {/* Top Header Bar */}
      <header style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: '14px 20px',
        background: 'var(--bg-card)',
        borderBottom: '1px solid var(--border-color)',
        position: 'sticky',
        top: 0,
        zIndex: 100
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <button
            onClick={() => setIsSidebarOpen(true)}
            aria-label="Open menu"
            style={{
              background: 'var(--bg-card)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              padding: '6px 10px',
              fontSize: '18px',
              cursor: 'pointer',
              lineHeight: 1
            }}
          >
            ☰
          </button>
          <div>
            <span style={{ fontWeight: 'bold', fontSize: '18px', color: 'var(--text-primary)' }}>StashCast</span>
            <span style={{ margin: '0 8px', color: 'var(--border-color)' }}>|</span>
            <span style={{ fontSize: '14px', color: 'var(--text-secondary)', fontWeight: 500 }}>{currentTitle}</span>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
          {/* Quick Theme Toggle Button */}
          <button
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            title="Toggle Light / Dark Mode"
            style={{
              cursor: 'pointer',
              padding: '6px 10px',
              background: 'var(--bg-subtle)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              fontSize: '13px'
            }}
          >
            {theme === 'light' ? '🌙' : '☀️'}
          </button>

          <span style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>
            Role: <strong style={{ color: 'var(--text-primary)' }}>{role}</strong>
          </span>
          <button
            onClick={handleLogout}
            style={{
              cursor: 'pointer',
              padding: '6px 12px',
              background: 'var(--bg-subtle)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-color)',
              borderRadius: '6px',
              fontSize: '13px'
            }}
          >
            Logout
          </button>
        </div>
      </header>

      {/* Slide-Out Burger Sidebar + Backdrop */}
      {isSidebarOpen && (
        <div
          onClick={() => setIsSidebarOpen(false)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.5)',
            zIndex: 200
          }}
        >
          <aside
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '260px',
              height: '100%',
              background: 'var(--bg-card)',
              padding: '20px',
              boxSizing: 'border-box',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              boxShadow: '4px 0 20px rgba(0, 0, 0, 0.25)'
            }}
          >
            <div>
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingBottom: '16px',
                marginBottom: '16px',
                borderBottom: '1px solid var(--border-color)'
              }}>
                <strong style={{ fontSize: '18px', color: 'var(--text-primary)' }}>StashCast Menu</strong>
                <button
                  onClick={() => setIsSidebarOpen(false)}
                  aria-label="Close menu"
                  style={{
                    background: 'transparent',
                    border: 'none',
                    fontSize: '18px',
                    cursor: 'pointer',
                    color: 'var(--text-muted)'
                  }}
                >
                  ✕
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {navItems.map((item) => {
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => navigateTo(item.id)}
                      style={{
                        textAlign: 'left',
                        padding: '11px 14px',
                        borderRadius: '8px',
                        border: 'none',
                        cursor: 'pointer',
                        fontSize: '14px',
                        fontWeight: isActive ? 'bold' : 500,
                        background: isActive ? (theme === 'dark' ? '#312e81' : '#eef2ff') : 'transparent',
                        color: isActive ? (theme === 'dark' ? '#e0e7ff' : '#4338ca') : 'var(--text-secondary)'
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div style={{ borderTop: '1px solid var(--border-color)', paddingTop: '14px' }}>
              <div style={{ fontSize: '12px', color: 'var(--text-muted)', marginBottom: '10px', wordBreak: 'break-word' }}>
                Signed in as <strong style={{ color: 'var(--text-primary)' }}>{session.user.email}</strong>
              </div>
              <button
                onClick={handleLogout}
                style={{
                  width: '100%',
                  padding: '9px',
                  background: '#fef2f2',
                  color: '#b91c1c',
                  border: '1px solid #fecaca',
                  borderRadius: '6px',
                  cursor: 'pointer',
                  fontWeight: 'bold',
                  fontSize: '13px'
                }}
              >
                Logout
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Page Content */}
      <main style={{ padding: '24px', maxWidth: '1280px', margin: '0 auto' }}>
        {role === 'Manager' ? (
          <>
            {activePage === 'dashboard' && <Dashboard onNavigate={navigateTo} />}
            {activePage === 'forecast' && <Forecast initialProduct={forecastTarget} />}
            {activePage === 'inventory' && <Inventory onNavigate={navigateTo} />}
            {activePage === 'markup' && <MarkupConfig />}
            {activePage === 'sales-import' && <SalesImport />}
            {activePage === 'pos' && <POS />}
            {activePage === 'settings' && (
              <Settings session={session} role={role} theme={theme} onThemeChange={setTheme} />
            )}
          </>
        ) : (
          <>
            {activePage === 'pos' && <POS />}
            {activePage === 'settings' && (
              <Settings session={session} role={role} theme={theme} onThemeChange={setTheme} />
            )}
          </>
        )}
      </main>

      {/* Global Floating AI Button (Manager only) */}
      {role === 'Manager' && <FloatingAI />}
    </div>
  );
}