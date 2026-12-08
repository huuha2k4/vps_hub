import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Cpu,
  Edit3,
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
import { useState } from 'react';
import { isAxiosError } from 'axios';
import { Link, useParams } from 'react-router-dom';
import { EditServerModal } from '../components/edit-server-modal';
import { EmptyState } from '../components/empty-state';
import { EnrollmentModal } from '../components/enrollment-modal';
import { AgentInstructionDialog, CopyButton, ReleaseNotesLink, type AgentInstruction } from '../components/agent-version';
import { ServerStatusBadge, TaskStatusBadge } from '../components/server-status-badge';
import { ServerSystemInfo } from '../components/server-system-info';
import { SnapshotTime } from '../components/snapshot-time';
import { useTaskRunner } from '../features/servers/use-task-runner';
import { calcPercent, formatBps, formatBytes, formatDateTime, formatUptime } from '../lib/format';
import { getApiErrorMessage } from '../services/api';
import {
  disableServer,
  getServer,
  getServerAgent,
  getServerSnapshots,
  listServerTasks,
  renewRegistrationToken,
  revokeServerAgent,
} from '../services/servers';
import type { AgentAction, EnrollmentInfo } from '../types/api';
import { monitoringQuery } from '../services/monitoring';
import { agentVersionLabel, allowCollection, taskActionLabel, taskErrorLabel, transportLabels } from '../lib/monitoring';

type DetailTab = 'overview' | 'processes' | 'ports' | 'software' | 'agent';

const TABS: { id: DetailTab; label: string; icon: typeof Server }[] = [
  { id: 'overview', label: 'Tổng quan', icon: Cpu },
  { id: 'processes', label: 'Tiến trình', icon: Activity },
  { id: 'ports', label: 'Cổng mạng', icon: Network },
  { id: 'software', label: 'Phần mềm', icon: Boxes },
  { id: 'agent', label: 'Agent', icon: Terminal },
];

export function ServerDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  return <ServerDetail key={id} id={id} />;
}

function ServerDetail({ id }: { id: string }) {
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<DetailTab>('overview');
  const [editOpen, setEditOpen] = useState(false);
  const [enrollment, setEnrollment] = useState<EnrollmentInfo | null>(null);
  const [confirmAction, setConfirmAction] = useState<'revoke' | 'disable' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [instructions, setInstructions] = useState<AgentInstruction | null>(null);

  const serverQuery = useQuery({ ...monitoringQuery, queryKey: ['server', id], queryFn: () => getServer(id), enabled: Boolean(id) });
  const agentQuery = useQuery({ ...monitoringQuery, queryKey: ['server-agent', id], queryFn: () => getServerAgent(id), enabled: Boolean(id) });
  const snapshotsQuery = useQuery({
    ...monitoringQuery, queryKey: ['server-snapshots', id],
    queryFn: ({ signal }) => getServerSnapshots(id, signal), enabled: Boolean(id),
  });
  const tasksQuery = useQuery({
    ...monitoringQuery, queryKey: ['server-tasks', id],
    queryFn: () => listServerTasks(id, 1, 20), enabled: activeTab === 'agent' && Boolean(id),
  });
  const runner = useTaskRunner({
    serverId: id,
    onFinish: (task) => {
      void queryClient.invalidateQueries({ queryKey: ['server-tasks', id] });
      if (task.status !== 'SUCCESS') return;
      void queryClient.invalidateQueries({ queryKey: ['server-snapshots', id] });
      if (task.action === 'GET_METRICS') void queryClient.invalidateQueries({ queryKey: ['server-metrics', id] });
      if (task.action === 'SYSTEM_INFO') {
        void queryClient.invalidateQueries({ queryKey: ['server', id] });
        void queryClient.invalidateQueries({ queryKey: ['servers'] });
      }
    },
    onRequestError: (error) => {
      if (isAxiosError(error) && error.response?.status === 409) void serverQuery.refetch();
    },
  });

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
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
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
      queryClient.invalidateQueries({ queryKey: ['agents'] });
      queryClient.invalidateQueries({ queryKey: ['audit-logs'] });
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
  const snapshots = snapshotsQuery.data;
  const systemInfo = snapshots?.SYSTEM_INFO?.result;
  const addresses = [
    ['Public IPv4', systemInfo?.publicIpv4], ['Public IPv6', systemInfo?.publicIpv6],
    ['Private IPv4', systemInfo?.privateIpv4], ['Private IPv6', systemInfo?.privateIpv6],
    ['IP đã ghi nhận', systemInfo?.publicIpv4 === undefined && systemInfo?.publicIpv6 === undefined ? server.public_ip : null],
  ].filter((entry): entry is [string, string] => Boolean(entry[1]));
  const metrics = snapshots?.GET_METRICS?.result;
  const processesResult = snapshots?.LIST_PROCESSES?.result;
  const portsResult = snapshots?.LIST_PORTS?.result;
  const softwareResult = snapshots?.DETECT_SOFTWARE?.result;
  const offline = server.connectionStatus === 'OFFLINE' || server.connectionStatus === 'DISABLED';
  const canRunActions = allowCollection(server);
  const transport = transportLabels(server);
  const blockedReason = server.connectionStatus === 'OFFLINE' ? 'VPS đang ngoại tuyến. Bạn vẫn có thể xem dữ liệu đã lưu.'
    : server.connectionStatus === 'PENDING' ? 'Cài và kết nối Agent để thu thập dữ liệu.'
      : server.connectionStatus === 'DISABLED' || agent?.status === 'REVOKED' ? 'Agent đã bị vô hiệu hóa hoặc thu hồi.'
        : 'Chưa đủ thông tin kết nối để thu thập dữ liệu.';
  const collectDisabled = !canRunActions || runner.isRunning;

  const triggerAction = (action: AgentAction) => {
    if (collectDisabled) return;
    setActionError(null);
    void runner.trigger(action);
  };

  return (
    <div className="w-full space-y-5">
      {/* Top Bar */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 lg:flex-row lg:items-center lg:justify-between dark:border-slate-800/80">
        <div className="min-w-0 space-y-1.5">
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
            <ServerStatusBadge status={server.connectionStatus} />
          </div>

          {addresses.length > 0 ? (
            <dl className="flex flex-wrap gap-2" aria-label="Địa chỉ IP của VPS">
              {addresses.map(([label, address]) => (
                <div key={label} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs dark:border-slate-800 dark:bg-[#0d1424]">
                  <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
                  <dd className="flex min-w-0 flex-wrap items-center gap-2">
                    <code className="break-all font-semibold">{address}</code>
                    <CopyButton key={address} value={address} label={`Sao chép ${label}`} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">{snapshotsQuery.isPending ? 'Đang tải địa chỉ IP…' : snapshotsQuery.isError ? 'Không tải được địa chỉ IP.' : 'Chưa ghi nhận địa chỉ IP.'}</p>
          )}

          <p className="text-xs text-slate-500 dark:text-slate-400">
            {server.os_name ? `${server.os_name} ${server.os_version ?? ''}`.trim() : 'Chưa đồng bộ hệ điều hành'} •{' '}
            Liên hệ gần nhất {formatDateTime(server.lastContactAt ?? server.last_seen_at)}
          </p>
          <p className="text-xs text-slate-500 dark:text-slate-400">Cấu hình <strong>{transport.configured}</strong> · Quan sát <strong>{transport.observed}</strong></p>
          {!canRunActions && <p className="text-xs text-amber-700 dark:text-amber-300">{blockedReason}</p>}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {server.status !== 'DISABLED' && (agentQuery.isSuccess && (!agent || agent.status !== 'ACTIVE')) && (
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
            disabled={collectDisabled}
            onClick={() => triggerAction('GET_METRICS')}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
            <span>{runner.isRunning ? 'Đang thu thập...' : 'Làm mới tài nguyên'}</span>
          </button>
        </div>
      </div>

      {/* Async Task Status Banner */}
      {(runner.task || runner.isRunning || runner.error || actionError) && (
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
                <span>Đã hết thời gian theo dõi trên trình duyệt. Tác vụ trên Backend vẫn tiếp tục nếu còn hạn.</span>
              ) : runner.status === 'stopped' ? (
                <span>Đã dừng theo dõi. Tác vụ trên Backend vẫn tiếp tục nếu còn hạn.</span>
              ) : runner.task ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{taskActionLabel(runner.task.action)}</span>
                  <TaskStatusBadge status={runner.task.status} />
                  {runner.task.error_message && <span>· {taskErrorLabel(runner.task.error_message)}</span>}
                </div>
              ) : <span>Đang gửi yêu cầu thu thập…</span>}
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
      <div className="flex max-w-full items-center gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800/80" role="tablist" aria-label="Chi tiết VPS">
        {TABS.map(({ id: tabId, label, icon: Icon }, index) => {
          const active = activeTab === tabId;
          return (
            <button
              key={tabId}
              type="button"
              role="tab"
              id={`vps-tab-${tabId}`}
              aria-controls="vps-tab-panel"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => setActiveTab(tabId)}
              onKeyDown={(event) => {
                const target = event.key === 'Home' ? 0 : event.key === 'End' ? TABS.length - 1
                  : event.key === 'ArrowRight' ? (index + 1) % TABS.length
                    : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length : -1;
                if (target < 0) return;
                event.preventDefault();
                setActiveTab(TABS[target].id);
                document.getElementById(`vps-tab-${TABS[target].id}`)?.focus();
              }}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-3.5 py-2.5 text-xs font-medium transition sm:text-sm ${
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

      <div id="vps-tab-panel" role="tabpanel" aria-labelledby={`vps-tab-${activeTab}`} className="min-w-0 space-y-4">
      {activeTab !== 'agent' && snapshotsQuery.isPending && <p role="status" className="text-sm text-slate-500 dark:text-slate-400">Đang tải dữ liệu đã lưu…</p>}
      {activeTab !== 'agent' && snapshotsQuery.isError && <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">
        {getApiErrorMessage(snapshotsQuery.error, 'Không thể tải dữ liệu đã lưu.')}
        <button type="button" onClick={() => void snapshotsQuery.refetch()} className="font-medium underline">Thử tải lại</button>
      </div>}

      {/* Tab 1: Overview & Metrics */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          {!metrics ? snapshotsQuery.isSuccess && (
            <EmptyState
              icon={Cpu}
              title="Chưa có snapshot tài nguyên"
              description={
                canRunActions
                  ? 'Nhấn "Làm mới tài nguyên" ở góc trên để yêu cầu Agent thu thập CPU, RAM, Disk và băng thông mạng.'
                  : blockedReason
              }
            />
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <SnapshotTime snapshot={snapshots?.GET_METRICS} offline={offline} />
                <span>Hoạt động: {formatUptime(metrics.uptimeSeconds)} • Tiến trình: {metrics.processCount}</span>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">CPU sử dụng</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {metrics.cpuUsage.toFixed(1)}%
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Load: {metrics.load1m.toFixed(2)} / {metrics.load5m.toFixed(2)} / {metrics.load15m.toFixed(2)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">RAM</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {calcPercent(metrics.ramUsedBytes, metrics.ramTotalBytes)}%
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatBytes(metrics.ramUsedBytes)} / {formatBytes(metrics.ramTotalBytes)}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">Swap {formatBytes(metrics.swapUsedBytes)} / {formatBytes(metrics.swapTotalBytes)}</p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Ổ đĩa</p>
                  <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {calcPercent(metrics.diskUsedBytes, metrics.diskTotalBytes)}%
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    {formatBytes(metrics.diskUsedBytes)} / {formatBytes(metrics.diskTotalBytes)}
                  </p>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
                  <p className="text-xs font-medium text-slate-500 dark:text-slate-400">Băng thông mạng</p>
                  <p className="mt-1 text-sm font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    ↓ {formatBps(metrics.networkRxSpeed)} • ↑ {formatBps(metrics.networkTxSpeed)}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
                    Tổng: ↓ {formatBytes(metrics.networkRxBytes)} / ↑ {formatBytes(metrics.networkTxBytes)}
                  </p>
                </div>
              </div>
            </div>
          )}

          <ServerSystemInfo server={server} snapshot={snapshots?.SYSTEM_INFO} metrics={metrics} version={agent?.version}
            disabled={collectDisabled} onCollect={() => triggerAction('SYSTEM_INFO')} />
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
              disabled={collectDisabled}
              onClick={() => triggerAction('LIST_PROCESSES')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
              <span>Thu thập tiến trình</span>
            </button>
          </div>

          <SnapshotTime snapshot={snapshots?.LIST_PROCESSES} offline={offline} />
          {!processesResult ? snapshotsQuery.isSuccess && (
            <EmptyState
              icon={Activity}
              title="Chưa có dữ liệu tiến trình"
              description={canRunActions ? 'Nhấn “Thu thập tiến trình” để lấy danh sách từ Agent.' : blockedReason}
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
              disabled={collectDisabled}
              onClick={() => triggerAction('LIST_PORTS')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
              <span>Quét cổng đang mở</span>
            </button>
          </div>

          <SnapshotTime snapshot={snapshots?.LIST_PORTS} offline={offline} />
          {!portsResult ? snapshotsQuery.isSuccess && (
            <EmptyState
              icon={Network}
              title="Chưa có dữ liệu cổng mạng"
              description={canRunActions ? 'Nhấn “Quét cổng đang mở” để lấy danh sách từ Agent.' : blockedReason}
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
              disabled={collectDisabled}
              onClick={() => triggerAction('DETECT_SOFTWARE')}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${runner.isRunning ? 'animate-spin' : ''}`} />
              <span>Kiểm tra phần mềm</span>
            </button>
          </div>

          <SnapshotTime snapshot={snapshots?.DETECT_SOFTWARE} offline={offline} />
          {!softwareResult ? snapshotsQuery.isSuccess && (
            <EmptyState
              icon={Boxes}
              title="Chưa kiểm tra phần mềm"
              description={canRunActions ? 'Nhấn “Kiểm tra phần mềm” để thu thập thông tin từ Agent.' : blockedReason}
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
              {agentQuery.isPending ? <p className="mt-3 text-sm">Đang tải thông tin Agent…</p> : agentQuery.isError ? (
                <p role="alert" className="mt-3 text-sm text-rose-700 dark:text-rose-300">{getApiErrorMessage(agentQuery.error)} <button onClick={() => void agentQuery.refetch()} className="underline">Thử lại</button></p>
              ) : !agent ? (
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Máy chủ này chưa từng đăng ký Agent.
                </p>
              ) : (
                <dl className="mt-4 space-y-2.5 text-xs">
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Trạng thái kết nối</dt>
                    <dd><ServerStatusBadge status={agent.connectionStatus} /></dd>
                  </div>
                  <div className="flex justify-between gap-2"><dt>Phiên bản đang chạy</dt><dd className="font-mono">{agent.version}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Phiên bản mới nhất đã xác minh</dt><dd>{agent.latestVersion ?? 'Chưa xác minh'}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Phiên bản tối thiểu</dt><dd>{agent.minimumVersion ?? '—'}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Tương thích</dt><dd>{agent.compatible === true ? 'Tương thích' : agent.compatible === false ? 'Không tương thích' : 'Chưa xác định'}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Cập nhật</dt><dd>{agentVersionLabel(agent)}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Transport cấu hình</dt><dd>{transportLabels(agent).configured}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Transport quan sát</dt><dd>{transportLabels(agent).observed}</dd></div>
                  <div className="flex justify-between gap-2"><dt>Mốc trạng thái</dt><dd>{formatDateTime(agent.connectionUpdatedAt)}</dd></div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Cài đặt lúc</dt>
                    <dd>{formatDateTime(agent.installed_at)}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-500 dark:text-slate-400">Liên hệ gần nhất</dt>
                    <dd>{formatDateTime(agent.lastContactAt ?? agent.last_seen_at)}</dd>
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

              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <button type="button" disabled={serverQuery.isFetching || agentQuery.isFetching} onClick={() => {
                  void serverQuery.refetch();
                  void agentQuery.refetch();
                }} className="rounded-lg border border-slate-200 px-3 py-2 text-xs disabled:opacity-50 dark:border-slate-700">Kiểm tra kết nối</button>
                {agent?.status === 'ACTIVE' && agent.updateAvailable && <button type="button" onClick={() => setInstructions('update')} className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700">Cập nhật Agent</button>}
                {agent?.uninstallCommand && <button type="button" onClick={() => setInstructions('uninstall')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700">Gỡ Agent</button>}
                {agent?.uninstallCommand && server.status !== 'DISABLED' && <button type="button" onClick={() => setInstructions('reinstall')} className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-slate-700">Cài lại Agent</button>}
                <ReleaseNotesLink url={agent?.releaseNotesUrl} />
                {server.status !== 'DISABLED' && (agentQuery.isSuccess && (!agent || agent.status !== 'ACTIVE')) && (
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
              <Link to={`/activity?serverId=${id}`} className="mt-4 inline-flex text-xs font-medium text-blue-600 hover:underline dark:text-blue-400">Xem nhật ký hoạt động của VPS</Link>
            </section>
          </div>

          {/* Task History */}
          <section className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 dark:border-slate-800/80">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Lịch sử tác vụ {tasksQuery.data && `(${tasksQuery.data.total})`}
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
                  {tasksQuery.isPending || tasksQuery.isError ? (
                    <tr><td colSpan={5} className="px-4 py-6 text-center">{tasksQuery.isPending ? 'Đang tải lịch sử…' : getApiErrorMessage(tasksQuery.error)}</td></tr>
                  ) : (tasksQuery.data?.items ?? []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-slate-500 dark:text-slate-400">
                        Chưa có tác vụ nào được ghi nhận.
                      </td>
                    </tr>
                  ) : (
                    tasksQuery.data!.items.map((t) => (
                      <tr key={t.id}>
                        <td className="px-4 py-2.5 font-mono font-medium">{taskActionLabel(t.action)}</td>
                        <td className="px-4 py-2.5"><TaskStatusBadge status={t.status} /></td>
                        <td className="px-4 py-2.5 text-slate-500 dark:text-slate-400">{t.error_message ? taskErrorLabel(t.error_message) : '—'}</td>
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
      </div>

      {agent && instructions && <AgentInstructionDialog agent={agent} mode={instructions} onClose={() => setInstructions(null)} />}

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
