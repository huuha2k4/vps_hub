import {
  Activity,
  BookOpen,
  Boxes,
  ChevronsUpDown,
  Cpu,
  FolderGit2,
  FolderTree,
  GitBranch,
  Globe,
  LayoutDashboard,
  LayoutTemplate,
  LogOut,
  Network,
  Server,
  Settings,
  ShieldCheck,
  UserCog,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { useLogout } from '../features/auth/use-logout';
import type { Account } from '../types/api';
import { UserAvatar } from './user-avatar';
import { VpsHubLogo, VpsHubMark } from './vpshub-logo';

export type NavItem = {
  to: string;
  label: string;
  icon: LucideIcon;
};

export type NavGroup = {
  title: string;
  items: NavItem[];
};

export const SIDEBAR_GROUPS: NavGroup[] = [
  {
    title: 'Tổng quan',
    items: [
      { to: '/dashboard', label: 'Trang chủ', icon: LayoutDashboard },
      { to: '/servers', label: 'Máy chủ', icon: Server },
      { to: '/files', label: 'Quản lý tệp', icon: FolderTree },
      { to: '/docker', label: 'Docker Manager', icon: Boxes },
      { to: '/activity', label: 'Nhật ký hoạt động', icon: Activity },
    ],
  },
  {
    title: 'Triển khai',
    items: [
      { to: '/projects', label: 'Dự án', icon: FolderGit2 },
      { to: '/deploy', label: 'Git & Deploy', icon: GitBranch },
    ],
  },
  {
    title: 'Mạng',
    items: [
      { to: '/domains', label: 'Tên miền', icon: Globe },
      { to: '/proxy', label: 'Reverse Proxy', icon: Network },
      { to: '/ssl', label: 'SSL & Chứng chỉ', icon: ShieldCheck },
    ],
  },
  {
    title: 'Công cụ',
    items: [
      { to: '/apps', label: 'Trung tâm phần mềm', icon: Boxes },
      { to: '/templates', label: 'Mẫu cài đặt', icon: LayoutTemplate },
    ],
  },
  {
    title: 'Hệ thống',
    items: [
      { to: '/agents', label: 'Quản lý Agent', icon: Cpu },
      { to: '/profile', label: 'Hồ sơ cá nhân', icon: UserCog },
      { to: '/settings', label: 'Cài đặt', icon: Settings },
      { to: '/help', label: 'Hướng dẫn', icon: BookOpen },
    ],
  },
];

type AppSidebarProps = {
  user: Account;
  collapsed: boolean;
  mobileOpen: boolean;
  onCloseMobile: () => void;
};

export function AppSidebar({ user, collapsed, mobileOpen, onCloseMobile }: AppSidebarProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const logout = useLogout();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    onCloseMobile();
    setMenuOpen(false);
  }, [pathname, onCloseMobile]);

  useEffect(() => {
    if (!menuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const renderNavContent = (isCompact: boolean, isMobile = false) => (
    <div className="flex h-full flex-col bg-white dark:bg-[#080d1a]">
      {/* Brand Header */}
      <div
        className={`flex h-16 shrink-0 items-center px-3 ${
          isCompact ? 'justify-center' : 'justify-between px-4'
        }`}
      >
        <Link
          to="/dashboard"
          className="inline-flex items-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          title="VPSHub"
        >
          {isCompact ? <VpsHubMark className="h-10 w-10" /> : <VpsHubLogo size="md" />}
        </Link>
        {isMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Đóng thanh điều hướng"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Navigation Groups */}
      <nav aria-label="Điều hướng chính" className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3.5">
        {SIDEBAR_GROUPS.map((group) => (
          <div key={group.title}>
            {!isCompact ? (
              <p className="mb-1 px-2.5 text-[11px] font-medium tracking-wider text-slate-400 dark:text-slate-500">
                {group.title}
              </p>
            ) : (
              <div className="mx-auto my-1.5 h-px w-6 bg-slate-200 dark:bg-slate-800" aria-hidden="true" />
            )}
            <ul className="space-y-0.5">
              {group.items.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <NavLink
                    to={to}
                    title={isCompact ? label : undefined}
                    className={({ isActive }) =>
                      `group flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                        isCompact ? 'justify-center py-2' : ''
                      } ${
                        isActive
                          ? 'bg-blue-600 text-white shadow-sm dark:bg-blue-600 dark:text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.85} />
                    {!isCompact && <span className="truncate">{label}</span>}
                  </NavLink>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>

      {/* Footer Account Menu */}
      <div ref={menuRef} className="relative border-t border-slate-200 p-2.5 dark:border-slate-800/80">
        {menuOpen && (
          <div
            role="menu"
            className={`absolute bottom-full z-40 mb-2 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-800 dark:bg-[#0d121f] ${
              isCompact ? 'left-2' : 'left-2.5 right-2.5 w-auto'
            }`}
          >
            <div className="border-b border-slate-100 px-2.5 py-2 dark:border-slate-800">
              <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                {user.fullName}
              </p>
              <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">{user.email}</p>
            </div>
            <div className="py-1">
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  navigate('/profile');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <UserCog className="h-3.5 w-3.5" />
                <span>Hồ sơ cá nhân</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setMenuOpen(false);
                  navigate('/settings');
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <Settings className="h-3.5 w-3.5" />
                <span>Cài đặt</span>
              </button>
            </div>
            <div className="border-t border-slate-100 pt-1 dark:border-slate-800">
              <button
                type="button"
                role="menuitem"
                disabled={logout.isPending}
                onClick={() => logout.mutate()}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-500/10"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>{logout.isPending ? 'Đang đăng xuất...' : 'Đăng xuất'}</span>
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          title={isCompact ? user.fullName : undefined}
          className={`flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left transition hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600 dark:hover:bg-slate-800/70 ${
            isCompact ? 'justify-center' : ''
          }`}
        >
          <UserAvatar fullName={user.fullName} avatarUrl={user.avatarUrl} size="sm" />
          {!isCompact && (
            <>
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {user.fullName}
                </p>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  @{user.username}
                </p>
              </div>
              <ChevronsUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            </>
          )}
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop & Tablet Fixed Sidebar */}
      <aside
        className={`hidden md:block shrink-0 border-r border-slate-200 transition-[width] duration-200 dark:border-slate-800/80 ${
          collapsed ? 'w-[68px]' : 'w-[240px]'
        }`}
      >
        <div className="sticky top-0 h-dvh">{renderNavContent(collapsed)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true" aria-label="Menu điều hướng">
          <div
            className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[260px] max-w-[82vw] border-r border-slate-200 shadow-xl dark:border-slate-800">
            {renderNavContent(false, true)}
          </aside>
        </div>
      )}
    </>
  );
}
