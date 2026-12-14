import { useQuery } from '@tanstack/react-query';
import { Activity, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState } from '../components/empty-state';
import { MonitoringPagination } from '../components/monitoring-pagination';
import { formatDateTime } from '../lib/format';
import { actorLabel, auditActionLabel, auditActions, auditStatusLabel } from '../lib/monitoring';
import { getApiErrorMessage } from '../services/api';
import { listAuditLogs, monitoringQuery, serverInventory, type AuditFilters } from '../services/monitoring';
import type { AuditStatus } from '../types/api';

const limit = 20;
const inputClass = 'min-h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-2.5 text-sm dark:border-slate-700 dark:bg-slate-900 dark:[color-scheme:dark]';
const empty = { serverId: '', action: '', status: '', from: '', to: '' };
const resourceLabels: Record<string, string> = { SERVER: 'Máy chủ', TASK: 'Tác vụ thu thập' };

export function ActivityPage() {
  const [params] = useSearchParams();
  const serverId = params.get('serverId') ?? '';
  return <ActivityFeed key={serverId} serverId={serverId} />;
}

function ActivityFeed({ serverId }: { serverId: string }) {
  const [input, setInput] = useState({ ...empty, serverId });
  const [filters, setFilters] = useState<AuditFilters>({ serverId: serverId || undefined });
  const [page, setPage] = useState(1);
  const [validation, setValidation] = useState('');
  const servers = useQuery({ ...monitoringQuery, queryKey: ['servers', 'inventory'], queryFn: ({ signal }) => serverInventory(signal) });
  const log = useQuery({ ...monitoringQuery, queryKey: ['audit-logs', filters, page, limit],
    queryFn: ({ signal }) => listAuditLogs(filters, page, limit, signal) });
  const selectedServerMissing = input.serverId && !servers.data?.items.some((server) => server.id === input.serverId);
  function apply() {
    if (input.from && input.to && input.from > input.to) {
      setValidation('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
      return;
    }
    setValidation('');
    setPage(1);
    setFilters({ serverId: input.serverId || undefined, action: input.action || undefined,
      status: (input.status || undefined) as AuditStatus | undefined,
      from: input.from ? new Date(`${input.from}T00:00:00`).toISOString() : undefined,
      to: input.to ? new Date(`${input.to}T23:59:59.999`).toISOString() : undefined });
  }

  return <div className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">Nhật ký hoạt động</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Lịch sử thao tác trên VPS và tài khoản của bạn.</p></div>
      <button type="button" onClick={() => void log.refetch()} disabled={log.isFetching} className={`${inputClass} inline-flex w-auto items-center gap-2`}><RefreshCw className="size-4" /> Làm mới</button>
    </div>
    <form onSubmit={(e) => { e.preventDefault(); apply(); }} className="space-y-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#0d1424]">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <label className="col-span-2 space-y-1 text-xs sm:col-span-1"><span>Máy chủ</span>
          <select className={inputClass} value={input.serverId} onChange={(e) => setInput({ ...input, serverId: e.target.value })}>
            <option value="">Mọi máy chủ</option>
            {selectedServerMissing && <option value={input.serverId}>VPS đã chọn</option>}
            {servers.data?.items.map((server) => <option key={server.id} value={server.id}>{server.name}</option>)}
          </select>
        </label>
        <label className="space-y-1 text-xs"><span>Thao tác</span><select className={inputClass} value={input.action} onChange={(e) => setInput({ ...input, action: e.target.value })}>
          <option value="">Mọi thao tác</option>{Object.entries(auditActions).map(([action, label]) => <option key={action} value={action}>{label}</option>)}
        </select></label>
        <label className="space-y-1 text-xs"><span>Kết quả</span><select className={inputClass} value={input.status} onChange={(e) => setInput({ ...input, status: e.target.value })}>
          <option value="">Mọi kết quả</option>{Object.entries(auditStatusLabel).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
        </select></label>
        <label className="min-w-0 space-y-1 text-xs"><span>Từ ngày</span><input className={inputClass} type="date" value={input.from} onChange={(e) => setInput({ ...input, from: e.target.value })} /></label>
        <label className="min-w-0 space-y-1 text-xs"><span>Đến ngày</span><input className={inputClass} type="date" value={input.to} onChange={(e) => setInput({ ...input, to: e.target.value })} /></label>
      </div>
      {servers.isError && <p className="text-xs text-rose-700 dark:text-rose-300">Không tải được các lựa chọn VPS. <button type="button" onClick={() => void servers.refetch()} className="underline">Thử lại</button></p>}
      {validation && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{validation}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700">Áp dụng bộ lọc</button>
        <button type="button" onClick={() => { setInput(empty); setFilters({}); setPage(1); setValidation(''); }} className="rounded-lg border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">Xóa bộ lọc</button>
      </div>
    </form>
    {log.isPending && <p role="status" className="py-6 text-sm text-slate-500">Đang tải nhật ký…</p>}
    {log.isError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{getApiErrorMessage(log.error, 'Không thể tải nhật ký.')}</p>}
    {log.isSuccess && log.data.items.length === 0 && <EmptyState icon={Activity} title="Không có hoạt động phù hợp" description="Bạn có thể thay đổi bộ lọc để xem thêm hoạt động." />}
    {log.data && log.data.total > 0 && <>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#0d1424]">
        {log.data.items.map((row) => <li key={row.id} className="grid gap-1.5 p-4 text-xs md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,.8fr)_auto] md:items-center">
          <div className="min-w-0"><p className="break-words text-sm font-semibold">{auditActionLabel(row.action)}</p>
            <p className="mt-0.5 text-slate-500 dark:text-slate-400">{actorLabel[row.actorType]}{row.resourceType && resourceLabels[row.resourceType] ? ` · ${resourceLabels[row.resourceType]}` : ''}</p>
          </div>
          {row.serverId ? <Link className="break-words text-blue-600 hover:underline dark:text-blue-400" to={`/servers/${row.serverId}`}>{row.serverName ?? 'VPS liên quan'}</Link>
            : <span>{row.resourceType === 'SERVER' || row.resourceType === 'TASK' ? 'Máy chủ đã xóa' : 'Hoạt động tài khoản'}</span>}
          <time dateTime={row.createdAt} className="text-slate-500 dark:text-slate-400">{formatDateTime(row.createdAt)}</time>
          <span className={`w-fit rounded-full px-2 py-0.5 font-medium ${row.status === 'SUCCESS' ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300' : 'bg-rose-50 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300'}`}>{auditStatusLabel[row.status]}</span>
        </li>)}
      </ul>
      <MonitoringPagination page={log.data.page} limit={log.data.limit} total={log.data.total} onPage={setPage} />
    </>}
  </div>;
}
