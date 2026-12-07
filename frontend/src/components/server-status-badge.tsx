import type { ConnectionStatus, TaskStatus } from '../types/api';

const CONNECTION_MAP: Record<ConnectionStatus, { label: string; dot: string; pill: string }> = {
  ONLINE: {
    label: 'Trực tuyến',
    dot: 'bg-emerald-500',
    pill: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  OFFLINE: {
    label: 'Ngoại tuyến',
    dot: 'bg-rose-500',
    pill: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400',
  },
  PENDING: {
    label: 'Chờ cài Agent',
    dot: 'bg-amber-500',
    pill: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-400',
  },
  DISABLED: {
    label: 'Đã vô hiệu hóa',
    dot: 'bg-slate-400',
    pill: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
  },
  UNKNOWN: {
    label: 'Chưa xác định',
    dot: 'bg-slate-400',
    pill: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
};

export function ServerStatusBadge({
  status,
  source,
}: {
  status: ConnectionStatus;
  source?: string;
}) {
  const cfg = CONNECTION_MAP[status] ?? CONNECTION_MAP.UNKNOWN;
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${cfg.pill}`}
      >
        <span className={`h-1.5 w-1.5 rounded-full ${cfg.dot}`} aria-hidden="true" />
        <span>{cfg.label}</span>
      </span>
      {source === 'MQTT' && (
        <span
          title="Trạng thái presence từ MQTT broker"
          className="rounded border border-blue-200 bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400"
        >
          MQTT
        </span>
      )}
    </span>
  );
}

const TASK_MAP: Record<TaskStatus, { label: string; pill: string }> = {
  PENDING: {
    label: 'Đang chờ',
    pill: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/15 dark:text-amber-400',
  },
  RUNNING: {
    label: 'Đang chạy',
    pill: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400',
  },
  SUCCESS: {
    label: 'Thành công',
    pill: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400',
  },
  FAILED: {
    label: 'Thất bại',
    pill: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400',
  },
  TIMEOUT: {
    label: 'Quá hạn',
    pill: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-400',
  },
  CANCELLED: {
    label: 'Đã hủy',
    pill: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
  },
  UNKNOWN: {
    label: 'Không rõ',
    pill: 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400',
  },
};

export function TaskStatusBadge({ status }: { status: TaskStatus }) {
  const cfg = TASK_MAP[status] ?? TASK_MAP.UNKNOWN;
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium ${cfg.pill}`}>
      {cfg.label}
    </span>
  );
}
