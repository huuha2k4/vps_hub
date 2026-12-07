import { Eye, EyeOff, type LucideIcon } from 'lucide-react';
import { useId, useState, type InputHTMLAttributes } from 'react';

type AuthFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> & {
  label: string;
  icon: LucideIcon;
  error?: string;
  isPassword?: boolean;
};

export function AuthField({
  label,
  icon: Icon,
  error,
  isPassword = false,
  type = 'text',
  className = '',
  ...props
}: AuthFieldProps) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const resolvedType = isPassword ? (visible ? 'text' : 'password') : type;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={id}
        className="block text-[0.8125rem] font-medium text-slate-700 dark:text-slate-200"
      >
        {label}
      </label>
      <div className="relative flex items-center">
        <Icon
          aria-hidden="true"
          className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-400 dark:text-slate-400"
          strokeWidth={1.85}
        />
        <input
          id={id}
          type={resolvedType}
          aria-invalid={Boolean(error)}
          className={`h-11 w-full rounded-xl border bg-slate-50/80 pl-10 text-sm text-slate-900 placeholder:text-slate-400 transition focus:bg-white focus:outline-none focus:ring-2 dark:bg-[#0d1224]/90 dark:text-white dark:placeholder:text-slate-500 dark:focus:bg-[#0f152a] ${
            isPassword ? 'pr-10' : 'pr-3.5'
          } ${
            error
              ? 'border-rose-400 focus:border-rose-500 focus:ring-rose-500/20 dark:border-rose-500/70'
              : 'border-slate-200/90 focus:border-blue-500 focus:ring-blue-500/20 dark:border-slate-700/80 dark:focus:border-blue-400 dark:focus:ring-blue-400/20'
          } ${className}`}
          {...props}
        />
        {isPassword && (
          <button
            type="button"
            onClick={() => setVisible((prev) => !prev)}
            aria-label={visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
            className="absolute right-2.5 inline-flex h-7 w-7 items-center justify-center rounded-lg text-slate-400 transition hover:text-slate-700 focus-visible:outline-2 focus-visible:outline-blue-500 dark:hover:text-slate-200"
          >
            {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400">
          {error}
        </p>
      )}
    </div>
  );
}
