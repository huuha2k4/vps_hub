import type { AgentRow, ApiSuccess, AuditRow, AuditStatus, PageResult } from '../types/api';
import { api } from './api';
import { listServers } from './servers';

export const monitoringQuery = { staleTime: 30_000, refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false } as const;

async function collectPages<T extends { id: string }>(read: (page: number) => Promise<PageResult<T>>) {
  const first = await read(1);
  const byId = new Map(first.items.map((item) => [item.id, item]));
  let pages = Math.min(10_000, Math.ceil(first.total / first.limit));
  for (let page = 2; page <= pages; page += 1) {
    const next = await read(page);
    for (const item of next.items) byId.set(item.id, item);
    pages = Math.min(pages, Math.ceil(next.total / next.limit));
  }
  return { items: [...byId.values()], total: byId.size, expectedTotal: first.total };
}

export const serverInventory = (signal?: AbortSignal) => collectPages((page) => listServers(page, 100, signal));

export const agentInventory = (signal?: AbortSignal) => collectPages(async (page) => {
  const { data } = await api.get<ApiSuccess<PageResult<AgentRow>>>('/agents', { params: { page, limit: 100 }, signal });
  return data.data;
});

export type AuditFilters = { serverId?: string; action?: string; status?: AuditStatus; from?: string; to?: string };

export async function listAuditLogs(filters: AuditFilters, page = 1, limit = 20, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<PageResult<AuditRow>>>('/audit-logs', {
    params: { ...filters, page, limit }, signal,
  });
  return data.data;
}
