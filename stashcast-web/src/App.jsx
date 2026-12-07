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
import './App.css';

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
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [role, setRole] = useState(null);
  const [activePage, setActivePage] = useState('dashboard');
  const [forecastTarget, setForecastTarget] = useState(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);

  const [theme, setTheme] = useState(() => {
    return localStorage.getItem('stashcast_theme') || 'light';
  });

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('stashcast_theme', theme);
  }, [theme]);

  useEffect(() => {
    let isMounted = true;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!isMounted) return;
      setSession(session);
      setIsAuthLoading(false);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!isMounted) return;

      if (event === 'SIGNED_OUT' || !nextSession) {
        setSession(null);
        setRole(null);
        setForecastTarget(null);
        setIsSidebarOpen(false);
        setActivePage('dashboard');
        setIsAuthLoading(false);
        return;
      }

      setSession(nextSession);
      setIsAuthLoading(false);
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let isMounted = true;
    const userEmail = session?.user?.email;

    if (!userEmail) {
      setRole(null);
      return;
    }

    async function loadRole() {
      const { data, error } = await supabase
        .from('Salesman')
        .select('role')
        .eq('email', userEmail)
        .single();

      if (!isMounted) return;

      if (error || !data) {
        console.error('Role lookup failed:', error);
        await handleLogout();
        return;
      }

      setRole((prevRole) => {
        if (prevRole !== data.role) {
          setActivePage(data.role === 'Manager' ? 'dashboard' : 'pos');
        }
        return data.role;
      });
    }

    loadRole();

    return () => {
      isMounted = false;
    };
  }, [session?.user?.email]);

  async function handleLogout() {
    setIsSidebarOpen(false);
    try {
      await supabase.auth.signOut({ scope: 'local' });
    } catch (err) {
      console.error('Sign out error:', err);
    } finally {
      [localStorage, sessionStorage].forEach((store) => {
        Object.keys(store).forEach((key) => {
          if (key.startsWith('sb-') && key.endsWith('-auth-token')) {
            store.removeItem(key);
          }
        });
      });

      setSession(null);
      setRole(null);
      setForecastTarget(null);
      setActivePage('dashboard');
    }
  }

  function navigateTo(pageId, productName = null) {
    if (productName) setForecastTarget(productName);
    setActivePage(pageId);
    setIsSidebarOpen(false);
  }

  if (isAuthLoading) {
    return (
      <div id="app-auth-loading" className="app-loading-screen">
        Checking session...
      </div>
    );
  }

  if (!session) {
    return <Login />;
  }

  if (!role) {
    return (
      <div id="app-role-loading" className="app-loading-screen">
        Loading workspace...
      </div>
    );
  }

  const navItems = role === 'Manager' ? MANAGER_NAV : SALESMAN_NAV;
  const currentTitle = navItems.find((item) => item.id === activePage)?.label || 'StashCast';

  return (
    <div id="app-shell">
      {/* Top Header Bar */}
      <header id="app-header">
        <div id="app-header-left">
          <button
            id="app-menu-btn"
            onClick={() => setIsSidebarOpen(true)}
            aria-label="Open menu"
          >
            ☰
          </button>
          <div id="app-header-brand">
            <span id="app-brand-name">StashCast</span>
            <span id="app-brand-divider">|</span>
            <span id="app-page-title">{currentTitle}</span>
          </div>
        </div>

        <div id="app-header-right">
          {/* Quick Theme Toggle Button */}
          <button
            id="app-theme-toggle-btn"
            type="button"
            onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}
            title="Toggle Light / Dark Mode"
          >
            {theme === 'light' ? '🌙' : '☀️'}
          </button>

          <span id="app-role-label">
            Role: <strong id="app-role-value">{role}</strong>
          </span>
          <button
            id="app-header-logout-btn"
            onClick={handleLogout}
          >
            Logout
          </button>
        </div>
      </header>

      {/* Slide-Out Burger Sidebar + Backdrop */}
      {isSidebarOpen && (
        <div
          id="app-sidebar-backdrop"
          onClick={() => setIsSidebarOpen(false)}
        >
          <aside
            id="app-sidebar"
            onClick={(e) => e.stopPropagation()}
          >
            <div id="app-sidebar-top">
              <div id="app-sidebar-header">
                <strong id="app-sidebar-title">StashCast Menu</strong>
                <button
                  id="app-sidebar-close-btn"
                  onClick={() => setIsSidebarOpen(false)}
                  aria-label="Close menu"
                >
                  ✕
                </button>
              </div>

              <div id="app-sidebar-nav">
                {navItems.map((item) => {
                  const isActive = activePage === item.id;
                  return (
                    <button
                      key={item.id}
                      id={`app-nav-${item.id}`}
                      className={`app-nav-item${isActive ? ' is-active' : ''}`}
                      onClick={() => navigateTo(item.id)}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div id="app-sidebar-footer">
              <div id="app-sidebar-user">
                Signed in as <strong id="app-sidebar-user-email">{session.user.email}</strong>
              </div>
              <button
                id="app-sidebar-logout-btn"
                onClick={handleLogout}
              >
                Logout
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Page Content */}
      <main id="app-main">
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


      {role === 'Manager' && <FloatingAI />}
    </div>
  );
}