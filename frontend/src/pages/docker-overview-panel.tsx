import {
  Activity,
  ArrowRight,
  BarChart3,
  Box,
  CheckCircle2,
  Container,
  Cpu,
  Database,
  FileText,
  FolderGit2,
  FolderKanban,
  HardDrive,
  Info,
  Layers,
  Play,
  RefreshCw,
  RotateCw,
  Server,
  Settings,
  Share2,
  Square,
  Terminal,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { calcPercent, formatBytes, formatDateTime } from '../lib/format';
import type { DockerKind, DockerResult } from '../services/docker';
import type { AgentTask, ServerMetrics } from '../types/api';

type Tab = DockerKind | 'overview' | 'disk';

type DockerOverviewPanelProps = {
  serverId: string;
  overview?: DockerResult;
  composeSnapshot?: DockerResult;
  diskSnapshot?: DockerResult;
  metrics?: ServerMetrics | null;
  recentTasks?: AgentTask[];
  lastUpdatedAt?: string;
  active: string;
  admin: boolean;
  onRefreshOverview: () => void;
  onRefreshDisk: () => void;
  onNavigateTab: (tab: Tab) => void;
  onDaemonAction: (op: 'start' | 'stop' | 'restart' | 'logs') => void;
};

const statusConfig: Record<
  NonNullable<DockerResult['status']>,
  { label: string; badge: string }
> = {
  running: {
    label: 'Đang hoạt động',
    badge:
      'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  stopped: {
    label: 'Đã dừng',
    badge:
      'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400',
  },
  'not-installed': {
    label: 'Chưa cài Docker',
    badge:
      'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
  },
  'permission-denied': {
    label: 'Agent thiếu quyền Docker',
    badge:
      'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400',
  },
  incompatible: {
    label: 'API không tương thích',
    badge:
      'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300',
  },
};

const cardClass =
  'rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]';

export function DockerOverviewPanel({
  serverId,
  overview,
  composeSnapshot,
  diskSnapshot,
  metrics,
  recentTasks,
  lastUpdatedAt,
  active,
  admin,
  onRefreshOverview,
  onRefreshDisk,
  onNavigateTab,
  onDaemonAction,
}: DockerOverviewPanelProps) {
  const statusInfo = overview?.status ? statusConfig[overview.status] : null;
  const isOverviewBusy = active === 'overview';
  const isDiskBusy = active === 'disk';
  const daemonReady = admin && Boolean(overview?.systemdStatus) && !active;

  const statCards: {
    label: string;
    value: string | number;
    tab: Tab;
    icon: typeof Play;
    boxClass: string;
    iconClass: string;
  }[] = [
    {
      label: 'Đang chạy',
      value: overview?.info?.ContainersRunning ?? '—',
      tab: 'containers',
      icon: Play,
      boxClass:
        'border-emerald-200/80 bg-emerald-50/40 hover:border-emerald-300 dark:border-emerald-500/20 dark:bg-emerald-500/[0.06] dark:hover:border-emerald-500/40',
      iconClass: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    },
    {
      label: 'Đã dừng',
      value: overview?.info?.ContainersStopped ?? '—',
      tab: 'containers',
      icon: Square,
      boxClass:
        'border-slate-200 bg-slate-50/60 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/50 dark:hover:border-slate-700',
      iconClass: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
    },
    {
      label: 'Images',
      value: overview?.info?.Images ?? '—',
      tab: 'images',
      icon: Layers,
      boxClass:
        'border-blue-200/80 bg-blue-50/40 hover:border-blue-300 dark:border-blue-500/20 dark:bg-blue-500/[0.06] dark:hover:border-blue-500/40',
      iconClass: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
    },
    {
      label: 'Volumes',
      value: overview?.volumes ?? '—',
      tab: 'volumes',
      icon: Database,
      boxClass:
        'border-violet-200/80 bg-violet-50/40 hover:border-violet-300 dark:border-violet-500/20 dark:bg-violet-500/[0.06] dark:hover:border-violet-500/40',
      iconClass: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
    },
    {
      label: 'Networks',
      value: overview?.networks ?? '—',
      tab: 'networks',
      icon: Share2,
      boxClass:
        'border-cyan-200/80 bg-cyan-50/40 hover:border-cyan-300 dark:border-cyan-500/20 dark:bg-cyan-500/[0.06] dark:hover:border-cyan-500/40',
      iconClass: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400',
    },
    {
      label: 'Compose Projects',
      value: composeSnapshot?.items ? composeSnapshot.items.length : '—',
      tab: 'compose',
      icon: FolderKanban,
      boxClass:
        'border-amber-200/80 bg-amber-50/40 hover:border-amber-300 dark:border-amber-500/20 dark:bg-amber-500/[0.06] dark:hover:border-amber-500/40',
      iconClass: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
    },
  ];

  const infoRows: { label: string; value: string; icon: typeof Server; mono?: boolean; pill?: boolean }[] = [
    { label: 'Docker Engine', value: String(overview?.engine?.Version ?? '—'), icon: Container },
    { label: 'API Version', value: String(overview?.engine?.ApiVersion ?? '—'), icon: FileText },
    { label: 'Docker Compose', value: String(overview?.composeVersion ?? '—'), icon: Layers },
    { label: 'Storage Driver', value: String(overview?.info?.Driver ?? '—'), icon: HardDrive },
    { label: 'Cgroup Version', value: String(overview?.info?.CgroupVersion ?? '—'), icon: Cpu },
    { label: 'Docker Socket', value: String(overview?.socket ?? '—'), icon: Terminal, mono: true },
    { label: 'Docker Root Dir', value: String(overview?.info?.DockerRootDir ?? '—'), icon: FolderGit2, mono: true },
    { label: 'docker.service', value: String(overview?.systemdStatus ?? '—'), icon: Server, pill: true },
  ];

  const cpuPercent = metrics ? Math.min(100, Math.max(0, metrics.cpu_usage)) : 0;
  const ramPercent = metrics ? calcPercent(metrics.ram_used_bytes, metrics.ram_total_bytes) : 0;
  const diskUsageValues = diskSnapshot?.usage ? Object.values(diskSnapshot.usage) : [];
  const totalDockerBytes = diskUsageValues.reduce((sum, val) => sum + (Number.isFinite(val) ? val : 0), 0);
  const dockerDiskPercent =
    metrics && Number(metrics.disk_total_bytes) > 0 && diskSnapshot?.usage
      ? Math.min(100, Math.round((totalDockerBytes / Number(metrics.disk_total_bytes)) * 1000) / 10)
      : null;

  const dockerTasks = (recentTasks ?? []).filter((t) => {
    const action = t.action as string;
    return action === 'DOCKER_READ' || action === 'DOCKER_WRITE';
  });

  return (
    <div className="space-y-4">
      {/* Row 1: Docker Engine + 6 Stat Cards (Left) | Thông tin Docker (Right) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.55fr_1fr]">
        <div className="flex flex-col gap-4">
          {/* Docker Engine Card */}
          <section className={`${cardClass} p-4 sm:p-5`}>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-sky-500/15 text-sky-600 dark:text-sky-400">
                  <Container className="h-6 w-6" strokeWidth={1.85} />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-50">
                      Docker Engine
                    </h2>
                    {statusInfo ? (
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${statusInfo.badge}`}>
                        {statusInfo.label}
                      </span>
                    ) : (
                      <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                        {isOverviewBusy ? 'Đang kiểm tra...' : 'Chưa tải dữ liệu'}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                    {overview?.engine
                      ? `Version ${overview.engine.Version} · API ${overview.engine.ApiVersion}${
                          overview.composeVersion ? ` · Compose ${overview.composeVersion}` : ''
                        }`
                      : 'Nhấn làm mới để lấy thông tin Docker Engine từ VPS.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <div className="text-left text-xs text-slate-500 sm:text-right dark:text-slate-400">
                  <p>Cập nhật lần cuối</p>
                  <p className="font-medium text-slate-700 tabular-nums dark:text-slate-300">
                    {lastUpdatedAt ? formatDateTime(lastUpdatedAt) : '—'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onRefreshOverview}
                  disabled={Boolean(active)}
                  title="Làm mới tổng quan Docker"
                  aria-label="Làm mới tổng quan Docker"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <RefreshCw className={`h-4 w-4 ${isOverviewBusy ? 'animate-spin' : ''}`} />
                </button>
              </div>
            </div>

            {overview?.status === 'permission-denied' && (
              <p className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
                Agent thiếu quyền truy cập Docker.{' '}
                <Link className="font-semibold underline" to={`/servers/${serverId}`}>
                  Mở chi tiết VPS
                </Link>{' '}
                để xem lệnh đổi Agent sang Administrator qua SSH.
              </p>
            )}
          </section>

          {/* 6 Stat Cards */}
          <section aria-label="Thống kê Docker" className="grid flex-1 grid-cols-2 gap-3.5 sm:grid-cols-3">
            {statCards.map(({ label, value, tab, icon: Icon, boxClass, iconClass }) => (
              <button
                key={label}
                type="button"
                onClick={() => onNavigateTab(tab)}
                className={`flex items-center gap-4 rounded-xl border p-5 text-left transition ${boxClass}`}
              >
                <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${iconClass}`}>
                  <Icon className="h-5 w-5" strokeWidth={2} />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-xs font-medium text-slate-600 dark:text-slate-300">
                    {label}
                  </p>
                  <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900 tabular-nums sm:text-[1.75rem] dark:text-slate-50">
                    {value}
                  </p>
                </div>
              </button>
            ))}
          </section>
        </div>

        {/* Thông tin Docker */}
        <section className={`${cardClass} p-4 sm:p-5`}>
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-sky-600 dark:text-sky-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Thông tin Docker
            </h2>
          </div>

          <dl className="mt-4 divide-y divide-slate-100 text-xs dark:divide-slate-800/70">
            {infoRows.map(({ label, value, icon: Icon, mono, pill }) => (
              <div key={label} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <dt className="flex items-center gap-2 text-slate-500 dark:text-slate-400">
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{label}</span>
                </dt>
                <dd className="min-w-0 text-right">
                  {pill && value !== '—' ? (
                    <span
                      className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        value === 'active'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      {value}
                    </span>
                  ) : (
                    <span
                      className={`block truncate font-semibold text-slate-900 dark:text-slate-100 ${
                        mono ? 'font-mono text-[11px]' : ''
                      }`}
                    >
                      {value}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>

      {/* Row 2: Sử dụng tài nguyên (Docker) | Dung lượng Docker */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${cardClass} p-4 sm:p-5`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Sử dụng tài nguyên (VPS)
              </h2>
            </div>
            <Link
              to={`/servers/${serverId}`}
              className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              Xem snapshot
            </Link>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-[#090f1d]">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <Cpu className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">CPU</p>
                  <p className="text-base font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {metrics ? `${cpuPercent.toFixed(1)}%` : '—'}
                  </p>
                </div>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-emerald-500 transition-[width]"
                  style={{ width: `${metrics ? cpuPercent : 0}%` }}
                />
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-[#090f1d]">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400">
                  <Activity className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">RAM</p>
                  <p className="truncate text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                    {metrics
                      ? `${formatBytes(metrics.ram_used_bytes)} / ${formatBytes(metrics.ram_total_bytes)}`
                      : '—'}
                  </p>
                </div>
              </div>
              <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-blue-500 transition-[width]"
                  style={{ width: `${metrics ? ramPercent : 0}%` }}
                />
              </div>
            </div>
          </div>
        </section>

        <section className={`${cardClass} p-4 sm:p-5`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <HardDrive className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Dung lượng Docker
              </h2>
            </div>
            <button
              type="button"
              onClick={onRefreshDisk}
              disabled={Boolean(active)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline disabled:opacity-50 dark:text-blue-400"
            >
              <RefreshCw className={`h-3 w-3 ${isDiskBusy ? 'animate-spin' : ''}`} />
              <span>{diskSnapshot?.usage ? 'Đo lại' : 'Kiểm tra dung lượng'}</span>
            </button>
          </div>

          <div className="mt-5 space-y-3">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-300">
                {diskSnapshot?.usage ? (
                  <>
                    Đã sử dụng{' '}
                    <strong className="font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                      {formatBytes(totalDockerBytes)}
                    </strong>
                    {metrics?.disk_total_bytes ? ` / ${formatBytes(metrics.disk_total_bytes)}` : ''}
                  </>
                ) : (
                  'Chưa tải thông tin dung lượng Docker.'
                )}
              </span>
              <span className="font-semibold text-slate-900 tabular-nums dark:text-slate-100">
                {dockerDiskPercent !== null ? `${dockerDiskPercent}%` : '—'}
              </span>
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-blue-500 transition-[width]"
                style={{ width: `${dockerDiskPercent ?? 0}%` }}
              />
            </div>

            {diskSnapshot?.usage && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[11px] text-slate-500 dark:text-slate-400">
                {Object.entries(diskSnapshot.usage).map(([k, v]) => (
                  <span key={k}>
                    {k}: <strong className="font-medium text-slate-700 dark:text-slate-300">{formatBytes(v)}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Row 3: Quản lý dịch vụ Docker | Hoạt động gần đây */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={`${cardClass} p-4 sm:p-5`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Settings className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quản lý dịch vụ Docker
              </h2>
            </div>
            {!admin && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Yêu cầu quyền Administrator
              </span>
            )}
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <button
              type="button"
              disabled={!daemonReady}
              onClick={() => onDaemonAction('start')}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <Play className="h-3.5 w-3.5" />
              <span>Khởi động</span>
            </button>

            <button
              type="button"
              disabled={!daemonReady}
              onClick={() => onDaemonAction('stop')}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300 dark:hover:bg-rose-500/25"
            >
              <Square className="h-3.5 w-3.5" />
              <span>Dừng</span>
            </button>

            <button
              type="button"
              disabled={!daemonReady}
              onClick={() => onDaemonAction('restart')}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCw className="h-3.5 w-3.5" />
              <span>Khởi động lại</span>
            </button>

            <button
              type="button"
              disabled={!daemonReady}
              onClick={() => onDaemonAction('logs')}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Nhật ký</span>
            </button>
          </div>
        </section>

        <section className={`${cardClass} p-4 sm:p-5`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Hoạt động gần đây
              </h2>
            </div>
            <Link
              to={`/servers/${serverId}`}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
            >
              <span>Xem tất cả</span>
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <div className="mt-3 space-y-2">
            {dockerTasks.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 px-4 py-4 text-center text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                Chưa có tác vụ Docker nào được ghi nhận gần đây.
              </div>
            ) : (
              dockerTasks.slice(0, 1).map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 dark:border-slate-800 dark:bg-[#090f1d]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <CheckCircle2
                      className={`h-4 w-4 shrink-0 ${
                        t.status === 'SUCCESS'
                          ? 'text-emerald-500'
                          : t.status === 'FAILED' || t.status === 'TIMEOUT'
                            ? 'text-rose-500'
                            : 'text-blue-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-slate-900 dark:text-slate-100">
                        {(t.action as string) === 'DOCKER_WRITE' ? 'Thao tác ghi Docker' : 'Đọc thông tin Docker'}
                      </p>
                      <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {t.status} · {formatDateTime(t.completed_at ?? t.created_at)}
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                    {t.action}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
