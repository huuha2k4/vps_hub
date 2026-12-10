import { useInfiniteQuery } from '@tanstack/react-query';
import { ArrowUpRight, Check, ChevronDown, Search, Server, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { getApiErrorMessage } from '../services/api';
import { monitoringQuery } from '../services/monitoring';
import { listServers } from '../services/servers';
import type { ServerItem } from '../types/api';
import { ServerStatusBadge } from './server-status-badge';

const inventoryPageSize = 20;
const card = 'rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0d1424]';
const muted = 'text-slate-500 dark:text-slate-400';
const retryStyle = 'font-medium text-blue-700 hover:underline dark:text-blue-400';
const normalizeSearch = (value: string) => value.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');

export function ServerPicker({ serverId, server, onSelect }: {
  serverId?: string;
  server?: ServerItem;
  onSelect: (id?: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const wrapper = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const dropdownId = useId();
  const inventory = useInfiniteQuery({
    ...monitoringQuery,
    queryKey: ['servers', 'vps-picker', inventoryPageSize],
    initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => listServers(pageParam, inventoryPageSize, signal),
    getNextPageParam: (page) => page.items.length > 0 && page.page * page.limit < page.total ? page.page + 1 : undefined,
    enabled: open,
  });
  const servers = [...new Map(inventory.data?.pages.flatMap(page => page.items.map(item => [item.id, item] as const))).values()];
  const needle = normalizeSearch(search.trim());
  const filtered = servers.filter(item => [item.name, item.public_ip, item.hostname].some(value => value && normalizeSearch(value).includes(needle)));

  useEffect(() => {
    if (!open) return;
    field.current?.focus();
    const closeOutside = (event: Event) => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [open]);

  function choose(id?: string) {
    setOpen(false);
    trigger.current?.focus();
    onSelect(id);
  }

  return <div className="flex min-w-0 items-end gap-2">
    <div ref={wrapper} className="relative w-full min-w-0 sm:w-64"
      onKeyDown={event => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button ref={trigger} type="button" aria-labelledby={`${dropdownId}-label ${dropdownId}-selected`} aria-expanded={open} aria-controls={open ? dropdownId : undefined}
        onClick={() => { if (!open) setSearch(''); setOpen(!open); }}
        className={`flex min-h-10 w-full min-w-0 items-center gap-3 rounded-lg border text-left text-sm hover:bg-slate-50 focus-visible:outline-blue-500 dark:bg-[#0c1425] dark:hover:bg-slate-800 ${open ? 'border-blue-500 ring-1 ring-blue-500' : 'border-slate-200 dark:border-slate-700'}`}>
        <span id={`${dropdownId}-label`} className={`flex min-h-10 shrink-0 items-center gap-2 rounded-l-lg border-r border-slate-200 bg-slate-50 px-3 text-xs dark:border-slate-800 dark:bg-[#111c32] ${muted}`}>
          <Server className="size-5 text-blue-600 dark:text-sky-400" aria-hidden />
          <span className="sr-only">Máy chủ </span>VPS
        </span>
        <span id={`${dropdownId}-selected`} className="min-w-0 flex-1 truncate font-semibold">{server?.name ?? 'Chọn VPS'}</span>
        <ChevronDown className={`mr-3 size-4 shrink-0 ${muted} ${open ? 'rotate-180' : ''}`} aria-hidden />
      </button>
      {open && <div id={dropdownId} className={`absolute inset-x-0 top-full z-20 mt-1.5 overflow-hidden shadow-xl sm:right-auto sm:w-72 ${card}`}>
        <label className="m-2 flex items-center gap-2 rounded-md border border-slate-200 px-2.5 focus-within:border-blue-500 dark:border-slate-700">
          <Search className={`size-4 shrink-0 ${muted}`} aria-hidden />
          <input ref={field} type="search" aria-label="Tìm VPS" placeholder="Tìm VPS…"
            value={search} onChange={event => setSearch(event.target.value)} onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && filtered.length === 1) {
                event.preventDefault();
                choose(filtered[0].id);
              }
            }}
            className="min-h-9 w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-slate-500 dark:placeholder:text-slate-400" />
        </label>
        <div className="max-h-[min(42dvh,18rem)] overflow-y-auto overscroll-contain px-1.5 pb-1.5">
          {inventory.isPending ? <p role="status" className={`px-2 py-3 text-sm ${muted}`}>Đang tải danh sách VPS…</p>
            : inventory.isError && !inventory.data ? <p role="alert" className="space-y-1 px-2 py-3 text-sm">
              {getApiErrorMessage(inventory.error, 'Không thể tải danh sách VPS.')} <button type="button" className={retryStyle} onClick={() => void inventory.refetch()}>Thử lại</button>
            </p>
            : <ul aria-label="Danh sách VPS">
              {filtered.map(item => <li key={item.id}>
                <button type="button" onClick={() => choose(item.id)} aria-current={serverId === item.id ? 'true' : undefined}
                  className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-2.5 py-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800 ${serverId === item.id ? 'bg-blue-50 dark:bg-blue-500/10' : ''}`}>
                  <Server className="size-4 shrink-0 text-blue-600 dark:text-sky-400" aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium" title={item.name}>{item.name}</span>
                  <span className="shrink-0"><ServerStatusBadge status={item.connectionStatus} /></span>
                  {serverId === item.id && <Check className="size-4 shrink-0 text-blue-600 dark:text-sky-400" aria-hidden />}
                </button>
              </li>)}
              {!filtered.length && <li className={`px-2 py-3 text-sm ${muted}`}>
                {servers.length ? 'Không tìm thấy VPS trong các trang đã tải.' : 'Chưa có VPS.'}
              </li>}
            </ul>}
        </div>
        {inventory.hasNextPage && <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 px-3 py-2 text-xs dark:border-slate-800">
          <span className={muted}>Đã tải {servers.length}/{inventory.data?.pages.at(-1)?.total} VPS</span>
          <button type="button" aria-disabled={inventory.isFetching} className={`${retryStyle} aria-disabled:opacity-50`} onClick={() => {
            if (!inventory.isFetching) void inventory.fetchNextPage();
          }}>
            {inventory.isFetchingNextPage ? 'Đang tải…' : inventory.isFetchNextPageError ? 'Thử tải lại' : 'Tải thêm VPS'}
          </button>
        </div>}
        <Link to="/servers" className={`block border-t border-slate-200 px-3 py-2.5 text-sm dark:border-slate-800 ${retryStyle}`}>Danh sách máy chủ <ArrowUpRight className="inline size-3.5" aria-hidden /></Link>
      </div>}
    </div>
    {serverId && <button type="button" aria-label="Bỏ chọn VPS" title="Bỏ chọn VPS" onClick={() => choose()}
      className="grid size-10 shrink-0 place-items-center rounded-lg border border-slate-200 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"><X className="size-4" aria-hidden /></button>}
  </div>;
}

