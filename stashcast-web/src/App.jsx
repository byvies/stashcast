import { useState, useEffect, useCallback } from 'react';
import { Routes, Route, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '@/lib/supabase';
import { PAGES, MANAGER_NAV, SALESMAN_NAV } from '@/config/nav-config';
import AppLayout from '@/components/layout/AppLayout';
import LandingPage from '@/pages/landing/LandingPage';
import Login from '@/pages/login/Login';
import Dashboard from '@/pages/dashboard/Dashboard';
import Forecast from '@/pages/forecast/Forecast';
import Inventory from '@/pages/inventory/Inventory';
import MarkupConfig from '@/pages/markup/MarkupConfig';
import SalesImport from '@/pages/sales-import/SalesImport';
import POS from '@/pages/pos/POS';
import Settings from '@/pages/settings/Settings';

function ForecastRoute() {
  const [params] = useSearchParams();
  const product = params.get('product');
  return <Forecast key={product || 'all'} initialProduct={product} />;
}

export default function App() {
  const [session, setSession] = useState(null);
  const [isAuthLoading, setIsAuthLoading] = useState(true);
  const [role, setRole] = useState(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const navigate = useNavigate();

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
        setIsSidebarOpen(false);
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
      return;
    }

    async function loadRole() {
      const { data, error } = await supabase
        .from('Salesman')
        .select('role')
        .ilike('email', userEmail)
        .single();

      if (!isMounted) return;

      if (error || !data) {
        console.error('Role lookup failed:', error);
        await handleLogout();
        return;
      }

      setRole(data.role);
    }

    loadRole();

    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
      sessionStorage.removeItem('stashcast_ai_messages');

      setSession(null);
      setRole(null);
      navigate('/', { replace: true });
    }
  }

  const navigateTo = useCallback(
    (pageId, productName = null) => {
      const page = PAGES[pageId];
      if (!page) return;
      if (pageId === 'forecast' && productName) {
        navigate(`${page.path}?product=${encodeURIComponent(productName)}`);
      } else {
        navigate(page.path);
      }
      setIsSidebarOpen(false);
    },
    [navigate]
  );

  if (isAuthLoading) {
    return (
      <div id="app-auth-loading" className="app-loading-screen" role="status">
        Checking session…
      </div>
    );
  }

  if (!session) {
    return (
      <Routes>
        <Route path="/" element={<LandingPage theme={theme} onThemeChange={setTheme} />} />
        <Route path="/landing-page1" element={<LandingPage theme={theme} onThemeChange={setTheme} />} />
        <Route path="/login" element={<Login />} />
        <Route path="/signup" element={<Navigate to="/login" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  const activeRole = session?.user?.email ? role : null;

  if (!activeRole) {
    return (
      <div id="app-role-loading" className="app-loading-screen" role="status">
        Loading your workspace…
      </div>
    );
  }

  const isManager = activeRole === 'Manager';
  const navGroups = isManager ? MANAGER_NAV : SALESMAN_NAV;
  const homePath = isManager ? PAGES.dashboard.path : PAGES.pos.path;

  return (
    <AppLayout
      session={session}
      activeRole={activeRole}
      isManager={isManager}
      navGroups={navGroups}
      homePath={homePath}
      theme={theme}
      onThemeChange={setTheme}
      onLogout={handleLogout}
      isSidebarOpen={isSidebarOpen}
      onSidebarOpenChange={setIsSidebarOpen}
    >
      <Routes>
        <Route path="/" element={<Navigate to={homePath} replace />} />
        <Route path="/login" element={<Navigate to={homePath} replace />} />
        <Route path={PAGES.pos.path} element={<POS />} />
        <Route
          path={PAGES.settings.path}
          element={<Settings session={session} role={activeRole} theme={theme} onThemeChange={setTheme} />}
        />
        {isManager && (
          <>
            <Route path={PAGES.dashboard.path} element={<Dashboard onNavigate={navigateTo} />} />
            <Route path={PAGES.forecast.path} element={<ForecastRoute />} />
            <Route path={PAGES.inventory.path} element={<Inventory onNavigate={navigateTo} />} />
            <Route path={PAGES.markup.path} element={<MarkupConfig />} />
            <Route path={PAGES['sales-import'].path} element={<SalesImport />} />
          </>
        )}
        <Route path="*" element={<Navigate to={homePath} replace />} />
      </Routes>
    </AppLayout>
  );
}