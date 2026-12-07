import { useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  BarChart3,
  Boxes,
  Cpu,
  GitBranch,
  Globe,
  HardDrive,
  Info,
  Link2Off,
  Play,
  Plus,
  Power,
  RefreshCw,
  Server,
  X,
  Zap,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '../components/empty-state';
import { useRestoreSession } from '../features/auth/use-restore-session';
import { fetchCurrentUser, getApiErrorMessage } from '../services/api';

function getGreetingPrefix() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Chào buổi sáng';
  if (hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

type RingGaugeProps = {
  label: string;
  percent: number;
  strokeClass: string;
};

function RingGauge({ label, percent, strokeClass }: RingGaugeProps) {
  const radius = 34;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (Math.min(Math.max(percent, 0), 100) / 100) * circumference;

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex h-24 w-24 items-center justify-center">
        <svg className="h-24 w-24 -rotate-90" viewBox="0 0 84 84" aria-hidden="true">
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            strokeWidth="7"
            className="stroke-slate-200 dark:stroke-slate-800"
          />
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
            className={strokeClass}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-lg font-semibold text-slate-900 tabular-nums dark:text-slate-100">
            {percent}%
          </span>
          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{label}</span>
        </div>
      </div>
    </div>
  );
}

const STAT_CARDS = [
  {
    label: 'Tổng số VPS',
    value: '0',
    pill: '0%',
    icon: Server,
    iconBox: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
    pillStyle: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400',
  },
  {
    label: 'Đang hoạt động',
    value: '0',
    pill: '0%',
    icon: Play,
    iconBox: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
    pillStyle: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  {
    label: 'Ngoại tuyến',
    value: '0',
    pill: '0%',
    icon: Power,
    iconBox: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
    pillStyle: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
  },
  {
    label: 'Chưa kết nối Agent',
    value: '0',
    pill: '0%',
    icon: Link2Off,
    iconBox: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
    pillStyle: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  },
] as const;

const SERVER_COLUMNS = [
  'Tên VPS',
  'Hệ điều hành',
  'Địa chỉ IP',
  'Trạng thái Agent',
  'CPU',
  'RAM',
  'Disk',
  'Lần cập nhật cuối',
  'Chi tiết',
] as const;

const QUICK_ACTIONS = [
  { label: 'Thêm VPS', icon: Plus, tone: 'text-blue-600 dark:text-blue-400' },
  { label: 'Clone từ GitHub', icon: GitBranch, tone: 'text-slate-700 dark:text-slate-200' },
  { label: 'Gắn tên miền', icon: Globe, tone: 'text-sky-600 dark:text-sky-400' },
  { label: 'Cài đặt phần mềm', icon: Boxes, tone: 'text-slate-700 dark:text-slate-200' },
] as const;

export function DashboardPage() {
  const queryClient = useQueryClient();
  const session = useRestoreSession();
  const user = session.data;

  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [unavailableTitle, setUnavailableTitle] = useState<string | null>(null);

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const freshUser = await fetchCurrentUser();
      queryClient.setQueryData(['auth', 'session'], freshUser);
      const time = new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setRefreshMessage(`Đã đồng bộ dữ liệu tài khoản lúc ${time}.`);
    } catch (error) {
      setRefreshError(getApiErrorMessage(error, 'Không thể làm mới dữ liệu.'));
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="w-full space-y-5">
      {/* Greeting & Actions */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-[1.65rem] dark:text-slate-50">
            {getGreetingPrefix()},{' '}
            <span className="text-blue-600 dark:text-blue-400">{user?.fullName}</span>
          </h1>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Quản lý và giám sát toàn bộ hạ tầng máy chủ của bạn trên VPSHub.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleRefresh}
            disabled={refreshing}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-200 dark:hover:bg-slate-800/80"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Đang làm mới...' : 'Làm mới'}</span>
          </button>

          <button
            type="button"
            onClick={() => setUnavailableTitle('Thêm máy chủ')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-sm font-medium text-white transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Plus className="h-4 w-4" />
            <span>Thêm máy chủ</span>
          </button>
        </div>
      </div>

      {/* Refresh Feedback */}
      {refreshMessage && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs text-slate-600 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-300"
        >
          <span>{refreshMessage}</span>
          <button
            type="button"
            onClick={() => setRefreshMessage(null)}
            className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200"
            aria-label="Đóng thông báo"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {refreshError && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          {refreshError}
        </div>
      )}

      {/* 4 Stat Cards (2 cols mobile, 4 cols desktop) */}
      <section aria-label="Thống kê máy chủ" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {STAT_CARDS.map(({ label, value, pill, icon: Icon, iconBox, pillStyle }) => (
          <div
            key={label}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconBox}`}>
                <Icon className="h-5 w-5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">
                  {label}
                </p>
                <p className="mt-0.5 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
                  {value}
                </p>
              </div>
            </div>
            <span className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums sm:inline-flex ${pillStyle}`}>
              {pill}
            </span>
          </div>
        ))}
      </section>

      {/* Main Bento Grid */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.65fr_1fr]">
        {/* Left Column */}
        <div className="space-y-5">
          {/* Server List Card */}
          <section
            aria-label="Máy chủ của bạn"
            className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]"
          >
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800/80">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Máy chủ của bạn
                </h2>
              </div>
              <Link
                to="/servers"
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 transition hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
              >
                <span>Xem tất cả</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            {/* Table Column Header Structure (Desktop) */}
            <div className="hidden overflow-x-auto border-b border-slate-200 bg-slate-50/70 md:block dark:border-slate-800/80 dark:bg-slate-900/40">
              <table className="w-full text-left text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <thead>
                  <tr>
                    {SERVER_COLUMNS.map((col) => (
                      <th key={col} scope="col" className="px-3.5 py-2.5 whitespace-nowrap">
                        {col}
                      </th>
                    ))}
                  </tr>
                </thead>
              </table>
            </div>

            <div className="p-4 sm:p-5">
              <EmptyState
                icon={Server}
                badge="API quản lý VPS chưa khả dụng"
                title="Chưa có máy chủ VPS nào được kết nối"
                description="Backend hiện chưa triển khai API quản lý VPS. Sau khi kết nối dịch vụ quản lý máy chủ, danh sách VPS và thông số CPU, RAM, Disk sẽ hiển thị trực tiếp tại đây."
              >
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setUnavailableTitle('Thêm máy chủ')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Thêm VPS đầu tiên</span>
                  </button>
                </div>
              </EmptyState>
            </div>
          </section>

          {/* Bottom 2 Cards: Aggregate Resources + System Info */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tài nguyên tổng hợp
                </h2>
              </div>
              <div className="mt-5 grid grid-cols-3 gap-2">
                <RingGauge label="CPU" percent={0} strokeClass="stroke-blue-500" />
                <RingGauge label="RAM" percent={0} strokeClass="stroke-emerald-500" />
                <RingGauge label="Disk" percent={0} strokeClass="stroke-indigo-500" />
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
              <div className="flex items-center gap-2">
                <Server className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Thông tin hệ thống
                </h2>
              </div>
              <dl className="mt-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <Cpu className="h-3.5 w-3.5" />
                    <span>Agent kết nối</span>
                  </dt>
                  <dd className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                    0 / 0
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <Boxes className="h-3.5 w-3.5" />
                    <span>Phiên bản Agent</span>
                  </dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-300">Chưa có</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <Server className="h-3.5 w-3.5" />
                    <span>Hệ điều hành phổ biến</span>
                  </dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-300">—</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <HardDrive className="h-3.5 w-3.5" />
                    <span>Tổng dung lượng SSD</span>
                  </dt>
                  <dd className="font-medium text-slate-700 tabular-nums dark:text-slate-300">0 GB</dd>
                </div>
              </dl>
            </section>
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-5">
          {/* Quick Actions */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Thao tác nhanh
              </h2>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              {QUICK_ACTIONS.map(({ label, icon: Icon, tone }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => setUnavailableTitle(label)}
                  className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-4 text-center transition hover:border-blue-300 hover:bg-blue-50/50 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-blue-500/40 dark:hover:bg-slate-800/70"
                >
                  <Icon className={`h-5 w-5 ${tone}`} strokeWidth={1.85} />
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                    {label}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Recent Activity */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Activity className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Hoạt động gần đây
                </h2>
              </div>
              <Link
                to="/activity"
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 transition hover:text-blue-700 dark:text-blue-400 dark:hover:text-blue-300"
              >
                <span>Xem tất cả</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>

            <div className="mt-4 rounded-lg border border-dashed border-slate-200 px-4 py-8 text-center dark:border-slate-800">
              <Activity className="mx-auto h-5 w-5 text-slate-400" />
              <p className="mt-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                Chưa có hoạt động nào
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Nhật ký thao tác máy chủ sẽ hiển thị khi Backend triển khai API.
              </p>
            </div>
          </section>
        </div>
      </div>

      {/* Unavailable Feature Modal */}
      {unavailableTitle && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unavailable-modal-title"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-xl dark:border-slate-800 dark:bg-[#0d1424]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-400">
                  <Info className="h-4 w-4" />
                </div>
                <h3 id="unavailable-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  {unavailableTitle} — Chưa khả dụng
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUnavailableTitle(null)}
                aria-label="Đóng hộp thoại"
                className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              Backend hiện tại mới hỗ trợ xác thực tài khoản và quản lý phiên đăng nhập, chưa triển khai API cho tác vụ này.
            </p>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setUnavailableTitle(null)}
                className="inline-flex h-9 items-center rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
