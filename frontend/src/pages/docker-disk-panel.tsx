import {
  Box,
  Database,
  HardDrive,
  Layers,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { formatBytes, formatDateTime } from '../lib/format';
import type { DockerKind, DockerResult } from '../services/docker';
import type { ServerMetrics } from '../types/api';
import { button, control } from './docker-form';

type DockerDiskPanelProps = {
  overview?: DockerResult;
  snapshot?: DockerResult;
  metrics?: ServerMetrics | null;
  diskUpdatedAt?: string;
  active: string;
  cleanupKind: DockerKind;
  cleanup?: DockerResult['items'];
  onChangeCleanupKind: (kind: DockerKind) => void;
  onRefreshDisk: () => void;
  onPreviewCleanup: () => void;
  onCleanupItem: (id: string, label: string) => void;
  onPruneBuildCache: () => void;
};

const bytes = (n: number) => `${(n / 1024 ** 2).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MiB`;

const CATEGORY_META: Record<string, { label: string; icon: typeof Layers; iconBox: string; bar: string }> = {
  buildCache: {
    label: 'Build Cache',
    icon: Layers,
    iconBox: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
    bar: 'bg-violet-500',
  },
  containers: {
    label: 'Containers',
    icon: Box,
    iconBox: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
    bar: 'bg-emerald-500',
  },
  images: {
    label: 'Images',
    icon: Layers,
    iconBox: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
    bar: 'bg-blue-500',
  },
  layers: {
    label: 'Layers Size',
    icon: Layers,
    iconBox: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
    bar: 'bg-amber-500',
  },
  volumes: {
    label: 'Volumes',
    icon: Database,
    iconBox: 'bg-purple-500/15 text-purple-600 dark:text-purple-400',
    bar: 'bg-purple-500',
  },
};

const DEFAULT_KEYS = ['buildCache', 'containers', 'images', 'layers', 'volumes'];

export function DockerDiskPanel({
  overview,
  snapshot,
  metrics,
  diskUpdatedAt,
  active,
  cleanupKind,
  cleanup,
  onChangeCleanupKind,
  onRefreshDisk,
  onPreviewCleanup,
  onCleanupItem,
  onPruneBuildCache,
}: DockerDiskPanelProps) {
  const usage = snapshot?.usage;
  const entries: [string, number | null][] = usage
    ? Object.entries(usage)
    : DEFAULT_KEYS.map((k) => [k, null]);
  const totalBytes = usage
    ? Object.values(usage).reduce((sum, v) => sum + (Number.isFinite(v) ? v : 0), 0)
    : null;
  const vpsDiskTotal = metrics?.disk_total_bytes ? Number(metrics.disk_total_bytes) : null;
  const barPercent =
    totalBytes !== null && vpsDiskTotal && vpsDiskTotal > 0
      ? Math.min(100, Math.round((totalBytes / vpsDiskTotal) * 1000) / 10)
      : totalBytes !== null && totalBytes > 0
        ? 100
        : 0;

  return (
    <div className="space-y-4">
      {/* Top 2-column summary */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
          <div className="flex items-center gap-3.5">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-blue-500/15 text-blue-600 dark:text-blue-400">
              <Database className="h-6 w-6" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500 dark:text-slate-400">
                Tổng dung lượng Docker
              </p>
              <p className="mt-0.5 text-2xl font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                {totalBytes !== null ? bytes(totalBytes) : '—'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Đang sử dụng trên {String(overview?.info?.DockerRootDir ?? '/var/lib/docker')}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 sm:justify-end">
            <div className="text-left text-xs text-slate-500 sm:text-right dark:text-slate-400">
              <p>Cập nhật gần nhất</p>
              <p className="font-medium text-slate-700 tabular-nums dark:text-slate-300">
                {diskUpdatedAt ? formatDateTime(diskUpdatedAt) : '—'}
              </p>
            </div>
            <button
              type="button"
              onClick={onRefreshDisk}
              disabled={Boolean(active)}
              aria-label="Đo lại dung lượng Docker"
              title="Đo lại dung lượng Docker"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`h-4 w-4 ${active === 'disk' ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </section>

        <section className="flex flex-col justify-center rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
          <div className="flex items-baseline justify-between gap-2 text-xs">
            <span className="font-medium text-slate-600 dark:text-slate-300">Tỷ lệ chiếm dụng đĩa</span>
            <span className="font-semibold text-slate-900 tabular-nums dark:text-slate-100">
              {totalBytes !== null ? bytes(totalBytes) : '—'}
              {vpsDiskTotal ? ` / ${formatBytes(vpsDiskTotal)}` : ''}
            </span>
          </div>
          <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
            <div
              className="h-full rounded-full bg-blue-500 transition-[width]"
              style={{ width: `${barPercent}%` }}
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-4 text-[11px] text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-blue-500" />
              Đang sử dụng: {totalBytes !== null ? bytes(totalBytes) : '—'}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-400" />
              Tổng đĩa VPS: {vpsDiskTotal ? formatBytes(vpsDiskTotal) : '—'}
            </span>
          </div>
        </section>
      </div>

      {/* 5 Category Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {entries.map(([key, size]) => {
          const meta = CATEGORY_META[key] ?? {
            label: key,
            icon: HardDrive,
            iconBox: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
            bar: 'bg-blue-500',
          };
          const Icon = meta.icon;
          const pct =
            size !== null && totalBytes && totalBytes > 0
              ? Math.round((size / totalBytes) * 100)
              : 0;
          return (
            <div
              key={key}
              className="rounded-xl border border-slate-200 bg-white p-3.5 dark:border-slate-800/80 dark:bg-[#0d1424]"
            >
              <div className="flex items-center gap-3">
                <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${meta.iconBox}`}>
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-medium text-slate-500 dark:text-slate-400">
                    {meta.label}
                  </p>
                  <p className="truncate text-base font-semibold text-slate-900 tabular-nums dark:text-slate-50">
                    {size !== null ? bytes(size) : '—'}
                  </p>
                </div>
              </div>
              <div className="mt-3 flex items-center gap-2">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                  <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${pct}%` }} />
                </div>
                <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">{pct}%</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* Bottom 2-column: Chi tiết dung lượng | Công cụ dọn dẹp */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Chi tiết dung lượng
          </h2>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 text-slate-500 dark:border-slate-800 dark:text-slate-400">
                <tr>
                  <th className="py-2.5">Loại</th>
                  <th className="py-2.5">Dung lượng</th>
                  <th className="py-2.5">Tỷ lệ</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {entries.map(([key, size]) => {
                  const meta = CATEGORY_META[key] ?? {
                    label: key,
                    icon: HardDrive,
                    iconBox: 'bg-slate-500/15 text-slate-600 dark:text-slate-400',
                    bar: 'bg-blue-500',
                  };
                  const Icon = meta.icon;
                  const pct =
                    size !== null && totalBytes && totalBytes > 0
                      ? Math.round((size / totalBytes) * 100)
                      : 0;
                  return (
                    <tr key={key}>
                      <td className="py-2.5">
                        <span className="inline-flex items-center gap-2 font-medium text-slate-800 dark:text-slate-200">
                          <Icon className="h-3.5 w-3.5 text-slate-400" />
                          <span>{meta.label}</span>
                        </span>
                      </td>
                      <td className="py-2.5 tabular-nums text-slate-700 dark:text-slate-300">
                        {size !== null ? bytes(size) : '—'}
                      </td>
                      <td className="py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                            <div className={`h-full rounded-full ${meta.bar}`} style={{ width: `${pct}%` }} />
                          </div>
                          <span className="tabular-nums text-slate-500 dark:text-slate-400">{pct}%</span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
          <div className="flex items-start gap-2.5">
            <Sparkles className="mt-0.5 h-4 w-4 text-sky-600 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Công cụ dọn dẹp
              </h2>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                Giải phóng dung lượng bằng cách dọn dẹp các tài nguyên không sử dụng.
              </p>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-[#080d1a]">
              <div className="flex items-center gap-3">
                <Trash2 className="h-4 w-4 shrink-0 text-slate-400" />
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Dọn build cache cũ
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Xóa build cache dangling đã quá 7 ngày.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={Boolean(active) || !usage}
                onClick={onPruneBuildCache}
                className={button}
              >
                Dọn dẹp
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 dark:border-slate-800 dark:bg-[#080d1a]">
              <div className="flex items-center gap-2">
                <select
                  className={control}
                  value={cleanupKind}
                  aria-label="Nhóm dọn dẹp"
                  onChange={(e) => onChangeCleanupKind(e.target.value as DockerKind)}
                >
                  <option value="images">Images</option>
                  <option value="containers">Containers</option>
                  <option value="volumes">Volumes</option>
                  <option value="networks">Networks</option>
                </select>
              </div>
              <button
                type="button"
                disabled={Boolean(active)}
                onClick={onPreviewCleanup}
                className={button}
              >
                Xem trước dọn dẹp
              </button>
            </div>
          </div>

          {cleanup?.length === 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">Không có mục có thể dọn.</p>
          )}

          {cleanup && cleanup.length > 0 && (
            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-800">
              {cleanup.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                  <span className="break-all font-medium text-slate-800 dark:text-slate-200">
                    {item.name || item.id}
                    {item.size !== undefined ? ` · ${bytes(item.size)}` : ''}
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(active)}
                    onClick={() => onCleanupItem(item.id, item.name || item.id)}
                    className="rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-500/30 dark:bg-rose-500/15 dark:text-rose-300"
                  >
                    Xóa
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
