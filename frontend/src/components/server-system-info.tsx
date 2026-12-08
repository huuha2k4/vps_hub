import { HardDrive, RefreshCw } from 'lucide-react';
import { formatBytes, formatDateTime, formatUptime } from '../lib/format';
import type { ServerItem, Snapshot, SystemInfoResult, MetricsResult } from '../types/api';
import { CopyButton } from './agent-version';
import { SnapshotTime } from './snapshot-time';

export function ServerSystemInfo({ server, snapshot, metrics, version, disabled, onCollect }: {
  server: ServerItem;
  snapshot?: Snapshot<SystemInfoResult> | null;
  metrics?: MetricsResult;
  version?: string;
  disabled: boolean;
  onCollect: () => void;
}) {
  const info = snapshot?.result;
  const cpuCores = info?.cpuCores ?? server.cpu_cores;
  const fields = [
    ['Hostname', info?.hostname ?? server.hostname],
    ['Hệ điều hành', [info?.osName ?? server.os_name, info?.osVersion ?? server.os_version].filter(Boolean).join(' ')],
    ['Kernel', info?.kernel ?? server.kernel_version],
    ['Kiến trúc CPU', info?.architecture ?? server.architecture],
    ['CPU', [info?.cpuModel ?? server.cpu_model, cpuCores ? `${cpuCores} vCPU` : null].filter(Boolean).join(' · ')],
    ['Tổng RAM', formatBytes(info?.totalRamBytes ?? server.total_ram_bytes ?? metrics?.ramTotalBytes)],
    ['Tổng dung lượng đĩa', formatBytes(info?.totalDiskBytes ?? metrics?.diskTotalBytes)],
    ['Swap', formatBytes(info?.swapTotalBytes ?? metrics?.swapTotalBytes)],
    ['Nhà cung cấp', info?.detectedProvider ?? server.provider],
    ['Khu vực', info?.region],
    ['Thời gian hoạt động', formatUptime(metrics?.uptimeSeconds ?? info?.uptimeSeconds)],
    ['Khởi động lúc', info?.bootedAt ? formatDateTime(info.bootedAt) : null],
    ['Múi giờ', info?.timezone],
    ['Phiên bản Agent', version ?? info?.agentVersion],
  ];
  return <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-4 sm:p-5 dark:border-slate-800/80 dark:bg-[#0d1424]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><HardDrive className="size-4 text-blue-600 dark:text-blue-400" /> Thông tin hệ thống</h2>
      <button type="button" disabled={disabled} onClick={onCollect} className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:hover:bg-slate-800">
        <RefreshCw className="size-3.5" /> Thu thập thông tin hệ thống
      </button>
    </div>
    <SnapshotTime snapshot={snapshot} offline={server.connectionStatus === 'OFFLINE' || server.connectionStatus === 'DISABLED'} />
    <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3 lg:grid-cols-4">
      {fields.map(([label, value]) => <div key={label} className="min-w-0 break-words">
        <dt className="text-slate-500 dark:text-slate-400">{label}</dt><dd className="mt-0.5 font-medium">{value || '—'}</dd>
      </div>)}
    </dl>
    {server.description && <p className="break-words text-xs text-slate-500 dark:text-slate-400">{server.description}</p>}
    <div className="space-y-3 border-t border-slate-200 pt-4 dark:border-slate-800">
      <h3 className="text-xs font-semibold">Giao diện mạng</h3>
      {info?.interfaces.length ? <details>
        <summary className="cursor-pointer text-xs font-medium text-slate-600 dark:text-slate-300">Giao diện mạng ({info.interfaces.length})</summary>
        <ul className="mt-2 space-y-2 text-xs">{info.interfaces.map((iface) => <li key={iface.name} className="rounded-lg bg-slate-50 p-2 dark:bg-slate-900">
          <span className="font-semibold">{iface.name}</span>
          {iface.addresses.map((address) => <div key={address} className="flex flex-wrap items-center gap-2"><code className="break-all">{address}</code><CopyButton value={address} label={`Sao chép ${address}`} /></div>)}
          {!iface.addresses.length && <span className="ml-2 text-slate-500">Chưa có địa chỉ</span>}
        </li>)}</ul>
      </details> : <p className="text-xs text-slate-500 dark:text-slate-400">Chưa có dữ liệu giao diện mạng.</p>}
    </div>
  </section>;
}
