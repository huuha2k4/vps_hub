import { useQuery } from '@tanstack/react-query';
import { Cpu, RefreshCw, Search } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AgentInstructionDialog, ReleaseNotesLink } from '../components/agent-version';
import { EmptyState } from '../components/empty-state';
import { MonitoringPagination } from '../components/monitoring-pagination';
import { connectionLabel, ServerStatusBadge } from '../components/server-status-badge';
import { formatDateTime } from '../lib/format';
import { agentVersionLabel, transportLabels } from '../lib/monitoring';
import { getApiErrorMessage } from '../services/api';
import { agentInventory, monitoringQuery } from '../services/monitoring';
import type { AgentRow, ConnectionStatus } from '../types/api';

const statuses: ConnectionStatus[] = ['ONLINE', 'OFFLINE', 'PENDING', 'DISABLED', 'UNKNOWN'];
const limit = 20;
const fieldClass = 'min-h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm dark:border-slate-700 dark:bg-slate-900';

export function AgentsPage() {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [requestedPage, setPage] = useState(1);
  const [selected, setSelected] = useState<AgentRow | null>(null);
  const query = useQuery({ ...monitoringQuery, queryKey: ['agents', 'inventory'], queryFn: ({ signal }) => agentInventory(signal) });
  const rows = query.data?.items ?? [];
  const term = search.trim().toLocaleLowerCase('vi');
  const filtered = rows.filter((row) => (!status || row.connectionStatus === status) && (!term ||
    row.serverName.toLocaleLowerCase('vi').includes(term) || row.version.toLowerCase().includes(term) || row.id.toLowerCase() === term));
  const page = Math.min(requestedPage, Math.max(1, Math.ceil(filtered.length / limit)));
  const active = rows.filter((row) => row.status === 'ACTIVE');
  const counters = [
    ['Tổng số Agent', rows.length], ['Trực tuyến', rows.filter((row) => row.connectionStatus === 'ONLINE').length],
    ['Ngoại tuyến', rows.filter((row) => row.connectionStatus === 'OFFLINE').length],
    ['Cần cập nhật', active.filter((row) => row.updateAvailable).length],
  ];
  const aggregateKnown = Boolean(query.data && !query.isError && query.data.total === query.data.expectedTotal);
  const updatesKnown = active.every((row) => row.latestVersion !== null && row.latestVersion !== undefined);

  return <div className="min-w-0 space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h1 className="text-2xl font-semibold">Quản lý Agent</h1><p className="mt-1 text-sm text-slate-500 dark:text-slate-400">Kết nối và phiên bản Agent trên các VPS của bạn.</p></div>
      <button type="button" onClick={() => void query.refetch()} disabled={query.isFetching} className={`${fieldClass} inline-flex items-center gap-2`}><RefreshCw className="size-4" /> Làm mới</button>
    </div>
    <section aria-label="Thống kê Agent" className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      {counters.map(([label, value], index) => <div key={label} className="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-[#0d1424]">
        <p className="text-xs text-slate-500 dark:text-slate-400">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{aggregateKnown && (index !== 3 || updatesKnown) ? value : '—'}</p>
      </div>)}
    </section>
    {query.data && !updatesKnown && <p className="text-xs text-slate-500 dark:text-slate-400">Backend chưa xác minh được phiên bản phát hành cho một số Agent.</p>}
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto]">
      <label className={`${fieldClass} flex items-center gap-2`}><Search className="size-4 shrink-0 text-slate-400" />
        <input aria-label="Tìm Agent" placeholder="Tên VPS, phiên bản hoặc Agent ID" maxLength={100} value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }} className="min-w-0 flex-1 bg-transparent py-2 focus:outline-none" />
      </label>
      <select aria-label="Trạng thái kết nối" className={fieldClass} value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
        <option value="">Mọi trạng thái</option>{statuses.map((item) => <option key={item} value={item}>{connectionLabel(item)}</option>)}
      </select>
    </div>
    {query.isPending && <p role="status" className="py-6 text-sm text-slate-500">Đang tải Agent…</p>}
    {query.isError && <p role="alert" className="rounded-lg bg-rose-50 p-3 text-sm text-rose-700 dark:bg-rose-500/10 dark:text-rose-300">{getApiErrorMessage(query.error, 'Không thể tải danh sách Agent.')}</p>}
    {query.isSuccess && !filtered.length && <EmptyState icon={Cpu} title="Không có Agent phù hợp" description="Thử thay đổi bộ lọc hoặc đăng ký Agent từ trang chi tiết VPS." />}
    {query.data && filtered.length > 0 && <>
      <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white dark:divide-slate-800 dark:border-slate-800 dark:bg-[#0d1424]">
        {filtered.slice((page - 1) * limit, page * limit).map((row) => {
          const transport = transportLabels(row);
          return <li key={row.id} className="grid gap-3 p-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1.2fr)_minmax(0,1fr)_auto] lg:items-center">
            <div className="min-w-0"><Link to={`/servers/${row.server_id}`} className="break-words text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400">{row.serverName}</Link>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{row.architecture ?? 'Chưa ghi nhận kiến trúc'}</p>
            </div>
            <div className="space-y-1 text-xs"><ServerStatusBadge status={row.connectionStatus} />
              <p>Cấu hình {transport.configured} · {transport.observed}</p>
              <p className="text-slate-500 dark:text-slate-400">Liên hệ {formatDateTime(row.lastContactAt ?? row.last_seen_at)}</p>
            </div>
            <div className="space-y-1 text-xs"><p className="font-mono">{row.version}{row.latestVersion ? ` → ${row.latestVersion}` : ''}</p>
              <p>{agentVersionLabel(row)}</p><ReleaseNotesLink url={row.releaseNotesUrl} />
            </div>
            {row.status === 'ACTIVE' && row.updateAvailable && <button type="button" onClick={() => setSelected(row)} className="w-fit rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700">Cập nhật Agent</button>}
          </li>;
        })}
      </ul>
      <MonitoringPagination page={page} limit={limit} total={filtered.length} onPage={setPage} />
    </>}
    {selected && <AgentInstructionDialog agent={selected} mode="update" onClose={() => setSelected(null)} />}
  </div>;
}
