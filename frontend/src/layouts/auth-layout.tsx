import { Layers, Monitor, Moon, Rocket, Sun } from 'lucide-react';
import { Link, Outlet } from 'react-router-dom';
import { AuthHeroIllustration } from '../components/auth-hero-illustration';
import { VpsHubLogo } from '../components/vpshub-logo';
import { useTheme } from '../hooks/use-theme';

const features = [
  { icon: Monitor, label: 'Giám sát thời gian thực' },
  { icon: Layers, label: 'Quản lý dịch vụ' },
  { icon: Rocket, label: 'Triển khai nhanh' },
];

export function AuthLayout() {
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="relative flex min-h-dvh flex-col overflow-x-hidden bg-[#f3f7ff] text-slate-900 transition-colors duration-300 dark:bg-[#070b18] dark:text-slate-100">
      {/* Ambient background gradients */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 left-1/2 h-72 w-[140%] -translate-x-1/2 rounded-[100%] bg-gradient-to-r from-cyan-300/35 via-blue-300/30 to-violet-400/35 blur-3xl dark:from-cyan-500/20 dark:via-blue-600/20 dark:to-violet-600/25 lg:opacity-70" />
        <div className="absolute -bottom-40 left-1/4 h-96 w-96 rounded-full bg-blue-400/20 blur-3xl dark:bg-blue-600/15" />
        <div className="absolute -right-24 bottom-10 h-80 w-80 rounded-full bg-violet-400/20 blur-3xl dark:bg-violet-600/20" />
      </div>

      {/* Top navigation bar */}
      <header className="relative z-10 mx-auto flex w-full max-w-6xl items-center justify-between px-5 pt-4 sm:px-8 sm:pt-5">
        <Link
          to="/login"
          className="inline-flex items-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-blue-500"
        >
          <span className="sm:hidden">
            <VpsHubLogo size="sm" />
          </span>
          <span className="hidden sm:inline-flex">
            <VpsHubLogo size="lg" />
          </span>
        </Link>

        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
          title={theme === 'dark' ? 'Giao diện sáng' : 'Giao diện tối'}
          className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200/80 bg-white/80 text-slate-600 shadow-sm backdrop-blur-md transition hover:border-blue-300 hover:text-blue-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 dark:border-slate-700/70 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-blue-500/50 dark:hover:text-cyan-400"
        >
          {theme === 'dark' ? <Sun className="h-4.5 w-4.5" /> : <Moon className="h-4.5 w-4.5" />}
        </button>
      </header>

      {/* Main split container */}
      <main className="relative z-10 mx-auto flex w-full max-w-6xl flex-1 items-center justify-center px-5 py-4 sm:px-8 lg:py-6">
        <div className="grid w-full items-center gap-8 lg:grid-cols-[1.08fr_0.92fr] lg:gap-10 xl:gap-14">
          {/* Left hero column (Desktop) */}
          <section className="hidden flex-col items-center text-center lg:flex">
            <AuthHeroIllustration />

            <h1 className="mt-3 max-w-xl text-3xl font-bold tracking-tight text-slate-900 xl:text-[2.5rem] xl:leading-[1.18] dark:text-white">
              Quản lý VPS tập trung
              <br />
              đơn giản và{' '}
              <span className="text-blue-600 dark:text-cyan-400">mạnh mẽ</span>
            </h1>

            <p className="mt-3 max-w-lg text-sm leading-relaxed text-slate-600 xl:text-[0.95rem] dark:text-slate-300/85">
              Giám sát, vận hành và quản trị nhiều VPS tại một nơi.
              <br />
              Hỗ trợ Docker, Nginx, triển khai ứng dụng và nhiều hơn nữa.
            </p>

            {/* 3 feature pills */}
            <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
              {features.map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200/80 bg-white/80 px-3.5 py-2 text-xs font-medium text-slate-700 shadow-sm backdrop-blur-md dark:border-slate-700/60 dark:bg-[#11172b]/80 dark:text-slate-200"
                >
                  <Icon className="h-4 w-4 text-blue-600 dark:text-violet-400" strokeWidth={2} />
                  <span>{label}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Right auth card column */}
          <section className="mx-auto w-full max-w-[440px]">
            <div className="flex flex-col justify-center rounded-3xl border border-slate-200/80 bg-white/90 p-6 shadow-[0_20px_60px_-15px_rgba(37,99,235,0.14)] backdrop-blur-xl sm:p-7 lg:min-h-[510px] dark:border-slate-700/50 dark:bg-[#11172b]/85 dark:shadow-[0_24px_64px_-12px_rgba(0,0,0,0.65)]">
              <Outlet />
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
