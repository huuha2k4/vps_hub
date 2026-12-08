import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, Info, Loader2, Lock, LogIn, User } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { AuthField } from '../components/auth-field';
import { VpsHubLogo } from '../components/vpshub-logo';
import { useRestoreSession } from '../features/auth/use-restore-session';
import { getApiErrorMessage, loginSession } from '../services/api';
import { clearAccountQueries } from '../app/query-client';
import { isFileManagerPath } from '../routes/file-manager-path';

const REMEMBER_KEY = 'vpshub-remember-identifier';

type LocationState = {
  registered?: boolean;
  identifier?: string;
  returnTo?: string;
} | null;

export function LoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const session = useRestoreSession();
  const state = (location.state as LocationState) ?? null;
  const destination = isFileManagerPath(state?.returnTo) ? state.returnTo : '/dashboard';

  const savedIdentifier = typeof window !== 'undefined' ? window.localStorage.getItem(REMEMBER_KEY) ?? '' : '';
  const [identifier, setIdentifier] = useState(state?.identifier ?? savedIdentifier);
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState<boolean>(true);
  const [showForgotNote, setShowForgotNote] = useState(false);
  const [fieldError, setFieldError] = useState<{ identifier?: string; password?: string }>({});

  const mutation = useMutation({
    mutationFn: () => loginSession(identifier.trim(), password),
    onSuccess: (data) => {
      if (remember) {
        window.localStorage.setItem(REMEMBER_KEY, identifier.trim());
      } else {
        window.localStorage.removeItem(REMEMBER_KEY);
      }
      clearAccountQueries(queryClient);
      queryClient.setQueryData(['auth', 'session'], data.user);
      navigate(destination, { replace: true });
    },
  });

  if (session.data) {
    return <Navigate to={destination} replace />;
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: { identifier?: string; password?: string } = {};
    if (!identifier.trim()) nextErrors.identifier = 'Vui lòng nhập email hoặc tên người dùng.';
    if (!password) nextErrors.password = 'Vui lòng nhập mật khẩu.';
    setFieldError(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;
    mutation.mutate();
  };

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col items-center text-center">
        <VpsHubLogo size="md" />
        <h2 className="mt-5 text-[1.65rem] font-bold tracking-tight text-slate-900 dark:text-white">
          Đăng nhập
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Chào mừng bạn quay trở lại
        </p>
      </div>

      {/* Registration success banner */}
      {state?.registered && !mutation.isError && (
        <div
          role="status"
          className="mt-5 flex items-start gap-2.5 rounded-xl border border-emerald-200 bg-emerald-50/90 px-3.5 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <span>Đăng ký thành công! Vui lòng đăng nhập để tiếp tục.</span>
        </div>
      )}

      {/* API error banner */}
      {mutation.isError && (
        <div
          role="alert"
          className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{getApiErrorMessage(mutation.error, 'Đăng nhập thất bại. Vui lòng kiểm tra lại thông tin.')}</span>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-4">
        <AuthField
          label="Email hoặc tên người dùng"
          icon={User}
          type="text"
          autoComplete="username"
          placeholder="Nhập email hoặc username"
          value={identifier}
          onChange={(e) => {
            setIdentifier(e.target.value);
            if (fieldError.identifier) setFieldError((prev) => ({ ...prev, identifier: undefined }));
          }}
          error={fieldError.identifier}
          disabled={mutation.isPending}
        />

        <AuthField
          label="Mật khẩu"
          icon={Lock}
          isPassword
          autoComplete="current-password"
          placeholder="Nhập mật khẩu"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (fieldError.password) setFieldError((prev) => ({ ...prev, password: undefined }));
          }}
          error={fieldError.password}
          disabled={mutation.isPending}
        />

        <div className="flex items-center justify-between gap-2 pt-0.5 text-[0.8125rem]">
          <label className="inline-flex cursor-pointer items-center gap-2 select-none text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-blue-600 accent-blue-600 focus:ring-2 focus:ring-blue-500/30 dark:border-slate-600 dark:bg-slate-800 dark:accent-violet-500"
            />
            <span>Duy trì đăng nhập</span>
          </label>

          <button
            type="button"
            onClick={() => setShowForgotNote((prev) => !prev)}
            className="font-medium text-blue-600 transition hover:text-blue-700 focus-visible:underline focus-visible:outline-none dark:text-violet-400 dark:hover:text-violet-300"
          >
            Quên mật khẩu?
          </button>
        </div>

        {showForgotNote && (
          <div className="flex items-start gap-2 rounded-xl border border-blue-200/80 bg-blue-50/80 px-3 py-2.5 text-xs text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>Hiện tại hệ thống chưa hỗ trợ tự đặt lại mật khẩu. Vui lòng liên hệ quản trị viên để được cấp lại.</span>
          </div>
        )}

        <button
          type="submit"
          disabled={mutation.isPending}
          className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition hover:from-blue-500 hover:to-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-65"
        >
          {mutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Đang đăng nhập...</span>
            </>
          ) : (
            <>
              <LogIn className="h-4 w-4" />
              <span>Đăng nhập</span>
            </>
          )}
        </button>
      </form>

      {/* Footer link */}
      <div className="mt-6 border-t border-slate-200/80 pt-5 text-center text-[0.8125rem] text-slate-600 dark:border-slate-700/60 dark:text-slate-400">
        Chưa có tài khoản?{' '}
        <Link
          to="/register"
          className="font-semibold text-blue-600 transition hover:text-blue-700 focus-visible:underline focus-visible:outline-none dark:text-violet-400 dark:hover:text-violet-300"
        >
          Đăng ký ngay
        </Link>
      </div>
    </div>
  );
}
