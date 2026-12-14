import { useMutation, useQuery } from '@tanstack/react-query';
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  KeyRound,
  Plus,
  RefreshCw,
  Search,
  Server,
  X,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AddServerModal } from '../components/add-server-modal';
import { DeleteServerDialog } from '../components/delete-server-dialog';
import { EmptyState } from '../components/empty-state';
import { EnrollmentModal } from '../components/enrollment-modal';
import { ServerStatusBadge } from '../components/server-status-badge';
import { ServerActionsMenu } from '../components/server-actions-menu';
import { formatBytes, formatRelativeTime } from '../lib/format';
import { getApiErrorMessage } from '../services/api';
import { listServers, renewRegistrationToken } from '../services/servers';
import type { EnrollmentInfo, ServerItem } from '../types/api';

const PAGE_SIZE = 20;

export function ServersPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [enrollmentTarget, setEnrollmentTarget] = useState<{
    server: ServerItem;
    enrollment: EnrollmentInfo;
  } | null>(null);
  const [renewError, setRenewError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<ServerItem | null>(null);
  const deletedServer = typeof location.state?.deletedServer === 'string' ? location.state.deletedServer : null;

  const serversQuery = useQuery({
    queryKey: ['servers', page, PAGE_SIZE],
    queryFn: ({ signal }) => listServers(page, PAGE_SIZE, signal),
    refetchOnWindowFocus: false,
  });

  const renewMutation = useMutation({
    mutationFn: (server: ServerItem) => renewRegistrationToken(server.id),
    onSuccess: (enrollment, server) => {
      setRenewError(null);
      setEnrollmentTarget({ server, enrollment });
    },
    onError: (err) => {
      setRenewError(getApiErrorMessage(err, 'Không thể cấp lại token đăng ký Agent.'));
    },
  });

  const items = serversQuery.data?.items ?? [];
  const total = serversQuery.data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.public_ip ?? '').toLowerCase().includes(q) ||
        (s.hostname ?? '').toLowerCase().includes(q) ||
        (s.provider ?? '').toLowerCase().includes(q),
    );
  }, [items, search]);

  return (
    <div className="w-full space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Lọc theo tên, IP, hostname..."
            className="h-9 w-full rounded-lg border border-slate-200 bg-white pr-3 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-100"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => serversQuery.refetch()}
            disabled={serversQuery.isFetching}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3.5 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-200 dark:hover:bg-slate-800/80"
          >
            <RefreshCw className={`h-4 w-4 ${serversQuery.isFetching ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>

          <button
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-3.5 text-sm font-medium text-white transition hover:bg-blue-700"
          >
            <Plus className="h-4 w-4" />
            <span>Thêm máy chủ</span>
          </button>
        </div>
      </div>

      {(serversQuery.isError || renewError) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{renewError ?? getApiErrorMessage(serversQuery.error, 'Không thể tải danh sách máy chủ.')}</span>
        </div>
      )}

      {deletedServer && <div role="status"
        className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950 dark:text-emerald-300">
        <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 break-words">Đã xóa máy chủ {deletedServer}.</span>
        <button type="button" aria-label="Đóng thông báo" onClick={() => navigate('/servers', { replace: true })}>
          <X className="size-4" aria-hidden="true" />
        </button>
      </div>}

      {/* List Container */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800/80 dark:bg-[#0d1424]">
        {serversQuery.isPending ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            Đang tải danh sách máy chủ...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-4 sm:p-6">
            <EmptyState
              icon={Server}
              title={items.length === 0 ? 'Chưa có máy chủ nào' : 'Không tìm thấy máy chủ phù hợp'}
              description={
                items.length === 0
                  ? 'Hãy tạo máy chủ VPS đầu tiên để nhận mã đăng ký Agent và theo dõi thông số hệ thống.'
                  : 'Thử thay đổi từ khóa tìm kiếm của bạn.'
              }
            >
              {items.length === 0 && (
                <div className="flex justify-center">
                  <button
                    type="button"
                    onClick={() => setAddModalOpen(true)}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700"
                  >
                    <Plus className="h-4 w-4" />
                    <span>Thêm máy chủ</span>
                  </button>
                </div>
              )}
            </EmptyState>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500 dark:border-slate-800/80 dark:bg-slate-900/40 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-3">Tên VPS</th>
                    <th className="px-4 py-3">Hệ điều hành</th>
                    <th className="px-4 py-3">Địa chỉ IP</th>
                    <th className="px-4 py-3">Trạng thái Agent</th>
                    <th className="px-4 py-3">Cấu hình</th>
                    <th className="px-4 py-3">Lần cập nhật cuối</th>
                    <th className="px-4 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800/80">
                  {filtered.map((server) => (
                    <tr
                      key={server.id}
                      className="transition hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                    >
                      <td className="px-4 py-3.5">
                        <Link
                          to={`/servers/${server.id}`}
                          className="font-semibold text-slate-900 hover:text-blue-600 dark:text-slate-100 dark:hover:text-blue-400"
                        >
                          {server.name}
                        </Link>
                        {server.provider && (
                          <p className="text-xs text-slate-500 dark:text-slate-400">{server.provider}</p>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 dark:text-slate-300">
                        {server.os_name ? `${server.os_name} ${server.os_version ?? ''}`.trim() : '—'}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs text-slate-700 dark:text-slate-300">
                        {server.public_ip || server.hostname || '—'}
                      </td>
                      <td className="px-4 py-3.5">
                        <ServerStatusBadge status={server.connectionStatus} />
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 tabular-nums dark:text-slate-300">
                        {server.cpu_cores ? `${server.cpu_cores} vCPU` : '—'} • {formatBytes(server.total_ram_bytes)}
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-500 dark:text-slate-400">
                        {formatRelativeTime(server.last_seen_at)}
                      </td>
                      <td className="px-4 py-3.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          {server.status === 'PENDING' && (
                            <button
                              type="button"
                              disabled={renewMutation.isPending}
                              onClick={() => renewMutation.mutate(server)}
                              className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 text-xs font-medium text-amber-700 transition hover:bg-amber-100 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                            >
                              <KeyRound className="h-3 w-3" />
                              <span>Lấy token</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => navigate(`/servers/${server.id}`)}
                            className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                          >
                            <span>Chi tiết</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                          <ServerActionsMenu compact name={server.name} onDelete={() => setDeleteTarget(server)} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="divide-y divide-slate-200 md:hidden dark:divide-slate-800/80">
              {filtered.map((server) => (
                <div key={server.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <Link
                        to={`/servers/${server.id}`}
                        className="text-sm font-semibold text-slate-900 dark:text-slate-100"
                      >
                        {server.name}
                      </Link>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {server.public_ip || server.hostname || 'Chưa có IP'}
                      </p>
                    </div>
                    <ServerStatusBadge status={server.connectionStatus} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <div>OS: {server.os_name || '—'}</div>
                    <div>Cập nhật: {formatRelativeTime(server.last_seen_at)}</div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => navigate(`/servers/${server.id}`)}
                      className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <span>Xem chi tiết</span>
                      <ExternalLink className="h-3 w-3" />
                    </button>
                    {server.status === 'PENDING' && (
                      <button
                        type="button"
                        disabled={renewMutation.isPending}
                        onClick={() => renewMutation.mutate(server)}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-3 text-xs font-medium text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                      >
                        <KeyRound className="h-3 w-3" />
                        <span>Token</span>
                      </button>
                    )}
                    <ServerActionsMenu compact name={server.name} onDelete={() => setDeleteTarget(server)} />
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-500 dark:border-slate-800/80 dark:text-slate-400">
                <span>
                  Trang {page} / {totalPages} ({total} máy chủ)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 disabled:opacity-40 dark:border-slate-800"
                    aria-label="Trang trước"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 disabled:opacity-40 dark:border-slate-800"
                    aria-label="Trang sau"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      <AddServerModal open={addModalOpen} onClose={() => setAddModalOpen(false)} />
      {deleteTarget && <DeleteServerDialog server={deleteTarget} onClose={() => setDeleteTarget(null)}
        onDeleted={() => {
          setDeleteTarget(null);
          setPage(1);
          navigate('/servers', { replace: true, state: { deletedServer: deleteTarget.name } });
        }} />}

      {enrollmentTarget && (
        <EnrollmentModal
          serverName={enrollmentTarget.server.name}
          enrollment={enrollmentTarget.enrollment}
          onClose={() => setEnrollmentTarget(null)}
        />
      )}
    </div>
  );
}
