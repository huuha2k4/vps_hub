import { Plus, Server } from 'lucide-react';
import { useState } from 'react';
import { EmptyState } from '../components/empty-state';

const SERVER_COLUMNS = [
  'Tên VPS',
  'Hệ điều hành',
  'Địa chỉ IP',
  'Trạng thái Agent',
  'CPU',
  'RAM',
  'Disk',
  'Lần cập nhật cuối',
  'Chi tiết',
] as const;

export function ServersPage() {
  const [notice, setNotice] = useState(false);

  return (
    <div className="w-full space-y-5">
      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setNotice((prev) => !prev)}
          className="inline-flex h-9 items-center gap-2 rounded-lg bg-blue-600 px-3.5 text-sm font-medium text-white transition hover:bg-blue-700"
        >
          <Plus className="h-4 w-4" />
          <span>Thêm máy chủ</span>
        </button>
      </div>

      {notice && (
        <div
          role="status"
          className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800 dark:border-blue-500/30 dark:bg-blue-500/10 dark:text-blue-200"
        >
          Chức năng thêm máy chủ hiện chưa khả dụng vì Backend chưa triển khai API quản lý VPS.
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#0b0f19]">
        <div className="hidden overflow-x-auto border-b border-slate-200 bg-slate-50/80 md:block dark:border-slate-800 dark:bg-slate-900/50">
          <table className="w-full text-left text-xs font-medium text-slate-500 dark:text-slate-400">
            <thead>
              <tr>
                {SERVER_COLUMNS.map((col) => (
                  <th key={col} scope="col" className="px-4 py-3 whitespace-nowrap">
                    {col}
                  </th>
                ))}
              </tr>
            </thead>
          </table>
        </div>

        <div className="p-4 sm:p-6">
          <EmptyState
            icon={Server}
            badge="Chưa khả dụng"
            title="Chưa có máy chủ nào"
            description="Backend chưa triển khai API quản lý VPS. Khi tính năng được mở, bạn có thể thêm máy chủ và theo dõi thông số CPU, RAM, Disk trực tiếp tại đây."
          />
        </div>
      </div>
    </div>
  );
}
