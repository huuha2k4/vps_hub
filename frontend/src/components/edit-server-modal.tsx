import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, Save, Server, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { getApiErrorMessage } from '../services/api';
import { updateServer } from '../services/servers';
import type { ServerItem } from '../types/api';

type EditServerModalProps = {
  server: ServerItem;
  onClose: () => void;
};

export function EditServerModal({ server, onClose }: EditServerModalProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(server.name);
  const [provider, setProvider] = useState(server.provider ?? '');
  const [description, setDescription] = useState(server.description ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      updateServer(server.id, {
        name: name.trim(),
        provider: provider.trim(),
        description: description.trim(),
      }),
    onSuccess: (updated) => {
      queryClient.setQueryData(['server', server.id], updated);
      queryClient.invalidateQueries({ queryKey: ['servers'] });
      onClose();
    },
  });

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setFieldError('Tên máy chủ không được để trống.');
      return;
    }
    setFieldError(null);
    mutation.mutate();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="edit-server-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0d1424]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
              <Server className="h-4 w-4" />
            </div>
            <h3 id="edit-server-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Chỉnh sửa thông tin VPS
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hộp thoại"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="edit-vps-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tên máy chủ
            </label>
            <input
              id="edit-vps-name"
              type="text"
              maxLength={255}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                if (fieldError) setFieldError(null);
              }}
              disabled={mutation.isPending}
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-vps-provider" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Nhà cung cấp
            </label>
            <input
              id="edit-vps-provider"
              type="text"
              maxLength={100}
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              disabled={mutation.isPending}
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="edit-vps-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Mô tả
            </label>
            <textarea
              id="edit-vps-desc"
              rows={3}
              maxLength={4096}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={mutation.isPending}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
            />
          </div>

          {(fieldError || mutation.isError) && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{fieldError ?? getApiErrorMessage(mutation.error, 'Không thể cập nhật máy chủ.')}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={onClose}
              disabled={mutation.isPending}
              className="inline-flex h-9 items-center rounded-lg border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={mutation.isPending}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              <span>Lưu thay đổi</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
