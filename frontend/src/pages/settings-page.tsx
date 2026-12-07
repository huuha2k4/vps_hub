import { Bell, Moon, ShieldCheck, Sun } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useTheme } from '../hooks/use-theme';

export function SettingsPage() {
  const { theme, setTheme } = useTheme();

  return (
    <div className="w-full space-y-6">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Appearance */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#0b0f19]">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Giao diện hiển thị
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Lựa chọn chủ đề Sáng hoặc Tối được lưu tự động trên trình duyệt của bạn.
          </p>

          <div className="mt-4 grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setTheme('light')}
              className={`flex items-center gap-2.5 rounded-lg border p-3 text-left text-sm font-medium transition ${
                theme === 'light'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-500/10 dark:text-blue-400'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900'
              }`}
            >
              <Sun className="h-4 w-4 shrink-0" />
              <span>Giao diện sáng</span>
            </button>

            <button
              type="button"
              onClick={() => setTheme('dark')}
              className={`flex items-center gap-2.5 rounded-lg border p-3 text-left text-sm font-medium transition ${
                theme === 'dark'
                  ? 'border-blue-600 bg-blue-50 text-blue-700 dark:border-blue-500 dark:bg-blue-500/10 dark:text-blue-400'
                  : 'border-slate-200 text-slate-700 hover:bg-slate-50 dark:border-slate-800 dark:text-slate-300 dark:hover:bg-slate-900'
              }`}
            >
              <Moon className="h-4 w-4 shrink-0" />
              <span>Giao diện tối</span>
            </button>
          </div>
        </section>

        {/* Security Shortcut */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#0b0f19]">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-blue-600 dark:text-blue-400" />
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Bảo mật tài khoản
            </h2>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Đổi mật khẩu hoặc thu hồi các phiên đăng nhập đang hoạt động tại trang Hồ sơ cá nhân.
          </p>
          <div className="mt-4">
            <Link
              to="/profile"
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              Mở Hồ sơ cá nhân
            </Link>
          </div>
        </section>

        {/* Unavailable Notifications */}
        <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 lg:col-span-2 dark:border-slate-800 dark:bg-[#0b0f19]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-slate-400" />
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Cảnh báo & Webhook hệ thống
              </h2>
            </div>
            <span className="rounded-md border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              Chưa khả dụng
            </span>
          </div>
          <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">
            Cấu hình cảnh báo khi VPS ngoại tuyến hoặc quá tải tài nguyên hiện chưa khả dụng do Backend chưa triển khai API thông báo.
          </p>
        </section>
      </div>
    </div>
  );
}
