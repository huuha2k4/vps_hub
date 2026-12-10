import {
  Bell,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Settings,
  Sun,
  UserCog,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useLogout } from '../features/auth/use-logout';
import { useTheme } from '../hooks/use-theme';
import type { Account } from '../types/api';
import { SIDEBAR_GROUPS } from './app-sidebar';
import { UserAvatar } from './user-avatar';

type AppHeaderProps = {
  user: Account;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onOpenMobile: () => void;
};

const ROUTE_SUBTITLES: Record<string, string> = {
  '/dashboard': 'Theo dõi nhanh trạng thái hệ thống và máy chủ của bạn.',
  '/servers': 'Quản lý danh sách VPS, kết nối Agent và theo dõi tài nguyên.',
  '/activity': 'Theo dõi lịch sử thao tác hệ thống, đăng nhập và triển khai.',
  '/projects': 'Quản lý danh sách dự án và dịch vụ đang chạy trên các VPS.',
  '/deploy': 'Kết nối kho mã nguồn Git và tự động triển khai ứng dụng.',
  '/domains': 'Cấu hình tên miền và ánh xạ bản ghi DNS cho ứng dụng.',
  '/proxy': 'Quản lý cấu hình Nginx / Reverse Proxy và định tuyến lưu lượng.',
  '/ssl': 'Cấp phát và gia hạn chứng chỉ SSL/TLS tự động.',
  '/apps': 'Cài đặt nhanh Docker, Nginx, cơ sở dữ liệu và các dịch vụ.',
  '/templates': 'Thư viện mẫu cấu hình triển khai nhanh cho các stack phổ biến.',
  '/agents': 'Theo dõi trạng thái, phiên bản và khóa kết nối của VPSHub Agent.',
  '/profile': 'Quản lý thông tin tài khoản, bảo mật và các phiên đăng nhập của bạn.',
  '/settings': 'Tùy chỉnh giao diện hiển thị và cấu hình hệ thống VPSHub.',
  '/help': 'Hướng dẫn cài đặt, vận hành và xử lý sự cố VPSHub.',
};

function getPageHeader(pathname: string) {
  if (pathname.startsWith('/servers/')) {
    return {
      page: 'Chi tiết máy chủ',
      subtitle: 'Giám sát tài nguyên, tiến trình, cổng mạng và Agent của VPS.',
    };
  }
  for (const group of SIDEBAR_GROUPS) {
    const match = group.items.find((item) => pathname === item.to || pathname.startsWith(`${item.to}/`));
    if (match) {
      return {
        page: match.label,
        subtitle: ROUTE_SUBTITLES[match.to] ?? '',
      };
    }
  }
  return { page: 'Không tìm thấy trang', subtitle: '' };
}

export function AppHeader({ user, collapsed, onToggleCollapse, onOpenMobile }: AppHeaderProps) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const logout = useLogout();

  const [menuOpen, setMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');

  const menuRef = useRef<HTMLDivElement>(null);
  const notifRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const crumb = getPageHeader(pathname);

  const allNavItems = useMemo(
    () => SIDEBAR_GROUPS.flatMap((g) => g.items.map((item) => ({ ...item, group: g.title }))),
    [],
  );

  const filteredItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allNavItems;
    return allNavItems.filter(
      (item) => item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q),
    );
  }, [allNavItems, query]);

  useEffect(() => {
    setMenuOpen(false);
    setNotifOpen(false);
    setSearchOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
      if (event.key === 'Escape') {
        setMenuOpen(false);
        setNotifOpen(false);
        setSearchOpen(false);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, []);

  useEffect(() => {
    if (searchOpen) {
      setQuery('');
      setTimeout(() => searchInputRef.current?.focus(), 20);
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!menuOpen && !notifOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
      if (notifRef.current && !notifRef.current.contains(event.target as Node)) setNotifOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [menuOpen, notifOpen]);

  return (
    <>
      <header className="sticky top-0 z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur-sm sm:px-6 dark:border-slate-800/80 dark:bg-[#080d1a]/90">
        {/* Left: Sidebar Toggle & Page Title */}
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobile}
            aria-label="Mở menu điều hướng"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:hidden dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Menu className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            title={collapsed ? 'Mở rộng thanh bên' : 'Thu gọn thanh bên'}
            className="hidden h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:inline-flex dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {collapsed ? <PanelLeftOpen className="h-4 w-4" /> : <PanelLeftClose className="h-4 w-4" />}
          </button>

          <div className="min-w-0">
            <h1 className="truncate text-[15px] font-semibold leading-tight text-slate-900 dark:text-slate-100">
              {crumb.page}
            </h1>
            {crumb.subtitle && (
              <p className="hidden truncate text-xs text-slate-500 sm:block dark:text-slate-400">
                {crumb.subtitle}
              </p>
            )}
          </div>
        </div>

        {/* Right: Search, Theme, Notifications, Account */}
        <div className="flex items-center gap-2.5">
          {/* Quick Search Trigger */}
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="hidden h-9 items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-3 text-xs text-slate-500 transition hover:border-slate-300 hover:text-slate-700 lg:inline-flex xl:w-64 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400 dark:hover:border-slate-700 dark:hover:text-slate-200"
          >
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="flex-1 truncate text-left">Tìm kiếm VPS, dự án, tên miền...</span>
            <kbd className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              Ctrl K
            </kbd>
          </button>

          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            aria-label="Tìm kiếm nhanh"
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 lg:hidden dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Search className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            title={theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>

          {/* Notifications */}
          <div ref={notifRef} className="relative">
            <button
              type="button"
              onClick={() => setNotifOpen((prev) => !prev)}
              aria-label="Thông báo"
              aria-expanded={notifOpen}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <Bell className="h-4 w-4" />
            </button>

            {notifOpen && (
              <div className="absolute right-0 z-40 mt-1.5 w-64 rounded-xl border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-800 dark:bg-[#0d121f]">
                <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">Thông báo</p>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  Chưa có thông báo hệ thống nào.
                </p>
              </div>
            )}
          </div>

          {/* Account dropdown */}
          <div ref={menuRef} className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((prev) => !prev)}
              aria-expanded={menuOpen}
              aria-haspopup="menu"
              aria-label={`Tài khoản ${user.fullName}`}
              title={user.fullName}
              className="inline-flex items-center justify-center rounded-full p-0.5 transition hover:ring-2 hover:ring-blue-500/40 focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <UserAvatar fullName={user.fullName} avatarUrl={user.avatarUrl} size="md" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 z-40 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-800 dark:bg-[#0d121f]"
              >
                <div className="border-b border-slate-100 px-2.5 py-2 dark:border-slate-800">
                  <p className="truncate text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {user.fullName}
                  </p>
                  <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                    @{user.username} · {user.role}
                  </p>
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
          </div>
        </div>
      </header>

      {/* Command Search Modal */}
      {searchOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/50 p-4 pt-[12vh] backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-label="Tìm kiếm nhanh"
          onClick={() => setSearchOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0b0f19]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 border-b border-slate-200 px-3.5 dark:border-slate-800">
              <Search className="h-4 w-4 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Tìm kiếm trang, công cụ hoặc chức năng..."
                className="h-11 w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100"
              />
              <button
                type="button"
                onClick={() => setSearchOpen(false)}
                aria-label="Đóng tìm kiếm"
                className="rounded p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-2">
              {filteredItems.length === 0 ? (
                <p className="px-3 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Không tìm thấy mục phù hợp.
                </p>
              ) : (
                <ul className="space-y-0.5">
                  {filteredItems.map(({ to, label, group, icon: Icon }) => (
                    <li key={to}>
                      <button
                        type="button"
                        onClick={() => {
                          setSearchOpen(false);
                          navigate(to);
                        }}
                        className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800/80"
                      >
                        <span className="flex items-center gap-2.5">
                          <Icon className="h-4 w-4 text-slate-400" />
                          <span>{label}</span>
                        </span>
                        <span className="text-xs text-slate-400">{group}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
