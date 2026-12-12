import { Box, ChevronDown, Clock3, Cloud, Cpu, HardDrive, Hourglass, Info, Laptop, MapPin, MemoryStick, Network, Power, RefreshCw, Server, Shield, Terminal } from 'lucide-react';
import { useState } from 'react';
import { formatBytes, formatDateTime, formatUptime } from '../lib/format';
import { classifyNetworkInterfaces, isCgnatIpv4, isLinkLocalIp, isPublicIp, isUlaIpv6, type ClassifiedInterface } from '../lib/network-interfaces';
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

export function ServerNetwork({
  interfaces = [],
  addresses,
  info,
}: {
  interfaces?: SystemInfoResult['interfaces'];
  addresses: [string, string][];
  info?: SystemInfoResult;
}) {
  const [showInternal, setShowInternal] = useState(false);
  const { visible, internal } = classifyNetworkInterfaces(interfaces, info, addresses);

  const addressLabels = new Map(addresses.map(([label, address]) => [address, label]));
  const extra = addresses.filter(([, address]) => !interfaces.some((iface) => iface.addresses.includes(address)));

  const renderAddress = (address: string, label: string) => (
    <div key={address} className="flex items-center justify-between gap-2 px-3 py-1.5">
      <div className="min-w-0">
        <div className="text-[11px] text-slate-500 dark:text-slate-400">{label}</div>
        <code className="break-all text-xs font-medium text-slate-800 dark:text-slate-200">{address}</code>
      </div>
      <CopyButton compact value={address} label={`Sao chép ${address}`} />
    </div>
  );

  const roleBadgeClass = (role: ClassifiedInterface['role']) => {
    switch (role) {
      case 'primary':
        return 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400';
      case 'public':
        return 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/15 dark:text-emerald-400';
      case 'vpn':
        return 'border-violet-200 bg-violet-50 text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/15 dark:text-violet-400';
      default:
        return 'border-slate-200 bg-slate-100 text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400';
    }
  };

  const renderInterfaceCard = (item: ClassifiedInterface) => {
    const { iface, role, roleLabel, ipv4, ipv6 } = item;
    return (
      <div
        key={iface.name}
        className="overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700/80"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 px-3 py-2 dark:bg-[#131d30]">
          <div className="flex min-w-0 items-center gap-2">
            {role === 'vpn' && <Shield className="size-3.5 shrink-0 text-violet-500" aria-hidden="true" />}
            <span className="break-all font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
              {iface.name}
            </span>
            <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${roleBadgeClass(role)}`}>
              {roleLabel}
            </span>
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums dark:text-slate-400">
            {ipv4.length + ipv6.length > 0 ? `${ipv4.length + ipv6.length} địa chỉ` : 'Chưa có IP'}
          </span>
        </div>

        <div className="divide-y divide-slate-100 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
          {ipv4.map((addr) => {
            const explicit = addressLabels.get(addr);
            const label =
              explicit && !explicit.startsWith('IP trên ')
                ? explicit
                : isPublicIp(addr)
                  ? 'IPv4 (Public)'
                  : isCgnatIpv4(addr)
                    ? 'IPv4 (CGNAT)'
                    : isLinkLocalIp(addr)
                      ? 'IPv4 (Link-local)'
                      : 'IPv4 (Nội bộ)';
            return renderAddress(addr, label);
          })}
          {ipv6.map((addr) => {
            const explicit = addressLabels.get(addr);
            const label =
              explicit && !explicit.startsWith('IP trên ')
                ? explicit
                : isLinkLocalIp(addr)
                  ? 'IPv6 (Link-local)'
                  : isUlaIpv6(addr)
                    ? 'IPv6 (ULA)'
                    : isPublicIp(addr)
                      ? 'IPv6 (Public)'
                      : 'IPv6';
            return renderAddress(addr, label);
          })}
          {!ipv4.length && !ipv6.length && (
            <p className="px-3 py-2 text-xs text-slate-500 dark:text-slate-400">Chưa có địa chỉ IP.</p>
          )}
        </div>
      </div>
    );
  };

  return (
    <section className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800/80 dark:bg-[#0d1424]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Network className="size-5 text-blue-600 dark:text-blue-400" /> Giao diện mạng
        </h2>
        {interfaces.length > 0 && (
          <span className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {visible.length} giao diện chính
          </span>
        )}
      </div>

      {visible.length > 0 && <div className="space-y-2.5">{visible.map(renderInterfaceCard)}</div>}

      {extra.length > 0 && (
        <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700/80">
          {extra.map(([label, address]) => renderAddress(address, label))}
        </div>
      )}

      {internal.length > 0 && (
        <div className="space-y-2.5 pt-0.5">
          <button
            type="button"
            aria-expanded={showInternal}
            onClick={() => setShowInternal((prev) => !prev)}
            className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>
              {showInternal
                ? `Ẩn ${internal.length} giao diện mạng nội bộ`
                : `Hiện ${internal.length} giao diện mạng nội bộ`}
            </span>
            <ChevronDown
              className={`size-4 shrink-0 transition-transform ${showInternal ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showInternal && <div className="space-y-2.5">{internal.map(renderInterfaceCard)}</div>}
        </div>
      )}

      {!interfaces.length && !extra.length && (
        <p className="text-xs text-slate-500 dark:text-slate-400">Chưa có dữ liệu giao diện mạng.</p>
      )}
    </section>
  );
}
