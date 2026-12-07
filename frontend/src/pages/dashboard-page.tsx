import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BarChart3,
  Boxes,
  Cpu,
  ExternalLink,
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
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AddServerModal } from '../components/add-server-modal';
import { EmptyState } from '../components/empty-state';
import { ServerStatusBadge } from '../components/server-status-badge';
import { useRestoreSession } from '../features/auth/use-restore-session';
import { formatBytes, formatRelativeTime } from '../lib/format';
import { fetchCurrentUser, getApiErrorMessage } from '../services/api';
import { listServers } from '../services/servers';

function getGreetingPrefix() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Chào buổi sáng';
  if (hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

const QUICK_ACTIONS = [
  { label: 'Thêm VPS', icon: Plus, tone: 'text-blue-600 dark:text-blue-400', action: 'add-server' as const },
  { label: 'Clone từ GitHub', icon: GitBranch, tone: 'text-slate-700 dark:text-slate-200', action: 'unavailable' as const },
  { label: 'Gắn tên miền', icon: Globe, tone: 'text-sky-600 dark:text-sky-400', action: 'unavailable' as const },
  { label: 'Cài đặt phần mềm', icon: Boxes, tone: 'text-slate-700 dark:text-slate-200', action: 'unavailable' as const },
];

export function DashboardPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const session = useRestoreSession();
  const user = session.data;

  const serversQuery = useQuery({
    queryKey: ['servers', 1, 20],
    queryFn: () => listServers(1, 20),
    refetchOnWindowFocus: false,
  });

  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [unavailableTitle, setUnavailableTitle] = useState<string | null>(null);

  const servers = serversQuery.data?.items ?? [];
  const total = serversQuery.data?.total ?? 0;

  const stats = useMemo(() => {
    const online = servers.filter((s) => s.connectionStatus === 'ONLINE').length;
    const offline = servers.filter((s) => s.connectionStatus === 'OFFLINE').length;
    const pendingOrUnknown = servers.filter(
      (s) => s.connectionStatus === 'PENDING' || s.connectionStatus === 'UNKNOWN',
    ).length;
    const pct = (n: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : '0%');

    const osCounts = new Map<string, number>();
    let totalRam = 0;
    for (const s of servers) {
      if (s.os_name) osCounts.set(s.os_name, (osCounts.get(s.os_name) ?? 0) + 1);
      if (s.total_ram_bytes) {
        const ram = Number(s.total_ram_bytes);
        if (Number.isFinite(ram)) totalRam += ram;
      }
    }
    const topOs = Array.from(osCounts.entries()).sort((a, b) => b[1] - a[1])[0];

    return {
      online,
      offline,
      pendingOrUnknown,
      pctOnline: pct(online),
      pctOffline: pct(offline),
      pctPending: pct(pendingOrUnknown),
      topOsLabel: topOs ? `${topOs[0]} (${topOs[1]})` : '—',
      totalRamLabel: totalRam > 0 ? formatBytes(totalRam) : '—',
    };
  }, [servers, total]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      const [freshUser] = await Promise.all([fetchCurrentUser(), serversQuery.refetch()]);
      queryClient.setQueryData(['auth', 'session'], freshUser);
      const time = new Date().toLocaleTimeString('vi-VN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      setRefreshMessage(`Đã đồng bộ dữ liệu lúc ${time}.`);
    } catch (error) {
      setRefreshError(getApiErrorMessage(error, 'Không thể làm mới dữ liệu.'));
    } finally {
      setRefreshing(false);
    }
  };

  const statCards = [
    {
      label: 'Tổng số VPS',
      value: String(total),
      pill: total > 0 ? `${servers.length}/${total}` : '0%',
      icon: Server,
      iconBox: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
      pillStyle: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400',
    },
    {
      label: 'Đang hoạt động',
      value: String(stats.online),
      pill: stats.pctOnline,
      icon: Play,
      iconBox: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
      pillStyle: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
    },
    {
      label: 'Ngoại tuyến',
      value: String(stats.offline),
      pill: stats.pctOffline,
      icon: Power,
      iconBox: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
      pillStyle: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
    },
    {
      label: 'Chưa kết nối Agent',
      value: String(stats.pendingOrUnknown),
      pill: stats.pctPending,
      icon: Link2Off,
      iconBox: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
      pillStyle: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    },
  ];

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
            disabled={refreshing || serversQuery.isFetching}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-200 dark:hover:bg-slate-800/80"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing || serversQuery.isFetching ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Đang làm mới...' : 'Làm mới'}</span>
          </button>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-sm font-medium text-white transition hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <Plus className="h-4 w-4" />
            <span>Thêm máy chủ</span>
          </button>
        </div>
      </div>

      {/* Feedback banners */}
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

      {(refreshError || serversQuery.isError) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{refreshError ?? getApiErrorMessage(serversQuery.error, 'Không thể tải danh sách máy chủ.')}</span>
        </div>
      )}

      {/* 4 Stat Cards */}
      <section aria-label="Thống kê máy chủ" className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {statCards.map(({ label, value, pill, icon: Icon, iconBox, pillStyle }) => (
          <div
            key={label}
            className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${iconBox}`}>
                <Icon className="h-5 w-5" strokeWidth={2} />
              </div>
              <div className="min-w-0">
                <p className="truncate text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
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

            {serversQuery.isPending ? (
              <div className="p-6 text-center text-sm text-slate-500 dark:text-slate-400">
                Đang tải danh sách máy chủ...
              </div>
            ) : servers.length === 0 ? (
              <div className="p-4 sm:p-5">
                <EmptyState
                  icon={Server}
                  title="Chưa có máy chủ VPS nào"
                  description="Thêm VPS đầu tiên để nhận token cài đặt Agent và bắt đầu giám sát tài nguyên theo thời gian thực."
                >
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => setAddModalOpen(true)}
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700"
                    >
                      <Plus className="h-4 w-4" />
                      <span>Thêm VPS đầu tiên</span>
                    </button>
                  </div>
                </EmptyState>
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
                {servers.slice(0, 6).map((server) => (
                  <div
                    key={server.id}
                    className="flex flex-col gap-3 px-5 py-3.5 transition hover:bg-slate-50/70 sm:flex-row sm:items-center sm:justify-between dark:hover:bg-slate-900/40"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-800 dark:bg-slate-900 dark:text-blue-400">
                        <Server className="h-4 w-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            to={`/servers/${server.id}`}
                            className="truncate text-sm font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                          >
                            {server.name}
                          </Link>
                          <ServerStatusBadge status={server.connectionStatus} source={server.connectionSource} />
                        </div>
                        <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                          {server.public_ip || server.hostname || 'Chưa có IP'} •{' '}
                          {server.os_name ? `${server.os_name} ${server.os_version ?? ''}`.trim() : 'Chưa đồng bộ OS'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-4 sm:justify-end">
                      <div className="text-right text-xs text-slate-500 dark:text-slate-400">
                        <p>{server.cpu_cores ? `${server.cpu_cores} vCPU` : '—'} • {formatBytes(server.total_ram_bytes)}</p>
                        <p className="text-[11px]">{formatRelativeTime(server.last_seen_at)}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigate(`/servers/${server.id}`)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                      >
                        <span>Chi tiết</span>
                        <ExternalLink className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Bottom 2 Cards */}
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
              <div className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Tài nguyên chi tiết
                </h2>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Để tránh làm phiền Agent khi không sử dụng, VPSHub chỉ thu thập thông số CPU, RAM và Disk trực tiếp khi bạn mở trang chi tiết của từng VPS hoặc nhấn Làm mới.
              </p>
              <div className="mt-4">
                <Link
                  to="/servers"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 dark:text-blue-400"
                >
                  <span>Chọn VPS để xem tài nguyên</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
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
                    <span>VPS trực tuyến</span>
                  </dt>
                  <dd className="rounded bg-slate-100 px-2 py-0.5 font-semibold text-slate-700 tabular-nums dark:bg-slate-800 dark:text-slate-300">
                    {stats.online} / {total}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <Server className="h-3.5 w-3.5" />
                    <span>Hệ điều hành phổ biến</span>
                  </dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-300">{stats.topOsLabel}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <HardDrive className="h-3.5 w-3.5" />
                    <span>Tổng RAM đã đồng bộ</span>
                  </dt>
                  <dd className="font-medium text-slate-700 tabular-nums dark:text-slate-300">
                    {stats.totalRamLabel}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </div>

        {/* Right Column */}
        <div className="space-y-5">
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Thao tác nhanh
              </h2>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3">
              {QUICK_ACTIONS.map(({ label, icon: Icon, tone, action }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => (action === 'add-server' ? setAddModalOpen(true) : setUnavailableTitle(label))}
                  className="flex flex-col items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-4 text-center transition hover:border-blue-300 hover:bg-blue-50/50 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-blue-500/40 dark:hover:bg-slate-800/70"
                >
                  <Icon className={`h-5 w-5 ${tone}`} strokeWidth={1.85} />
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-200">{label}</span>
                </button>
              ))}
            </div>
          </section>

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
                API nhật ký toàn cục chưa khả dụng
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Bạn có thể xem lịch sử tác vụ của từng máy chủ trong trang chi tiết VPS.
              </p>
            </div>
          </section>
        </div>
      </div>

      <AddServerModal open={addModalOpen} onClose={() => setAddModalOpen(false)} />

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
              Backend hiện tại hỗ trợ xác thực tài khoản và quản lý VPS/Agent Phase 2, chưa triển khai API cho tác vụ này.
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
