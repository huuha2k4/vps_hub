import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertCircle, Loader2, Plus, Server, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { getApiErrorMessage } from '../services/api';
import { createServer } from '../services/servers';
import type { CreateServerResponse } from '../types/api';
import { EnrollmentModal } from './enrollment-modal';

type AddServerModalProps = {
  open: boolean;
  onClose: () => void;
  onCreated?: (res: CreateServerResponse) => void;
};

export function AddServerModal({ open, onClose, onCreated }: AddServerModalProps) {
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [provider, setProvider] = useState('');
  const [description, setDescription] = useState('');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [created, setCreated] = useState<CreateServerResponse | null>(null);

  const mutation = useMutation({
    mutationFn: () =>
      createServer({
        name: name.trim(),
        ...(provider.trim() ? { provider: provider.trim() } : {}),
        ...(description.trim() ? { description: description.trim() } : {}),
      }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['servers'] });
      setCreated(data);
      onCreated?.(data);
    },
  });

  if (!open) return null;

  const handleClose = () => {
    setName('');
    setProvider('');
    setDescription('');
    setFieldError(null);
    setCreated(null);
    mutation.reset();
    onClose();
  };

  if (created) {
    return (
      <EnrollmentModal
        serverName={created.server.name}
        enrollment={created.enrollment}
        onClose={handleClose}
      />
    );
  }

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || trimmed.length > 255) {
      setFieldError('Vui lòng nhập tên máy chủ (1–255 ký tự).');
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
      aria-labelledby="add-server-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-[#0d1424]">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-600 dark:border-blue-500/30 dark:bg-blue-500/15 dark:text-blue-400">
              <Server className="h-4 w-4" />
            </div>
            <div>
              <h3 id="add-server-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Thêm máy chủ VPS
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Tạo máy chủ mới và nhận mã đăng ký Agent.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Đóng hộp thoại"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="vps-name" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Tên máy chủ <span className="text-rose-500">*</span>
            </label>
            <input
              id="vps-name"
              type="text"
              maxLength={255}
              placeholder="vd: vps-prod-01"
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
            <label htmlFor="vps-provider" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Nhà cung cấp (tùy chọn)
            </label>
            <input
              id="vps-provider"
              type="text"
              maxLength={100}
              placeholder="vd: DigitalOcean, Vultr, Hetzner..."
              value={provider}
              onChange={(e) => setProvider(e.target.value)}
              disabled={mutation.isPending}
              className="h-10 w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="vps-desc" className="block text-xs font-medium text-slate-700 dark:text-slate-300">
              Mô tả (tùy chọn)
            </label>
            <textarea
              id="vps-desc"
              rows={3}
              maxLength={4096}
              placeholder="Mục đích sử dụng hoặc ghi chú..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              disabled={mutation.isPending}
              className="w-full rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-600/20 dark:border-slate-800 dark:bg-[#080d1a] dark:text-slate-100"
            />
          </div>

          {(fieldError || mutation.isError) && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{fieldError ?? getApiErrorMessage(mutation.error, 'Không thể tạo máy chủ.')}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2.5 pt-1">
            <button
              type="button"
              onClick={handleClose}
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
              {mutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
              <span>Tạo máy chủ</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
