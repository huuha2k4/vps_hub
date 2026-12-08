import { ChevronLeft, ChevronRight } from 'lucide-react';

export function MonitoringPagination({ page, limit, total, onPage }: {
  page: number; limit: number; total: number; onPage: (page: number) => void;
}) {
  const last = Math.max(1, Math.ceil(total / limit));
  const buttonClass = 'rounded-lg border border-slate-200 p-2 disabled:opacity-40 dark:border-slate-700';
  return <nav aria-label="Phân trang" className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-300">
    <span>{total > 0 ? `${(page - 1) * limit + 1}–${Math.min(page * limit, total)} / ${total}` : '0 kết quả'}</span>
    <div className="flex items-center gap-2">
      <button type="button" aria-label="Trang trước" className={buttonClass} disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft className="size-4" /></button>
      <span>Trang {page} / {last}</span>
      <button type="button" aria-label="Trang sau" className={buttonClass} disabled={page >= last} onClick={() => onPage(page + 1)}><ChevronRight className="size-4" /></button>
    </div>
  </nav>;
}
