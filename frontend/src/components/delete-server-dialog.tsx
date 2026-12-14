import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { getApiErrorMessage } from '../services/api';
import { deleteServer } from '../services/servers';
import type { PageResult, ServerItem } from '../types/api';

export function DeleteServerDialog({ server, onClose, onDeleted }: {
  server: ServerItem;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const titleId = useId();
  const messageId = useId();
  const [confirmation, setConfirmation] = useState('');
  const queryClient = useQueryClient();
  const deletion = useMutation({
    mutationFn: () => deleteServer(server.id),
    retry: false,
    onSuccess: async () => {
      await queryClient.cancelQueries({ queryKey: ['servers'] });
      queryClient.removeQueries({ queryKey: ['servers'], type: 'inactive' });
      queryClient.setQueriesData<PageResult<ServerItem>>({
        queryKey: ['servers'], predicate: query => typeof query.queryKey[1] === 'number',
      }, current => current && ({
        ...current, total: Math.max(0, current.total - 1), items: current.items.filter(item => item.id !== server.id),
      }));
      for (const key of ['server', 'server-agent', 'server-tasks', 'server-metrics', 'server-snapshots']) {
        queryClient.removeQueries({ queryKey: [key, server.id] });
      }
      for (const key of ['servers', 'agents', 'audit-logs']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
      onDeleted();
    },
    onSettled: () => { submitting.current = false; },
  });

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return <dialog ref={dialog} aria-labelledby={titleId} aria-describedby={messageId}
    onCancel={event => {
      event.preventDefault();
      if (!submitting.current) onClose();
    }}
    className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 text-slate-900 shadow-2xl backdrop:bg-slate-950/60 sm:p-6 dark:border-slate-800 dark:bg-[#0d1424] dark:text-slate-100">
    <h2 id={titleId} className="break-words text-base font-semibold">Xóa máy chủ {server.name}?</h2>
    <p id={messageId} className="mt-2 text-sm text-slate-600 dark:text-slate-400">
      Máy chủ và toàn bộ dữ liệu quản lý liên quan sẽ bị xóa vĩnh viễn khỏi VPSHub. Thao tác này không thể hoàn tác và không ảnh hưởng đến VPS thực tế tại nhà cung cấp.
    </p>
    {server.public_ip && <p className="mt-2 break-all text-sm text-slate-600 dark:text-slate-400">
      Địa chỉ IP <code>{server.public_ip}</code>
    </p>}
    <form aria-busy={deletion.isPending} className="mt-4 space-y-4" onSubmit={event => {
      event.preventDefault();
      if (confirmation !== server.name || submitting.current) return;
      submitting.current = true;
      deletion.mutate();
    }}>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Nhập chính xác tên máy chủ để xác nhận</span>
        <input type="text" autoFocus autoComplete="off" autoCapitalize="off" spellCheck={false}
          value={confirmation} onChange={event => setConfirmation(event.target.value)} disabled={deletion.isPending}
          onKeyDown={event => {
            if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
          }}
          className="block h-10 w-full rounded-lg border border-slate-300 bg-transparent px-3 focus:border-blue-600 focus:outline-none dark:border-slate-700" />
      </label>
      {deletion.isError && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">
        {getApiErrorMessage(deletion.error, 'Không thể xóa máy chủ. Vui lòng thử lại.')}
      </p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={onClose} disabled={deletion.isPending}
          className="min-h-10 rounded-lg border border-slate-200 px-4 text-sm font-medium disabled:opacity-50 dark:border-slate-700">Hủy</button>
        <button type="submit" disabled={confirmation !== server.name || deletion.isPending}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-rose-700 px-4 text-sm font-medium text-white hover:bg-rose-800 disabled:opacity-50">
          {deletion.isPending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
          {deletion.isPending ? 'Đang xóa…' : 'Xóa vĩnh viễn'}
        </button>
      </div>
    </form>
  </dialog>;
}
