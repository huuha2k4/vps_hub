import { Box, ChevronDown, Clock3, Cloud, Cpu, HardDrive, Hourglass, Info, Laptop, MapPin, MemoryStick, Network, Power, RefreshCw, Server, Terminal } from 'lucide-react';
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
    [Server, 'Hostname', info?.hostname ?? server.hostname],
    [Laptop, 'Hệ điều hành', [info?.osName ?? server.os_name, info?.osVersion ?? server.os_version].filter(Boolean).join(' ')],
    [Terminal, 'Kernel', info?.kernel ?? server.kernel_version],
    [Cpu, 'Kiến trúc CPU', info?.architecture ?? server.architecture],
    [Cpu, 'CPU', [info?.cpuModel ?? server.cpu_model, cpuCores ? `${cpuCores} vCPU` : null].filter(Boolean).join(' · ')],
    [MemoryStick, 'Tổng RAM', formatBytes(info?.totalRamBytes ?? server.total_ram_bytes ?? metrics?.ramTotalBytes)],
    [HardDrive, 'Tổng dung lượng đĩa', formatBytes(info?.totalDiskBytes ?? metrics?.diskTotalBytes)],
    [MemoryStick, 'Swap', formatBytes(info?.swapTotalBytes ?? metrics?.swapTotalBytes)],
    [Cloud, 'Nhà cung cấp', info?.detectedProvider ?? server.provider],
    [MapPin, 'Khu vực', info?.region],
    [Clock3, 'Múi giờ', info?.timezone],
    [Power, 'Khởi động lúc', info?.bootedAt ? formatDateTime(info.bootedAt) : null],
    [Hourglass, 'Thời gian hoạt động', formatUptime(metrics?.uptimeSeconds ?? info?.uptimeSeconds)],
    [Box, 'Phiên bản Agent', version ?? info?.agentVersion],
  ] as const;
  return <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Info className="size-5 text-blue-600 dark:text-blue-400" /> Thông tin hệ thống</h2>
      <button type="button" disabled={disabled} onClick={onCollect} aria-label="Thu thập thông tin hệ thống" title="Thu thập thông tin hệ thống" className="inline-flex size-8 items-center justify-center rounded-lg border border-slate-200 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-800 dark:hover:bg-slate-800">
        <RefreshCw className="size-3.5" />
      </button>
    </div>
    <SnapshotTime snapshot={snapshot} offline={server.connectionStatus === 'OFFLINE' || server.connectionStatus === 'DISABLED'} />
    <dl className="grid grid-cols-2 gap-x-3 border-t border-slate-100 text-xs sm:grid-cols-3 min-[1500px]:grid-cols-4 dark:border-slate-800/70">
      {fields.map(([Icon, label, value]) => <div key={label} className="flex min-w-0 gap-2 border-b border-slate-100 py-2.5 dark:border-slate-800/70">
        <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-slate-500 dark:text-slate-400" />
        <div className="min-w-0 break-words"><dt className="text-[11px] text-slate-500 dark:text-slate-400">{label}</dt><dd className="mt-0.5 font-medium">{value || '—'}</dd></div>
      </div>)}
    </dl>
    {server.description && <p className="break-words text-xs text-slate-500 dark:text-slate-400">{server.description}</p>}
  </section>;
}

export function ServerNetwork({ interfaces = [], addresses }: { interfaces?: SystemInfoResult['interfaces']; addresses: [string, string][] }) {
  const addressLabels = new Map(addresses.map(([label, address]) => [address, label]));
  const extra = addresses.filter(([, address]) => !interfaces.some((iface) => iface.addresses.includes(address)));
  const renderAddress = (address: string, label: string) => <div key={address} className="flex items-center justify-between gap-1.5 px-3 py-1.5">
    <div className="min-w-0"><div className="text-[11px] text-slate-500 dark:text-slate-400">{label}</div><code className="break-all text-xs font-medium">{address}</code></div>
    <CopyButton compact value={address} label={`Sao chép ${address}`} />
  </div>;

  return <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold"><Network className="size-5 text-blue-600 dark:text-blue-400" /> Giao diện mạng</h2>
      {interfaces.length > 0 && <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium dark:bg-slate-800">{interfaces.length} giao diện</span>}
    </div>
    {interfaces.map((iface, index) => <details key={iface.name} open={index === 0} className="group overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700/80">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 bg-slate-50 px-3 py-2 text-sm font-medium dark:bg-[#131d30] [&::-webkit-details-marker]:hidden">
        <span className="break-all">{iface.name}</span><ChevronDown className="size-4 shrink-0 group-open:rotate-180" />
      </summary>
      <div className="divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
        {iface.addresses.map((address) => {
          const label = addressLabels.get(address);
          return renderAddress(address, !label || label.startsWith('IP trên ') ? (address.includes(':') ? 'IPv6' : 'IPv4') : label);
        })}
        {!iface.addresses.length && <p className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">Chưa có địa chỉ.</p>}
      </div>
    </details>)}
    {extra.length > 0 && <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700/80">{extra.map(([label, address]) => renderAddress(address, label))}</div>}
    {!interfaces.length && !extra.length && <p className="text-xs text-slate-500 dark:text-slate-400">Chưa có dữ liệu giao diện mạng.</p>}
  </section>;
}
