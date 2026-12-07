import { useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { AppHeader } from '../components/app-header';
import { AppSidebar } from '../components/app-sidebar';
import { useRestoreSession } from '../features/auth/use-restore-session';

const SIDEBAR_STORAGE_KEY = 'vpshub-sidebar-collapsed';

function getInitialCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 1024) return true;
  return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === 'true';
}

export function AppLayout() {
  const session = useRestoreSession();
  const [collapsed, setCollapsed] = useState<boolean>(getInitialCollapsed);
  const [mobileOpen, setMobileOpen] = useState(false);

  const closeMobile = useCallback(() => setMobileOpen(false), []);

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1023px)');
    const handleChange = (e: MediaQueryListEvent) => {
      if (e.matches) setCollapsed(true);
    };
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  const handleToggleCollapse = () => {
    setCollapsed((prev) => {
      const next = !prev;
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, String(next));
      return next;
    });
  };

  if (!session.data) return null;

  return (
    <div className="flex min-h-dvh w-full bg-slate-50 text-slate-900 dark:bg-[#060911] dark:text-slate-100">
      <AppSidebar
        user={session.data}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={closeMobile}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          user={session.data}
          collapsed={collapsed}
          onToggleCollapse={handleToggleCollapse}
          onOpenMobile={() => setMobileOpen(true)}
        />
        <main className="w-full flex-1 px-4 py-5 sm:px-6 lg:px-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
