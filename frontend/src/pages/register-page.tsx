import { useMutation } from '@tanstack/react-query';
import { AlertCircle, AtSign, Loader2, Lock, Mail, User, UserPlus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { AuthField } from '../components/auth-field';
import { VpsHubLogo } from '../components/vpshub-logo';
import { useRestoreSession } from '../features/auth/use-restore-session';
import { getApiErrorMessage, registerAccount } from '../services/api';

type RegisterErrors = Partial<Record<'fullName' | 'username' | 'email' | 'password' | 'confirmPassword', string>>;

const USERNAME_PATTERN = /^[a-z0-9][a-z0-9._-]{2,63}$/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function RegisterPage() {
  const navigate = useNavigate();
  const session = useRestoreSession();

  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [errors, setErrors] = useState<RegisterErrors>({});

  const mutation = useMutation({
    mutationFn: () =>
      registerAccount({
        fullName: fullName.trim(),
        username: username.trim().toLowerCase(),
        email: email.trim().toLowerCase(),
        password,
        confirmPassword,
      }),
    onSuccess: (account) => {
      navigate('/login', {
        replace: true,
        state: { registered: true, identifier: account.username },
      });
    },
  });

  if (session.data) {
    return <Navigate to="/dashboard" replace />;
  }

  const clearFieldError = (field: keyof RegisterErrors) => {
    if (errors[field]) setErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next: RegisterErrors = {};
    const trimmedName = fullName.trim();
    const normalizedUser = username.trim().toLowerCase();
    const normalizedEmail = email.trim().toLowerCase();

    if (!trimmedName || trimmedName.length > 120) {
      next.fullName = 'Vui lòng nhập họ và tên (tối đa 120 ký tự).';
    }
    if (!USERNAME_PATTERN.test(normalizedUser)) {
      next.username = 'Username gồm 3–64 ký tự chữ thường, số hoặc . _ - (bắt đầu bằng chữ/số).';
    }
    if (!EMAIL_PATTERN.test(normalizedEmail) || normalizedEmail.length > 254) {
      next.email = 'Vui lòng nhập địa chỉ email hợp lệ.';
    }
    if (password.length < 8 || password.length > 128) {
      next.password = 'Mật khẩu phải có từ 8 đến 128 ký tự.';
    }
    if (confirmPassword !== password) {
      next.confirmPassword = 'Xác nhận mật khẩu không khớp.';
    }

    setErrors(next);
    if (Object.keys(next).length > 0) return;
    mutation.mutate();
  };

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col items-center text-center">
        <VpsHubLogo size="md" />
        <h2 className="mt-4 text-[1.65rem] font-bold tracking-tight text-slate-900 dark:text-white">
          Đăng ký
        </h2>
        <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
          Tạo tài khoản để bắt đầu quản trị VPS
        </p>
      </div>

      {/* API error banner */}
      {mutation.isError && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50/90 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{getApiErrorMessage(mutation.error, 'Đăng ký thất bại. Vui lòng thử lại.')}</span>
        </div>
      )}

      {/* Form */}
      <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-3.5">
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <AuthField
            label="Họ và tên"
            icon={User}
            type="text"
            autoComplete="name"
            placeholder="Nhập họ và tên"
            value={fullName}
            onChange={(e) => {
              setFullName(e.target.value);
              clearFieldError('fullName');
            }}
            error={errors.fullName}
            disabled={mutation.isPending}
          />

          <AuthField
            label="Tên người dùng"
            icon={AtSign}
            type="text"
            autoComplete="username"
            placeholder="vd: hacore"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value);
              clearFieldError('username');
            }}
            error={errors.username}
            disabled={mutation.isPending}
          />
        </div>

        <AuthField
          label="Email"
          icon={Mail}
          type="email"
          autoComplete="email"
          placeholder="Nhập địa chỉ email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            clearFieldError('email');
          }}
          error={errors.email}
          disabled={mutation.isPending}
        />

        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <AuthField
            label="Mật khẩu"
            icon={Lock}
            isPassword
            autoComplete="new-password"
            placeholder="Tối thiểu 8 ký tự"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              clearFieldError('password');
            }}
            error={errors.password}
            disabled={mutation.isPending}
          />

          <AuthField
            label="Xác nhận mật khẩu"
            icon={Lock}
            isPassword
            autoComplete="new-password"
            placeholder="Nhập lại mật khẩu"
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              clearFieldError('confirmPassword');
            }}
            error={errors.confirmPassword}
            disabled={mutation.isPending}
          />
        </div>

        <button
          type="submit"
          disabled={mutation.isPending}
          className="mt-2 inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-violet-600 px-4 text-sm font-semibold text-white shadow-lg shadow-blue-600/25 transition hover:from-blue-500 hover:to-violet-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500 disabled:cursor-not-allowed disabled:opacity-65"
        >
          {mutation.isPending ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Đang tạo tài khoản...</span>
            </>
          ) : (
            <>
              <UserPlus className="h-4 w-4" />
              <span>Đăng ký</span>
            </>
          )}
        </button>
      </form>

      {/* Footer link */}
      <div className="mt-5 border-t border-slate-200/80 pt-4 text-center text-[0.8125rem] text-slate-600 dark:border-slate-700/60 dark:text-slate-400">
        Đã có tài khoản?{' '}
        <Link
          to="/login"
          className="font-semibold text-blue-600 transition hover:text-blue-700 focus-visible:underline focus-visible:outline-none dark:text-violet-400 dark:hover:text-violet-300"
        >
          Đăng nhập ngay
        </Link>
      </div>
    </div>
  );
}
