import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowRight,
  BarChart3,
  Boxes,
  Clock,
  Cpu,
  ExternalLink,
  GitBranch,
  Globe,
  HardDrive,
  Info,
  Link2Off,
  MemoryStick,
  MoreHorizontal,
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
import { calcPercent, formatBytes, formatDateTime, formatRelativeTime } from '../lib/format';
import { auditActionLabel, auditStatusLabel } from '../lib/monitoring';
import { getApiErrorMessage } from '../services/api';
import { listAuditLogs, monitoringQuery, serverInventory } from '../services/monitoring';
import { getServerMetrics } from '../services/servers';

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

  const serversQuery = useQuery({ ...monitoringQuery, queryKey: ['servers', 'inventory'], queryFn: ({ signal }) => serverInventory(signal) });
  const activityQuery = useQuery({ ...monitoringQuery, queryKey: ['audit-logs', {}, 1, 5],
    queryFn: ({ signal }) => listAuditLogs({}, 1, 5, signal) });

  const [refreshing, setRefreshing] = useState(false);
  const [refreshMessage, setRefreshMessage] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [unavailableTitle, setUnavailableTitle] = useState<string | null>(null);

  const servers = serversQuery.data?.items ?? [];
  const total = serversQuery.data?.expectedTotal;
  const inventoryComplete = Boolean(serversQuery.data && !serversQuery.isError && servers.length === total);
  const resourceServers = servers.filter((server) => server.connectionStatus !== 'PENDING').slice(0, 3);
  const metricsQueries = useQueries({ queries: resourceServers.map((server) => ({
    ...monitoringQuery, queryKey: ['server-metrics', server.id], queryFn: ({ signal }) => getServerMetrics(server.id, signal),
  })) });
  const metricsByServerId = new Map(resourceServers.map((srv, idx) => [srv.id, metricsQueries[idx]?.data]));

  const stats = useMemo(() => {
    const online = servers.filter((s) => s.connectionStatus === 'ONLINE').length;
    const offline = servers.filter((s) => s.connectionStatus === 'OFFLINE').length;
    const pending = servers.filter((s) => s.connectionStatus === 'PENDING').length;
    const unknown = servers.filter((s) => s.connectionStatus === 'UNKNOWN').length;
    const disabled = servers.filter((s) => s.connectionStatus === 'DISABLED').length;
    const pct = (n: number) => total && inventoryComplete ? `${Math.round((n / total) * 100)}%` : null;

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
      pending, unknown, disabled,
      pctOnline: pct(online),
      pctOffline: pct(offline),
      pctPending: pct(pending),
      pctUnknown: pct(unknown),
      pctDisabled: pct(disabled),
      topOsLabel: topOs ? `${topOs[0]} (${topOs[1]})` : '—',
      totalRamLabel: totalRam > 0 ? formatBytes(totalRam) : '—',
    };
  }, [servers, total, inventoryComplete]);

  const handleRefresh = async () => {
    setRefreshing(true);
    setRefreshError(null);
    try {
      await Promise.all([
        serversQuery.refetch({ throwOnError: true }), activityQuery.refetch({ throwOnError: true }),
        queryClient.invalidateQueries({ queryKey: ['server-metrics'] }, { throwOnError: true }),
      ]);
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
      value: serversQuery.isError ? '—' : total ?? '—',
      pill: null,
      icon: Server,
      iconBox: 'bg-blue-50 text-blue-600 dark:bg-blue-500/15 dark:text-blue-400',
      pillStyle: 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-400',
    },
    {
      label: 'Đang hoạt động',
      value: inventoryComplete ? stats.online : '—',
      pill: stats.pctOnline,
      icon: Play,
      iconBox: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400',
      pillStyle: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-400',
    },
    {
      label: 'Ngoại tuyến',
      value: inventoryComplete ? stats.offline : '—',
      pill: stats.pctOffline,
      icon: Power,
      iconBox: 'bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400',
      pillStyle: 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-400',
    },
    {
      label: 'Chưa kết nối Agent',
      value: inventoryComplete ? stats.pending : '—',
      pill: stats.pctPending,
      icon: Link2Off,
      iconBox: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400',
      pillStyle: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    },
    {
      label: 'Chưa xác định', value: inventoryComplete ? stats.unknown : '—', pill: stats.pctUnknown, icon: AlertCircle,
      iconBox: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
      pillStyle: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
    },
    {
      label: 'Đã vô hiệu hóa', value: inventoryComplete ? stats.disabled : '—', pill: stats.pctDisabled, icon: Power,
      iconBox: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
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
      <section aria-label="Thống kê máy chủ" className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-3 xl:grid-cols-6">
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
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
                <p className="mt-0.5 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
                  {value}
                </p>
              </div>
            </div>
            {pill && <span className={`hidden shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums 2xl:inline-flex ${pillStyle}`}>{pill}</span>}
          </div>
        ))}
      </section>

      {/* Main Bento Grid */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1.65fr_1fr] xl:items-stretch">
        {/* Left Column */}
        <div className="flex min-h-0 flex-col gap-5">
          <section
            aria-label="Máy chủ của bạn"
            className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]"
          >
            <div className="flex shrink-0 items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800/80">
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
            ) : serversQuery.isError && !servers.length ? (
              <p className="p-5 text-sm text-slate-500 dark:text-slate-400">Không thể hiển thị danh sách VPS.</p>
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
              <div className="min-h-0 divide-y divide-slate-200 xl:h-0 xl:min-h-[240px] xl:flex-1 xl:overflow-y-auto dark:divide-slate-800/80">
                {servers.map((server) => {
                  const srvMetrics = metricsByServerId.get(server.id);
                  const cpuPct = srvMetrics ? Math.min(100, Math.max(0, srvMetrics.cpu_usage)) : 0;
                  const ramPct = srvMetrics ? calcPercent(srvMetrics.ram_used_bytes, srvMetrics.ram_total_bytes) : 0;
                  const isDisconnected =
                    server.connectionStatus === 'OFFLINE' ||
                    server.connectionStatus === 'DISABLED' ||
                    server.connectionStatus === 'PENDING';

                  return (
                    <div
                      key={server.id}
                      className="px-4 py-3.5 transition hover:bg-slate-50/70 sm:px-5 dark:hover:bg-slate-900/40"
                    >
                      {/* Mobile Card Layout */}
                      <div className="space-y-2.5 sm:hidden">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-3">
                            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-600 dark:border-slate-800 dark:bg-slate-900 dark:text-blue-400">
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
                                <ServerStatusBadge status={server.connectionStatus} />
                              </div>
                              <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                                {server.public_ip || server.hostname || 'Chưa có IP'} •{' '}
                                {server.os_name ? `${server.os_name} ${server.os_version ?? ''}`.trim() : 'Chưa đồng bộ OS'}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => navigate(`/servers/${server.id}`)}
                            aria-label={`Chi tiết ${server.name}`}
                            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                          >
                            <MoreHorizontal className="h-4 w-4" />
                          </button>
                        </div>

                        {/* 3-column spec & time strip */}
                        <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] text-slate-600 dark:border-slate-800 dark:bg-[#090f1d] dark:text-slate-300">
                          <div className="flex items-center gap-1.5 truncate">
                            <Cpu className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="truncate tabular-nums">{server.cpu_cores ? `${server.cpu_cores} vCPU` : '—'}</span>
                          </div>
                          <div className="flex items-center gap-1.5 truncate">
                            <MemoryStick className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="truncate tabular-nums">{formatBytes(server.total_ram_bytes)}</span>
                          </div>
                          <div className="flex items-center gap-1.5 truncate">
                            <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="truncate">{formatRelativeTime(server.lastContactAt ?? server.last_seen_at)}</span>
                          </div>
                        </div>

                        {/* Bottom metrics or offline strip */}
                        {isDisconnected ? (
                          <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-[#090f1d]">
                            <span className="flex min-w-0 items-center gap-1.5 text-slate-500 dark:text-slate-400">
                              <Info className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                              <span className="truncate">
                                {server.connectionStatus === 'PENDING' ? 'Chưa cài đặt Agent' : 'Không thể kết nối đến Agent'}
                              </span>
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleRefresh()}
                              disabled={refreshing}
                              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
                              <span>Kiểm tra lại</span>
                            </button>
                          </div>
                        ) : srvMetrics ? (
                          <div className="grid grid-cols-[0.85fr_1.15fr] items-center gap-3 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-[#090f1d]">
                            <div className="flex items-center gap-2">
                              <span className="text-slate-500 dark:text-slate-400">CPU</span>
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                <div className="h-full rounded-full bg-emerald-500" style={{ width: `${cpuPct}%` }} />
                              </div>
                              <span className="font-medium text-slate-800 tabular-nums dark:text-slate-200">
                                {cpuPct.toFixed(0)}%
                              </span>
                            </div>
                            <div className="flex items-center gap-2 border-l border-slate-200 pl-3 dark:border-slate-800">
                              <span className="text-slate-500 dark:text-slate-400">RAM</span>
                              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                                <div className="h-full rounded-full bg-blue-500" style={{ width: `${ramPct}%` }} />
                              </div>
                              <span className="truncate font-medium text-slate-800 tabular-nums dark:text-slate-200">
                                {formatBytes(srvMetrics.ram_used_bytes)} ({ramPct}%)
                              </span>
                            </div>
                          </div>
                        ) : null}
                      </div>

                      {/* Desktop Row Layout */}
                      <div className="hidden sm:flex sm:items-center sm:justify-between sm:gap-3">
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
                              <ServerStatusBadge status={server.connectionStatus} />
                            </div>
                            <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                              {server.public_ip || server.hostname || 'Chưa có IP'} •{' '}
                              {server.os_name ? `${server.os_name} ${server.os_version ?? ''}`.trim() : 'Chưa đồng bộ OS'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-end gap-4">
                          <div className="text-right text-xs text-slate-500 dark:text-slate-400">
                            <p>{server.cpu_cores ? `${server.cpu_cores} vCPU` : '—'} • {formatBytes(server.total_ram_bytes)}</p>
                            <p className="text-[11px]">{formatRelativeTime(server.lastContactAt ?? server.last_seen_at)}</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/servers/${server.id}`)}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <span>Chi tiết</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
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
              {resourceServers.length === 0 ? <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">{serversQuery.isPending ? 'Đang tải VPS…' : serversQuery.isError ? 'Không tải được dữ liệu VPS.' : 'Chưa có VPS để hiển thị tài nguyên.'}</p> :
                <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                  {resourceServers.map((server, index) => {
                    const query = metricsQueries[index];
                    const metric = query.data;
                    const old = metric && (server.connectionStatus === 'OFFLINE' || server.connectionStatus === 'DISABLED' ||
                      Date.now() - Date.parse(metric.collectedAt) >= 300_000);
                    return <li key={server.id} className="space-y-1 py-2 text-xs first:pt-0">
                      <Link className="break-words font-medium text-blue-600 hover:underline dark:text-blue-400" to={`/servers/${server.id}`}>{server.name}</Link>
                      {query.isError && <p className="text-rose-700 dark:text-rose-300">Không tải được tài nguyên đã lưu.</p>}
                      {metric ? <>
                        <p>CPU {metric.cpu_usage.toFixed(1)}% · RAM {calcPercent(metric.ram_used_bytes, metric.ram_total_bytes)}% · Đĩa {calcPercent(metric.disk_used_bytes, metric.disk_total_bytes)}%</p>
                        <p className="text-slate-500 dark:text-slate-400">{formatDateTime(metric.collectedAt)}{old ? ' · Dữ liệu cũ' : ''}</p>
                      </> : !query.isError && <p className="text-slate-500 dark:text-slate-400">{query.isPending ? 'Đang tải…' : 'Chưa có snapshot tài nguyên.'}</p>}
                    </li>;
                  })}
                </ul>}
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
                    {inventoryComplete ? `${stats.online} / ${total}` : '—'}
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <Server className="h-3.5 w-3.5" />
                    <span>Hệ điều hành phổ biến</span>
                  </dt>
                  <dd className="font-medium text-slate-700 dark:text-slate-300">{inventoryComplete ? stats.topOsLabel : '—'}</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                    <HardDrive className="h-3.5 w-3.5" />
                    <span>Tổng RAM đã đồng bộ</span>
                  </dt>
                  <dd className="font-medium text-slate-700 tabular-nums dark:text-slate-300">
                    {inventoryComplete ? stats.totalRamLabel : '—'}
                  </dd>
                </div>
              </dl>
            </section>
          </div>
        </div>

        {/* Right Column */}
        <div className="flex min-h-0 flex-col gap-5">
          <section className="shrink-0 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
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

            {activityQuery.isPending ? <p role="status" className="mt-4 text-xs text-slate-500">Đang tải hoạt động…</p> :
              activityQuery.isError ? <p role="alert" className="mt-4 text-xs text-rose-700 dark:text-rose-300">{getApiErrorMessage(activityQuery.error, 'Không thể tải hoạt động gần đây.')}</p> :
              !activityQuery.data.items.length ? <p className="mt-4 text-xs text-slate-500 dark:text-slate-400">Chưa có hoạt động.</p> :
              <ul className="mt-3 divide-y divide-slate-200 dark:divide-slate-800">
                {activityQuery.data.items.map((row) => <li key={row.id} className="flex justify-between gap-3 py-2 text-xs">
                  <div className="min-w-0"><p className="font-medium">{auditActionLabel(row.action)}</p><p className="break-words text-slate-500 dark:text-slate-400">{row.serverName ?? 'Tài khoản'} · {auditStatusLabel[row.status]}</p></div>
                  <time dateTime={row.createdAt} title={formatDateTime(row.createdAt)} className="shrink-0 text-slate-500 dark:text-slate-400">{formatRelativeTime(row.createdAt)}</time>
                </li>)}
              </ul>}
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
