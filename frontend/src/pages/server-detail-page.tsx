import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Cpu,
  Edit3,
  HardDrive,
  KeyRound,
  Loader2,
  Network,
  PowerOff,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldAlert,
  Terminal,
  XCircle,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { EditServerModal } from '../components/edit-server-modal';
import { EmptyState } from '../components/empty-state';
import { EnrollmentModal } from '../components/enrollment-modal';
import { ServerStatusBadge, TaskStatusBadge } from '../components/server-status-badge';
import { useTaskRunner } from '../features/servers/use-task-runner';
import { calcPercent, formatBps, formatBytes, formatDateTime, formatUptime } from '../lib/format';
import { getApiErrorMessage } from '../services/api';
import {
  disableServer,
  getServer,
  getServerAgent,
  getServerMetrics,
  listServerTasks,
  renewRegistrationToken,
  revokeServerAgent,
} from '../services/servers';
import type {
  AgentAction,
  DetectSoftwareResult,
  EnrollmentInfo,
  ListPortsResult,
  ListProcessesResult,
  SystemInfoResult,
} from '../types/api';

type DetailTab = 'overview' | 'processes' | 'ports' | 'software' | 'agent';

const TABS: { id: DetailTab; label: string; icon: typeof Server }[] = [
  { id: 'overview', label: 'Tài nguyên & Hệ thống', icon: Cpu },
  { id: 'processes', label: 'Tiến trình', icon: Activity },
  { id: 'ports', label: 'Cổng mạng', icon: Network },
  { id: 'software', label: 'Phần mềm', icon: Boxes },
  { id: 'agent', label: 'Agent & Tác vụ', icon: Terminal },
];

export function ServerDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [editOpen, setEditOpen] = useState(false);
  const [enrollment, setEnrollment] = useState<EnrollmentInfo | null>(null);
  const [confirmAction, setConfirmAction] = useState<'revoke' | 'disable' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [systemInfo, setSystemInfo] = useState<SystemInfoResult | null>(null);
  const [processesResult, setProcessesResult] = useState<ListProcessesResult | null>(null);
  const [portsResult, setPortsResult] = useState<ListPortsResult | null>(null);
  const [softwareResult, setSoftwareResult] = useState<DetectSoftwareResult | null>(null);

  const serverQuery = useQuery({
    queryKey: ['server', id],
    queryFn: () => getServer(id),
    enabled: Boolean(id),
    refetchOnWindowFocus: false,
  });

  const agentQuery = useQuery({
    queryKey: ['server-agent', id],
    queryFn: () => getServerAgent(id),
    enabled: Boolean(id),
    refetchOnWindowFocus: false,
  });

  const metricsQuery = useQuery({
    queryKey: ['server-metrics', id],
    queryFn: () => getServerMetrics(id),
    enabled: Boolean(id),
    refetchOnWindowFocus: false,
  });

  const tasksQuery = useQuery({
    queryKey: ['server-tasks', id],
    queryFn: () => listServerTasks(id, 1, 20),
    enabled: Boolean(id),
    refetchOnWindowFocus: false,
  });

  const runner = useTaskRunner({
    serverId: id,
    onSuccess: (completed) => {
      tasksQuery.refetch();
      if (completed.action === 'GET_METRICS') {
        metricsQuery.refetch();
        serverQuery.refetch();
        agentQuery.refetch();
      } else if (completed.action === 'SYSTEM_INFO' && completed.result) {
        setSystemInfo(completed.result as unknown as SystemInfoResult);
        serverQuery.refetch();
      } else if (completed.action === 'LIST_PROCESSES' && completed.result) {
        setProcessesResult(completed.result as unknown as ListProcessesResult);
      } else if (completed.action === 'LIST_PORTS' && completed.result) {
        setPortsResult(completed.result as unknown as ListPortsResult);
      } else if (completed.action === 'DETECT_SOFTWARE' && completed.result) {
        setSoftwareResult(completed.result as unknown as DetectSoftwareResult);
      }
    },
  });

  // Trigger initial metrics snapshot collection once on open if server has an active agent & no snapshot yet
  const autoRequestedRef = useRef<string | null>(null);
  useEffect(() => {
    const srv = serverQuery.data;
    if (!srv || autoRequestedRef.current === srv.id) return;
    if (
      srv.status !== 'DISABLED' &&
      srv.status !== 'PENDING' &&
      (srv.connectionStatus === 'ONLINE' || agentQuery.data?.status === 'ACTIVE') &&
      metricsQuery.isFetched &&
      !metricsQuery.data
    ) {
      autoRequestedRef.current = srv.id;
      runner.trigger('GET_METRICS');
    }
  }, [serverQuery.data, agentQuery.data, metricsQuery.isFetched, metricsQuery.data, runner]);

  const renewMutation = useMutation({
    mutationFn: () => renewRegistrationToken(id),
    onSuccess: (data) => {
      setActionError(null);
      setEnrollment(data);
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Không thể cấp lại token đăng ký.')),
  });

  const revokeMutation = useMutation({
    mutationFn: () => revokeServerAgent(id),
    onSuccess: () => {
      setConfirmAction(null);
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['server', id] });
      queryClient.invalidateQueries({ queryKey: ['server-agent', id] });
      queryClient.invalidateQueries({ queryKey: ['server-tasks', id] });
      queryClient.invalidateQueries({ queryKey: ['servers'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Không thể thu hồi Agent.')),
  });

  const disableMutation = useMutation({
    mutationFn: () => disableServer(id),
    onSuccess: () => {
      setConfirmAction(null);
      setActionError(null);
      queryClient.invalidateQueries({ queryKey: ['server', id] });
      queryClient.invalidateQueries({ queryKey: ['server-agent', id] });
      queryClient.invalidateQueries({ queryKey: ['server-tasks', id] });
      queryClient.invalidateQueries({ queryKey: ['servers'] });
    },
    onError: (err) => setActionError(getApiErrorMessage(err, 'Không thể vô hiệu hóa máy chủ.')),
  });

  if (serverQuery.isPending) {
    return (
      <div className="flex items-center justify-center py-16 text-sm text-slate-500 dark:text-slate-400">
        <Loader2 className="mr-2 h-4 w-4 animate-spin text-blue-600" />
        <span>Đang tải thông tin máy chủ...</span>
      </div>
    );
  }

  if (serverQuery.isError || !serverQuery.data) {
    return (
      <div className="space-y-4">
        <Link
          to="/servers"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          <ArrowLeft className="h-4 w-4" />
          <span>Quay lại danh sách máy chủ</span>
        </Link>
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
          {getApiErrorMessage(serverQuery.error, 'Không tìm thấy máy chủ hoặc bạn không có quyền truy cập.')}
        </div>
      </div>
    );
  }

  const server = serverQuery.data;
  const agent = agentQuery.data;
  const metrics = metricsQuery.data;
  const canRunActions = server.status !== 'DISABLED' && agent?.status === 'ACTIVE';

  const triggerAction = (action: AgentAction) => {
    setActionError(null);
    runner.trigger(action);
  };

  return (
    <div className="w-full space-y-5">
      {/* Top Bar */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800/80">
        <div className="space-y-1.5">
          <Link
            to="/servers"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Danh sách máy chủ</span>
          </Link>

          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {server.name}
            </h1>
            <ServerStatusBadge status={server.connectionStatus} source={server.connectionSource} />
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {server.public_ip || server.hostname || 'Chưa có IP'} •{' '}
            {server.os_name ? `${server.os_name} ${server.os_version ?? ''}`.trim() : 'Chưa đồng bộ hệ điều hành'} •{' '}
            Liên hệ gần nhất: {formatDateTime(server.last_seen_at)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {server.status !== 'DISABLED' && (!agent || agent.status !== 'ACTIVE') && (
            <button
              type="button"
              disabled={renewMutation.isPending}
              onClick={() => renewMutation.mutate()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-800 transition hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-300"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>Cấp token cài Agent</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setEditOpen(true)}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>Sửa</span>
          </button>

          <button
            type="button"
            disabled={!canRunActions || runner.isRunning}
            onClick={() => triggerAction('GET_METRICS')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
            <span>{runner.isRunning ? 'Đang thu thập...' : 'Làm mới metrics'}</span>
          </button>
        </div>
      </div>

      {/* Async Task Status Banner */}
      {(runner.task || runner.error || runner.timedOutClient || actionError) && (
        <div
          role="status"
          className={`flex flex-col gap-2 rounded-xl border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between ${
            runner.error || runner.timedOutClient || actionError || runner.task?.status === 'FAILED' || runner.task?.status === 'TIMEOUT'
              ? 'border-rose-200 bg-rose-50 text-rose-800 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300'
              : runner.task?.status === 'SUCCESS'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300'
                : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {runner.isRunning ? (
              <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
            ) : runner.task?.status === 'SUCCESS' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" />
            )}
            <div>
              {actionError || runner.error ? (
                <span>{actionError ?? runner.error}</span>
              ) : runner.timedOutClient ? (
                <span>Hết thời gian chờ phản hồi trên trình duyệt (5 phút). Agent có thể đang ngoại tuyến hoặc gián đoạn.</span>
              ) : runner.task ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">Tác vụ {runner.task.action}</span>
                  <TaskStatusBadge status={runner.task.status} />
                  {runner.isRunning && (
                    <span className="opacity-80">
                      (Lần poll đầu của Agent ở chế độ Redis rảnh có thể mất tối đa ~4–5 phút)
                    </span>
                  )}
                  {runner.task.error_message && <span>• {runner.task.error_message}</span>}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {runner.isRunning && (
              <button
                type="button"
                onClick={runner.stop}
                className="rounded-md border border-current/25 px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/5"
              >
                Dừng theo dõi
              </button>
            )}
            {runner.task && !runner.isRunning && runner.task.status !== 'SUCCESS' && canRunActions && (
              <button
                type="button"
                onClick={() => triggerAction(runner.task!.action)}
                className="inline-flex items-center gap-1 rounded-md border border-current/25 px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/5"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Thử lại</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1 border-b border-slate-200 dark:border-slate-800/80" role="tablist">
        {TABS.map(({ id: tabId, label, icon: Icon }) => {
          const active = activeTab === tabId;
          return (
            <button
              key={tabId}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tabId)}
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

      {/* Tab 1: Overview & Metrics */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {!metrics ? (
            <EmptyState
              icon={Cpu}
              title="Chưa có snapshot tài nguyên"
              description={
                canRunActions
                  ? 'Nhấn "Làm mới metrics" ở góc trên để yêu cầu Agent thu thập CPU, RAM, Disk và băng thông mạng.'
                  : 'Máy chủ chưa có Agent hoạt động. Hãy cài đặt hoặc cấp token cho Agent để thu thập tài nguyên.'
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Snapshot thu thập lúc: {formatDateTime(metrics.collectedAt || metrics.collected_at)}</span>
                <span>Uptime: {formatUptime(metrics.uptime_seconds)} • Tiến trình: {metrics.process_count}</span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">CPU Usage</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {metrics.cpu_usage.toFixed(1)}%
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Load: {metrics.load_1m.toFixed(2)} / {metrics.load_5m.toFixed(2)} / {metrics.load_15m.toFixed(2)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">RAM</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {calcPercent(metrics.ram_used_bytes, metrics.ram_total_bytes)}%
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatBytes(metrics.ram_used_bytes)} / {formatBytes(metrics.ram_total_bytes)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Disk</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {calcPercent(metrics.disk_used_bytes, metrics.disk_total_bytes)}%
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatBytes(metrics.disk_used_bytes)} / {formatBytes(metrics.disk_total_bytes)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Băng thông mạng</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    ↓ {formatBps(metrics.network_rx_speed)} • ↑ {formatBps(metrics.network_tx_speed)}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    Tổng: ↓ {formatBytes(metrics.network_rx_bytes)} / ↑ {formatBytes(metrics.network_tx_bytes)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* System Information */}
          <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Thông tin phần cứng & Hệ điều hành
                </h2>
              </div>
              <button
                type="button"
                disabled={!canRunActions || runner.isRunning}
                onClick={() => triggerAction('SYSTEM_INFO')}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Thu thập SYSTEM_INFO</span>
              </button>
            </div>

            <dl className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Hostname</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {systemInfo?.hostname ?? server.hostname ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Hệ điều hành</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {systemInfo
                    ? `${systemInfo.osName} ${systemInfo.osVersion}`
                    : server.os_name
                      ? `${server.os_name} ${server.os_version ?? ''}`.trim()
                      : '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Kernel & Kiến trúc</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {(systemInfo?.kernel ?? server.kernel_version ?? '—')} •{' '}
                  {systemInfo?.architecture ?? server.architecture ?? '—'}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">CPU</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {systemInfo?.cpuModel ?? server.cpu_model ?? '—'} (
                  {systemInfo?.cpuCores ?? server.cpu_cores ?? '—'} vCPU)
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Tổng RAM</dt>
                <dd className="mt-0.5 font-medium text-slate-900 tabular-nums dark:text-slate-100">
                  {formatBytes(systemInfo?.totalRamBytes ?? server.total_ram_bytes)}
                </dd>
              </div>
              <div>
                <dt className="text-slate-500 dark:text-slate-400">Nhà cung cấp / Mô tả</dt>
                <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">
                  {server.provider || '—'} {server.description ? `• ${server.description}` : ''}
                </dd>
              </div>
            </dl>

            {systemInfo?.interfaces && systemInfo.interfaces.length > 0 && (
              <div className="mt-4 border-t border-slate-200 pt-4 dark:border-slate-800/80">
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Card mạng:</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {systemInfo.interfaces.map((iface) => (
                    <span
                      key={iface.name}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
                    >
                      {iface.name}: {iface.addresses.join(', ') || '—'}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {/* Tab 2: Processes */}
      {activeTab === 'processes' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Danh sách tiến trình đang chạy trên VPS (tối đa 128 tiến trình).
            </p>
            <button
              type="button"
              disabled={!canRunActions || runner.isRunning}
              onClick={() => triggerAction('LIST_PROCESSES')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
              <span>Thu thập tiến trình</span>
            </button>
          </div>

          {!processesResult ? (
            <EmptyState
              icon={Activity}
              title="Chưa có dữ liệu tiến trình"
              description='Nhấn "Thu thập tiến trình" để gửi yêu cầu LIST_PROCESSES tới Agent.'
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
              {processesResult.truncated && (
                <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-800 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300">
                  Kết quả đã được cắt gọn ở mức 128 tiến trình.
                </div>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800/80 dark:bg-slate-900/40 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">PID</th>
                      <th className="px-4 py-2.5">Tên tiến trình</th>
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">CPU %</th>
                      <th className="px-4 py-2.5">RAM</th>
                      <th className="px-4 py-2.5">Trạng thái</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                    {processesResult.processes.map((p) => (
                      <tr key={`${p.pid}-${p.name}`}>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{p.pid}</td>
                        <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">{p.name}</td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{p.user}</td>
                        <td className="px-4 py-2.5 tabular-nums">{p.cpuUsage.toFixed(1)}%</td>
                        <td className="px-4 py-2.5 tabular-nums">{formatBytes(p.ramBytes)}</td>
                        <td className="px-4 py-2.5">{p.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Ports */}
      {activeTab === 'ports' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Danh sách cổng mạng đang lắng nghe trên VPS.
            </p>
            <button
              type="button"
              disabled={!canRunActions || runner.isRunning}
              onClick={() => triggerAction('LIST_PORTS')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
              <span>Quét cổng đang mở</span>
            </button>
          </div>

          {!portsResult ? (
            <EmptyState
              icon={Network}
              title="Chưa có dữ liệu cổng mạng"
              description='Nhấn "Quét cổng đang mở" để gửi yêu cầu LIST_PORTS tới Agent.'
            />
          ) : (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800/80 dark:bg-slate-900/40 dark:text-slate-400">
                    <tr>
                      <th className="px-4 py-2.5">Port</th>
                      <th className="px-4 py-2.5">Protocol</th>
                      <th className="px-4 py-2.5">Address</th>
                      <th className="px-4 py-2.5">PID</th>
                      <th className="px-4 py-2.5">Process</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                    {portsResult.ports.map((p, idx) => (
                      <tr key={`${p.protocol}-${p.address}-${p.port}-${idx}`}>
                        <td className="px-4 py-2.5 font-mono font-semibold tabular-nums">{p.port}</td>
                        <td className="px-4 py-2.5 uppercase">{p.protocol}</td>
                        <td className="px-4 py-2.5 font-mono">{p.address}</td>
                        <td className="px-4 py-2.5 font-mono tabular-nums">{p.pid ?? '—'}</td>
                        <td className="px-4 py-2.5">{p.processName ?? '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Software */}
      {activeTab === 'software' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Kiểm tra các phần mềm hệ thống đã cài đặt (Nginx, Docker, PM2, Node.js, Git, Python, Java, systemd).
            </p>
            <button
              type="button"
              disabled={!canRunActions || runner.isRunning}
              onClick={() => triggerAction('DETECT_SOFTWARE')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
              <span>Kiểm tra phần mềm</span>
            </button>
          </div>

          {!softwareResult ? (
            <EmptyState
              icon={Boxes}
              title="Chưa kiểm tra phần mềm"
              description='Nhấn "Kiểm tra phần mềm" để gửi yêu cầu DETECT_SOFTWARE (timeout 35 giây) tới Agent.'
            />
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {softwareResult.software.map((sw) => (
                <div
                  key={sw.name}
                  className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{sw.name}</p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {sw.available ? sw.version || 'Đã cài đặt' : 'Chưa cài đặt'}
                    </p>
                  </div>
                  {sw.available ? (
                    <CheckCircle2 className="h-5 w-5 text-emerald-500" />
                  ) : (
                    <XCircle className="h-5 w-5 text-slate-300 dark:text-slate-700" />
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Agent & Tasks */}
      {activeTab === 'agent' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Trạng thái Agent
              </h2>
              {!agent ? (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Máy chủ này chưa từng đăng ký Agent.
                </p>
              ) : (
                <dl className="mt-4 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Trạng thái kết nối</dt>
                    <dd><ServerStatusBadge status={agent.connectionStatus} source={agent.connectionSource} /></dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Trạng thái Agent</dt>
                    <dd className="font-medium">{agent.status}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Phiên bản</dt>
                    <dd className="font-mono">{agent.version}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Chu kỳ poll</dt>
                    <dd>{agent.poll_interval}s</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Cài đặt lúc</dt>
                    <dd>{formatDateTime(agent.installed_at)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Liên hệ gần nhất</dt>
                    <dd>{formatDateTime(agent.last_seen_at)}</dd>
                  </div>
                </dl>
              )}
            </section>

            <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Quản trị kết nối & Vòng đời VPS
              </h2>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                Thu hồi Agent sẽ vô hiệu hóa credential hiện tại và hủy các tác vụ đang mở. Vô hiệu hóa VPS giữ lại toàn bộ lịch sử tác vụ.
              </p>

              <div className="mt-4 flex flex-wrap gap-2.5">
                {server.status !== 'DISABLED' && (!agent || agent.status !== 'ACTIVE') && (
                  <button
                    type="button"
                    disabled={renewMutation.isPending}
                    onClick={() => renewMutation.mutate()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white hover:bg-blue-700"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>Cấp mã đăng ký mới</span>
                  </button>
                )}

                {agent?.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => setConfirmAction('revoke')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3.5 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" />
                    <span>Thu hồi Agent</span>
                  </button>
                )}

                {server.status !== 'DISABLED' && (
                  <button
                    type="button"
                    onClick={() => setConfirmAction('disable')}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3.5 text-xs font-medium text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                  >
                    <PowerOff className="h-3.5 w-3.5" />
                    <span>Vô hiệu hóa VPS</span>
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* Task History */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800/80">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Lịch sử tác vụ ({tasksQuery.data?.total ?? 0})
              </h2>
              <button
                type="button"
                onClick={() => tasksQuery.refetch()}
                className="text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                Làm mới
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-slate-500 dark:border-slate-800/80 dark:bg-slate-900/40 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5">Action</th>
                    <th className="px-4 py-2.5">Trạng thái</th>
                    <th className="px-4 py-2.5">Lỗi / Ghi chú</th>
                    <th className="px-4 py-2.5">Tạo lúc</th>
                    <th className="px-4 py-2.5">Hoàn tất</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                  {(tasksQuery.data?.items ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                        Chưa có tác vụ nào được ghi nhận.
                      </td>
                    </tr>
                  ) : (
                    tasksQuery.data!.items.map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-2.5 font-mono font-medium">{t.action}</td>
                        <td className="px-4 py-2.5"><TaskStatusBadge status={t.status} /></td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{t.error_message || '—'}</td>
                        <td className="px-4 py-2.5">{formatDateTime(t.created_at)}</td>
                        <td className="px-4 py-2.5">{formatDateTime(t.completed_at)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {editOpen && <EditServerModal server={server} onClose={() => setEditOpen(false)} />}

      {enrollment && (
        <EnrollmentModal
          serverName={server.name}
          enrollment={enrollment}
          onClose={() => setEnrollment(null)}
        />
      )}

      {confirmAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0d1424]">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              {confirmAction === 'revoke' ? 'Xác nhận thu hồi Agent?' : 'Xác nhận vô hiệu hóa VPS?'}
            </h3>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
              {confirmAction === 'revoke'
                ? 'Agent hiện tại sẽ bị ngắt quyền truy cập và mọi tác vụ đang chờ sẽ bị hủy. Bạn có thể cấp mã mới sau đó.'
                : 'Máy chủ sẽ chuyển sang trạng thái DISABLED và thu hồi Agent, nhưng vẫn giữ lại toàn bộ lịch sử tác vụ.'}
            </p>
            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setConfirmAction(null)}
                className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-4 text-sm font-medium text-slate-700 dark:border-slate-800 dark:text-slate-300"
              >
                Hủy
              </button>
              <button
                type="button"
                disabled={revokeMutation.isPending || disableMutation.isPending}
                onClick={() => (confirmAction === 'revoke' ? revokeMutation.mutate() : disableMutation.mutate())}
                className="inline-flex h-9 items-center rounded-lg bg-rose-600 px-4 text-sm font-medium text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {confirmAction === 'revoke' ? 'Thu hồi Agent' : 'Vô hiệu hóa VPS'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
