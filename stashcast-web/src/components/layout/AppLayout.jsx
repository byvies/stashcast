import { useState, useEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { LogOut, PanelLeft, Sun, Moon, X } from 'lucide-react';
import { useIsMobile } from '@/hooks/use-mobile';
import { PAGES } from '@/config/nav-config';
import FloatingAI from '@/components/general/FloatingAI';
import './AppLayout.css';

export default function AppLayout({
  session,
  activeRole,
  isManager,
  navGroups,
  homePath,
  theme,
  onThemeChange,
  onLogout,
  isSidebarOpen,
  onSidebarOpenChange,
  children,
}) {
  const [isCollapsed, setIsCollapsed] = useState(
    () => localStorage.getItem('stashcast_sidebar') === 'collapsed'
  );
  const isMobile = useIsMobile();
  const location = useLocation();
  const menuBtnRef = useRef(null);
  const wasMobileMenuOpenRef = useRef(false);

  useEffect(() => {
    localStorage.setItem('stashcast_sidebar', isCollapsed ? 'collapsed' : 'expanded');
  }, [isCollapsed]);

  useEffect(() => {
    if (isMobile && isSidebarOpen) {
      wasMobileMenuOpenRef.current = true;
      const onKey = (e) => {
        if (e.key === 'Escape') onSidebarOpenChange(false);
      };
      document.addEventListener('keydown', onKey);
      document.getElementById('app-sidebar-close-btn')?.focus();
      return () => document.removeEventListener('keydown', onKey);
    }

    if (wasMobileMenuOpenRef.current && !isSidebarOpen) {
      wasMobileMenuOpenRef.current = false;
      menuBtnRef.current?.focus();
    }
  }, [isMobile, isSidebarOpen, onSidebarOpenChange]);

  function handleSidebarToggle() {
    if (isMobile) onSidebarOpenChange((open) => !open);
    else setIsCollapsed((c) => !c);
  }

  const currentPage = Object.values(PAGES).find((p) => location.pathname.startsWith(p.path));
  const currentTitle = currentPage?.label || 'StashCast';
  const showRail = !isMobile && isCollapsed;

  return (
    <div
      id="app-shell"
      data-collapsed={showRail ? 'true' : 'false'}
      data-mobile-open={isMobile && isSidebarOpen ? 'true' : 'false'}
    >
      {isMobile && isSidebarOpen && (
        <button
          id="app-sidebar-backdrop"
          type="button"
          tabIndex={-1}
          aria-label="Close menu"
          onClick={() => onSidebarOpenChange(false)}
        />
      )}

      <aside
        id="app-sidebar"
        aria-label="Main navigation"
        inert={isMobile && !isSidebarOpen ? true : undefined}
      >
        <div id="app-sidebar-header">
          <NavLink
            to={homePath}
            id="app-sidebar-brand"
            title="StashCast"
            onClick={() => isMobile && onSidebarOpenChange(false)}
          >
            <img
              src="/stashcast-logo.png"
              alt=""
              id="app-sidebar-logo"
              width={36}
              height={36}
            />
            <span id="app-sidebar-brand-text">
              <strong id="app-sidebar-title">StashCast</strong>
              <span id="app-sidebar-tagline">Inventory &amp; Forecasting</span>
            </span>
          </NavLink>
          {isMobile && (
            <button
              id="app-sidebar-close-btn"
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => onSidebarOpenChange(false)}
              aria-label="Close menu"
            >
              <X aria-hidden="true" />
            </button>
          )}
        </div>

        <nav id="app-sidebar-nav">
          {navGroups.map((group) => (
            <div key={group.label} className="app-nav-group">
              <div className="app-nav-group-label">{group.label}</div>
              <ul className="app-nav-list">
                {group.items.map((id) => {
                  const page = PAGES[id];
                  const Icon = page.icon;
                  return (
                    <li key={id}>
                      <NavLink
                        to={page.path}
                        id={`app-nav-${id}`}
                        className={({ isActive }) => `app-nav-item${isActive ? ' is-active' : ''}`}
                        title={showRail ? page.label : undefined}
                        onClick={() => isMobile && onSidebarOpenChange(false)}
                      >
                        <Icon aria-hidden="true" />
                        <span className="app-nav-label">{page.label}</span>
                      </NavLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>

        <div id="app-sidebar-footer">
          <div id="app-sidebar-user" title={session.user.email}>
            <span id="app-sidebar-avatar" aria-hidden="true">
              {session.user.email?.[0]?.toUpperCase() || '?'}
            </span>
            <span id="app-sidebar-user-text">
              <strong id="app-sidebar-user-email">{session.user.email}</strong>
              <span id="app-role-label">
                <span className="sr-only">Role: </span>
                <span id="app-role-value">{activeRole}</span>
              </span>
            </span>
          </div>
          <button
            id="app-sidebar-logout-btn"
            type="button"
            className="app-nav-item"
            onClick={onLogout}
            title={showRail ? 'Sign out' : undefined}
          >
            <LogOut aria-hidden="true" />
            <span className="app-nav-label">Sign out</span>
          </button>
        </div>
      </aside>

      <div id="app-inset">
        <header id="app-header">
          <div id="app-header-left">
            <button
              ref={menuBtnRef}
              id="app-menu-btn"
              type="button"
              className={`btn btn-ghost btn-sm${isMobile ? '' : ' btn-icon'}`}
              onClick={handleSidebarToggle}
              aria-label={isMobile ? 'Open navigation menu' : isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={isMobile ? isSidebarOpen : !isCollapsed}
              aria-controls="app-sidebar"
            >
              <PanelLeft aria-hidden="true" />
              {isMobile && <span className="app-menu-btn-label">Menu</span>}
            </button>
            <span className="separator-vertical" aria-hidden="true" />
            <h1 id="app-page-title">{currentTitle}</h1>
          </div>

          <div id="app-header-right">
            <button
              id="app-theme-toggle-btn"
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={() => onThemeChange(theme === 'light' ? 'dark' : 'light')}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'light' ? 'Dark mode' : 'Light mode'}
            >
              {theme === 'light' ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}
            </button>
          </div>
        </header>

        <main id="app-main">
          {children}
        </main>
      </div>

      {isManager && <FloatingAI />}
    </div>
  );
}
