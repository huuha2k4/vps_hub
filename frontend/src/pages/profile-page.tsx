import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  AtSign,
  Calendar,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Monitor,
  Save,
  Shield,
  Trash2,
  User,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { UserAvatar } from '../components/user-avatar';
import { useRestoreSession } from '../features/auth/use-restore-session';
import {
  changePassword,
  fetchSessions,
  getApiErrorMessage,
  logoutAllSessions,
  revokeSession,
  updateProfile,
} from '../services/api';

type ProfileTab = 'overview' | 'security' | 'sessions' | 'activity';

const TABS: { id: ProfileTab; label: string; icon: typeof User }[] = [
  { id: 'overview', label: 'Thông tin chung', icon: User },
  { id: 'security', label: 'Bảo mật', icon: Shield },
  { id: 'sessions', label: 'Phiên đăng nhập', icon: Monitor },
  { id: 'activity', label: 'Hoạt động', icon: Clock },
];

function formatDate(iso: string | null) {
  if (!iso) return 'Chưa ghi nhận';
  return new Date(iso).toLocaleString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatDeviceLabel(userAgent: string | null) {
  if (!userAgent) return 'Trình duyệt không xác định';
  const os = /Windows/i.test(userAgent)
    ? 'Windows'
    : /Mac OS|Macintosh/i.test(userAgent)
      ? 'macOS'
      : /Android/i.test(userAgent)
        ? 'Android'
        : /iPhone|iPad/i.test(userAgent)
          ? 'iOS'
          : /Linux/i.test(userAgent)
            ? 'Linux'
            : null;
  const browser = /Edg\//i.test(userAgent)
    ? 'Edge'
    : /Chrome\//i.test(userAgent)
      ? 'Chrome'
      : /Firefox\//i.test(userAgent)
        ? 'Firefox'
        : /Safari\//i.test(userAgent)
          ? 'Safari'
          : null;
  if (os && browser) return `${os} • ${browser}`;
  return userAgent;
}

export function ProfilePage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useRestoreSession();
  const user = session.data;

  const [activeTab, setActiveTab] = useState<ProfileTab>('overview');
  const [fullName, setFullName] = useState(user?.fullName ?? '');
  const [avatarUrl, setAvatarUrl] = useState(user?.avatarUrl ?? '');
  const [profileSaved, setProfileSaved] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [showConfirmPw, setShowConfirmPw] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const profileMutation = useMutation({
    mutationFn: () => {
      const trimmedAvatar = avatarUrl.trim();
      return updateProfile({
        fullName: fullName.trim(),
        avatarUrl: trimmedAvatar ? trimmedAvatar : null,
      });
    },
    onSuccess: (updated) => {
      queryClient.setQueryData(['auth', 'session'], updated);
      setAvatarUrl(updated.avatarUrl ?? '');
      setProfileSaved(true);
    },
  });

  const passwordMutation = useMutation({
    mutationFn: () => changePassword({ currentPassword, newPassword, confirmPassword }),
    onSuccess: () => {
      queryClient.setQueryData(['auth', 'session'], null);
      queryClient.removeQueries({ queryKey: ['auth', 'sessions'] });
      navigate('/login', { replace: true });
    },
  });

  const sessionsQuery = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: fetchSessions,
  });

  const revokeMutation = useMutation({
    mutationFn: ({ id }: { id: string; isCurrent: boolean }) => revokeSession(id),
    onSuccess: (_, variables) => {
      if (variables.isCurrent) {
        queryClient.setQueryData(['auth', 'session'], null);
        navigate('/login', { replace: true });
        return;
      }
      queryClient.invalidateQueries({ queryKey: ['auth', 'sessions'] });
    },
  });

  const logoutAllMutation = useMutation({
    mutationFn: logoutAllSessions,
    onSuccess: () => {
      queryClient.setQueryData(['auth', 'session'], null);
      queryClient.removeQueries({ queryKey: ['auth', 'sessions'] });
      navigate('/login', { replace: true });
    },
  });

  if (!user) return null;

  const normalizedAvatar = avatarUrl.trim() || null;
  const profileDirty = fullName.trim() !== user.fullName || normalizedAvatar !== (user.avatarUrl ?? null);

  const handleProfileSubmit = (event: FormEvent) => {
    event.preventDefault();
    setProfileSaved(false);
    if (!fullName.trim() || !profileDirty) return;
    profileMutation.mutate();
  };

  const handlePasswordSubmit = (event: FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (!currentPassword) {
      setPasswordError('Vui lòng nhập mật khẩu hiện tại.');
      return;
    }
    if (newPassword.length < 8 || newPassword.length > 128) {
      setPasswordError('Mật khẩu mới phải từ 8 đến 128 ký tự.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError('Xác nhận mật khẩu mới không khớp.');
      return;
    }
    passwordMutation.mutate();
  };

  const renderProfileCard = () => (
    <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0d1424]">
      <div className="flex items-start gap-2.5">
        <User className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Thông tin hiển thị
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Cập nhật họ tên hiển thị của bạn trên hệ thống.
          </p>
        </div>
      </div>

      <form onSubmit={handleProfileSubmit} className="mt-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="profile-fullname" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Họ và tên
          </label>
          <div className="relative flex items-center">
            <User className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
            <input
              id="profile-fullname"
              type="text"
              maxLength={120}
              value={fullName}
              onChange={(e) => {
                setFullName(e.target.value);
                setProfileSaved(false);
              }}
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-3 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-[#0b1224]"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="profile-avatar" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Ảnh đại diện (URL)
            </label>
            {avatarUrl.trim() && (
              <button
                type="button"
                onClick={() => {
                  setAvatarUrl('');
                  setProfileSaved(false);
                }}
                className="text-[11px] font-medium text-rose-600 hover:underline dark:text-rose-400"
              >
                Xóa ảnh
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <UserAvatar fullName={fullName || user.fullName} avatarUrl={avatarUrl.trim() || null} size="md" />
            <div className="relative flex flex-1 items-center">
              <ImageIcon className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
              <input
                id="profile-avatar"
                type="url"
                maxLength={2048}
                placeholder="https://example.com/avatar.png"
                value={avatarUrl}
                onChange={(e) => {
                  setAvatarUrl(e.target.value);
                  setProfileSaved(false);
                }}
                className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-3 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-[#0b1224]"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">Tên người dùng</span>
            <div className="relative flex items-center">
              <AtSign className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                disabled
                value={user.username}
                className="h-10 w-full rounded-lg border border-slate-200 bg-slate-100/80 pr-3 pl-9 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400"
              />
            </div>
          </div>
          <div className="space-y-1.5">
            <span className="block text-xs font-medium text-slate-500 dark:text-slate-400">Email</span>
            <div className="relative flex items-center">
              <Mail className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-slate-400" />
              <input
                type="email"
                disabled
                value={user.email}
                className="h-10 w-full rounded-lg border border-slate-200 bg-slate-100/80 pr-3 pl-9 text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400"
              />
            </div>
          </div>
        </div>

        {profileMutation.isError && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{getApiErrorMessage(profileMutation.error)}</span>
          </div>
        )}

        {profileSaved && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>Đã cập nhật hồ sơ thành công.</span>
          </div>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="submit"
            disabled={profileMutation.isPending || !fullName.trim() || !profileDirty}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {profileMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            <span>Lưu thay đổi</span>
          </button>

          <button
            type="button"
            disabled={!profileDirty}
            onClick={() => {
              setFullName(user.fullName);
              setAvatarUrl(user.avatarUrl ?? '');
              setProfileSaved(false);
            }}
            className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            Hủy
          </button>
        </div>
      </form>
    </section>
  );

  const renderPasswordCard = () => (
    <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0d1424]">
      <div className="flex items-start gap-2.5">
        <Shield className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Đổi mật khẩu
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Tăng cường bảo mật tài khoản với mật khẩu mạnh. Toàn bộ phiên cũ sẽ được thu hồi sau khi đổi.
          </p>
        </div>
      </div>

      <form onSubmit={handlePasswordSubmit} className="mt-5 space-y-4">
        <div className="space-y-1.5">
          <label htmlFor="current-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
            Mật khẩu hiện tại
          </label>
          <div className="relative flex items-center">
            <Lock className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
            <input
              id="current-password"
              type={showCurrentPw ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder="Nhập mật khẩu hiện tại"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-10 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-[#0b1224]"
            />
            <button
              type="button"
              onClick={() => setShowCurrentPw((p) => !p)}
              aria-label={showCurrentPw ? 'Ẩn mật khẩu hiện tại' : 'Hiện mật khẩu hiện tại'}
              className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            >
              {showCurrentPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label htmlFor="profile-avatar" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Ảnh đại diện (URL)
            </label>
            {avatarUrl.trim() && (
              <button
                type="button"
                onClick={() => {
                  setAvatarUrl('');
                  setProfileSaved(false);
                }}
                className="text-[11px] font-medium text-rose-600 hover:underline dark:text-rose-400"
              >
                Xóa ảnh
              </button>
            )}
          </div>
          <div className="flex items-center gap-3">
            <UserAvatar fullName={fullName || user.fullName} avatarUrl={avatarUrl.trim() || null} size="md" />
            <div className="relative flex flex-1 items-center">
              <ImageIcon className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
              <input
                id="profile-avatar"
                type="url"
                maxLength={2048}
                placeholder="https://example.com/avatar.png"
                value={avatarUrl}
                onChange={(e) => {
                  setAvatarUrl(e.target.value);
                  setProfileSaved(false);
                }}
                className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-3 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-[#0b1224]"
              />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label htmlFor="new-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Mật khẩu mới
            </label>
            <div className="relative flex items-center">
              <Lock className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
              <input
                id="new-password"
                type={showNewPw ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Tối thiểu 8 ký tự"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-10 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-[#0b1224]"
              />
              <button
                type="button"
                onClick={() => setShowNewPw((p) => !p)}
                aria-label={showNewPw ? 'Ẩn mật khẩu mới' : 'Hiện mật khẩu mới'}
                className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showNewPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="confirm-new-password" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Xác nhận mật khẩu mới
            </label>
            <div className="relative flex items-center">
              <Lock className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
              <input
                id="confirm-new-password"
                type={showConfirmPw ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Nhập lại mật khẩu mới"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 pr-10 pl-9 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-100 dark:focus:border-blue-500 dark:focus:bg-[#0b1224]"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPw((p) => !p)}
                aria-label={showConfirmPw ? 'Ẩn xác nhận mật khẩu' : 'Hiện xác nhận mật khẩu'}
                className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
              >
                {showConfirmPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>
        </div>

        {(passwordError || passwordMutation.isError) && (
          <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{passwordError ?? getApiErrorMessage(passwordMutation.error)}</span>
          </div>
        )}

        <div className="pt-1">
          <button
            type="submit"
            disabled={passwordMutation.isPending}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
          >
            {passwordMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
            <span>Cập nhật mật khẩu</span>
          </button>
        </div>
      </form>
    </section>
  );

  const renderSessionsCard = () => (
    <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0d1424]">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5">
          <Monitor className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Phiên đăng nhập đang hoạt động
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Các thiết bị hiện đang đăng nhập vào tài khoản của bạn.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={logoutAllMutation.isPending}
          onClick={() => logoutAllMutation.mutate()}
          className="inline-flex h-8 items-center gap-1.5 self-start rounded-lg border border-rose-200 bg-rose-50 px-2.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-50 sm:self-auto dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300 dark:hover:bg-rose-500/20"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Đăng xuất tất cả</span>
        </button>
      </div>

      <div className="mt-4 space-y-2.5">
        {sessionsQuery.isPending && (
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 p-4 text-sm text-slate-500 dark:border-slate-800 dark:text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin" />
            <span>Đang tải danh sách phiên...</span>
          </div>
        )}

        {sessionsQuery.isError && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-600 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-400">
            {getApiErrorMessage(sessionsQuery.error, 'Không thể tải danh sách phiên.')}
          </div>
        )}

        {sessionsQuery.data?.map((item) => (
          <div
            key={item.id}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-[#090f1d]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-blue-600 dark:border-slate-800 dark:bg-slate-900 dark:text-blue-400">
                <Laptop className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">
                    {formatDeviceLabel(item.userAgent)}
                  </p>
                  {item.current && (
                    <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                      Thiết bị hiện tại
                    </span>
                  )}
                </div>
                <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                  IP: {item.ipAddress || 'Không rõ'} • {formatDate(item.createdAt)}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={revokeMutation.isPending}
              onClick={() => revokeMutation.mutate({ id: item.id, isCurrent: item.current })}
              title="Thu hồi phiên này"
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:border-rose-500/30 dark:hover:bg-rose-500/10 dark:hover:text-rose-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Thu hồi</span>
            </button>
          </div>
        ))}
      </div>
    </section>
  );

  const renderActivityCard = () => (
    <section className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 dark:border-slate-800/80 dark:bg-[#0d1424]">
      <div className="flex items-start gap-2.5">
        <Activity className="mt-0.5 h-4 w-4 text-blue-600 dark:text-blue-400" />
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Hoạt động gần đây
          </h2>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            Các hoạt động quan trọng liên quan đến tài khoản.
          </p>
        </div>
      </div>

      <div className="mt-4 rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center dark:border-slate-800">
        <Clock className="mx-auto h-5 w-5 text-slate-400" />
        <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
          Lịch sử hoạt động chưa khả dụng
        </p>
        <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
          Backend hiện chưa cung cấp API truy vấn nhật ký thao tác cá nhân.
        </p>
      </div>
    </section>
  );

  return (
    <div className="w-full space-y-5">
      {/* Account Banner Card */}
      <section className="rounded-xl border border-slate-200 bg-white p-5 sm:px-6 dark:border-slate-800/80 dark:bg-[#0d1424]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <UserAvatar fullName={user.fullName} avatarUrl={user.avatarUrl} size="lg" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
                  {user.fullName}
                </h2>
                <span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
                  {user.role}
                </span>
              </div>
              <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
                @{user.username} • {user.email}
              </p>
            </div>
          </div>

          <div className="flex flex-col gap-1.5 text-xs text-slate-500 sm:items-end dark:text-slate-400">
            <div className="flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <span>Ngày tạo:</span>
              <span className="font-medium text-slate-800 dark:text-slate-200">{formatDate(user.createdAt)}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>Đăng nhập gần nhất:</span>
              <span className="font-medium text-slate-800 dark:text-slate-200">{formatDate(user.lastLoginAt)}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800/80" role="tablist">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(id)}
              className={`inline-flex items-center gap-2 border-b-2 px-3.5 py-2.5 text-xs font-medium transition sm:text-sm ${
                active
                  ? 'border-blue-600 text-blue-600 dark:border-blue-400 dark:text-blue-400'
                  : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
            </button>
          );
        })}
      </div>

      {/* Tab Content */}
      {activeTab === 'overview' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {renderProfileCard()}
          {renderPasswordCard()}
          {renderSessionsCard()}
          {renderActivityCard()}
        </div>
      )}

      {activeTab === 'security' && <div className="max-w-2xl">{renderPasswordCard()}</div>}
      {activeTab === 'sessions' && <div>{renderSessionsCard()}</div>}
      {activeTab === 'activity' && <div>{renderActivityCard()}</div>}
    </div>
  );
}
