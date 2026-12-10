import { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../lib/format';
import { cancelQueuedArchive, FileTaskError } from '../services/file-manager';
import { cancelUpload, downloadFiles, ensureDirectory, uploadFile, type ConflictPolicy,
  type TransferFile, type TransferLocation, type UploadSession } from '../services/file-transfer';

type Plan = { files: TransferFile[]; destination: TransferLocation; conflict: ConflictPolicy;
  index: number; session?: UploadSession; directories: Set<string> };
type View = { name: string; phase: string; bytes?: number; total?: number; speed?: number; taskId?: string;
  error?: string; url?: string; filename?: string; download?: boolean; retry?: boolean };
const join = (left: string, right: string) => left ? left + '/' + right : right;
const errorText = (error: unknown) => error instanceof Error ? error.message : 'Thao tác truyền tệp thất bại.';

export function useFileTransfers(server: string, refresh: (location: TransferLocation) => void) {
  const [selection, setSelection] = useState<{ files: TransferFile[]; destination: TransferLocation } | null>(null);
  const [view, setView] = useState<View | null>(null);
  const controller = useRef<AbortController | null>(null);
  const upload = useRef<Plan | null>(null);
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  useEffect(() => () => controller.current?.abort(), []);

  function choose(files: TransferFile[], destination: TransferLocation) {
    if (controller.current || upload.current || !files.length) return;
    if (files.length > 1000) {
      setView({ name: 'Tải lên', phase: 'FAILED', error: 'Tối đa 1.000 mục trong một lượt.' });
      return;
    }
    setSelection({ files, destination });
  }

  async function runUpload(plan: Plan) {
    if (controller.current) return;
    const active = new AbortController();
    controller.current = active;
    let skipped = 0;
    try {
      for (; plan.index < plan.files.length; plan.index++) {
        const entry = plan.files[plan.index];
        const file = entry.file;
        const components = entry.relative.split('/');
        if (components.some(component => !component || component === '..' || component === '.')) throw new Error('Đường dẫn tệp tải lên không hợp lệ.');
        const name = file ? components.pop()! : '';
        const changed = (phase: string, bytes = 0, speed = 0) =>
          setView({ name: entry.relative, phase, bytes, total: file?.size, speed });
        changed('PREPARING');
        let destination = plan.destination.path;
        for (const component of components) {
          destination = join(destination, component);
          if (!plan.directories.has(destination)) {
            await ensureDirectory(server, plan.destination.root, destination, active.signal);
            plan.directories.add(destination);
            refreshRef.current({ root: plan.destination.root, path: destination.split('/').slice(0, -1).join('/') });
          }
        }
        if (!file) continue;
        const start = performance.now();
        const result = await uploadFile(server, plan.destination.root, join(destination, name), file, plan.conflict, active.signal,
          (phase, sent) => changed(phase, sent, sent / Math.max(1, (performance.now() - start) / 1000)),
          session => { plan.session = session; }, plan.session);
        plan.session = undefined;
        if (result.skipped) skipped++;
        refreshRef.current({ root: plan.destination.root, path: destination });
      }
      upload.current = null;
      setView({ name: 'Hoàn tất ' + plan.files.length + ' mục' + (skipped ? ', bỏ qua ' + skipped + ' tệp' : ''), phase: 'SUCCESS' });
    } catch (error) {
      const cancelled = error instanceof FileTaskError && error.code === 'FILE_TASK_CANCELLED';
      if (cancelled) upload.current = null;
      if (!active.signal.aborted) setView(previous => previous && { ...previous, phase: cancelled ? 'CANCELLED' : 'FAILED',
        error: cancelled ? undefined : errorText(error), retry: !cancelled && !(error instanceof FileTaskError && plan.session?.taskId) });
    } finally {
      if (controller.current === active) controller.current = null;
    }
  }

  function confirm(conflict: ConflictPolicy, destination: string) {
    if (!selection || controller.current) return;
    const plan = { ...selection, destination: { ...selection.destination, path: destination }, conflict, index: 0, directories: new Set<string>() };
    upload.current = plan;
    setSelection(null);
    void runUpload(plan);
  }

  async function download(location: TransferLocation, paths: string[], singleFile: boolean) {
    if (controller.current || upload.current) return;
    const active = new AbortController();
    controller.current = active;
    const name = singleFile ? paths[0].split('/').at(-1)! : 'vpshub-download.zip';
    setView({ name, phase: 'PENDING', download: true });
    try {
      const data = await downloadFiles(server, location.root, paths, singleFile, active.signal,
        taskId => setView(value => value && { ...value, taskId }),
        status => setView(value => value && { ...value, phase: status === 'RUNNING' ? 'PROCESSING' : status }));
      if (!data.url) throw new Error('Không nhận được liên kết tải xuống.');
      setView({ name, phase: 'SUCCESS', url: data.url, filename: data.filename, total: data.size, download: true });
    } catch (error) {
      const cancelled = error instanceof FileTaskError && error.code === 'FILE_TASK_CANCELLED';
      if (!active.signal.aborted) setView({ name, phase: cancelled ? 'CANCELLED' : 'FAILED', download: true, error: cancelled ? undefined : errorText(error) });
    } finally {
      if (controller.current === active) controller.current = null;
    }
  }

  async function cancel() {
    try {
      const result = view?.download && view.taskId ? await cancelQueuedArchive(server, view.taskId)
        : upload.current?.session ? await cancelUpload(server, upload.current.session) : undefined;
      if (result?.pending) {
        setView(previous => previous && { ...previous, error: 'Đã yêu cầu hủy. Đang chờ Agent xác nhận.' });
        return;
      }
      controller.current?.abort();
      upload.current = null;
      setView(previous => previous && { name: previous.name, phase: 'CANCELLED' });
    } catch (error) {
      setView(previous => previous && { ...previous, error: errorText(error) });
    }
  }

  return { selection, dismiss: () => setSelection(null), choose, confirm, download, view,
    cancel, resume: () => { if (upload.current) void runUpload(upload.current); },
    clear: () => { upload.current = null; setView(null); },
    error: (error: unknown) => setView({ name: 'Truyền tệp', phase: 'FAILED', error: errorText(error) }),
  };
}

export function TransferProgress({ transfers, button }: { transfers: ReturnType<typeof useFileTransfers>; button: string }) {
  const { view } = transfers;
  if (!view) return null;
  const phaseLabel: Record<string, string> = {
    PENDING: 'Đang chờ Agent', PREPARING: 'Đang chuẩn bị', TRANSFERRING: 'Đang truyền dữ liệu',
    PROCESSING: 'Agent đang xử lý', VERIFYING: 'Đang xác minh', SUCCESS: 'Hoàn tất',
    FAILED: 'Thất bại', CANCELLED: 'Đã hủy',
  };
  const active = !['SUCCESS', 'FAILED', 'CANCELLED'].includes(view.phase);
  const canCancel = view.download ? ['PENDING', 'PROCESSING'].includes(view.phase) && view.taskId
    : ['PREPARING', 'TRANSFERRING', 'PROCESSING', 'FAILED'].includes(view.phase);
  const remaining = view.total !== undefined && view.bytes !== undefined && view.speed ? Math.ceil((view.total - view.bytes) / view.speed) : null;
  return <aside aria-label="Tiến trình truyền tệp" className="fixed bottom-36 right-4 z-30 w-80 max-w-[calc(100%-2rem)] space-y-2 rounded-xl border border-slate-200 bg-white p-3 shadow-lg dark:border-slate-700 dark:bg-slate-900">
    <p className="break-all text-sm font-medium">{view.name}</p>
    <p role="status" className="text-xs">{phaseLabel[view.phase] ?? view.phase}{view.error && ' · ' + view.error}</p>
    {view.bytes !== undefined && Boolean(view.total) && <>
      <progress className="w-full" value={view.bytes} max={view.total} aria-label="Tiến trình truyền" />
      <p className="text-xs">{formatBytes(view.bytes)} / {formatBytes(view.total)}{view.speed ? ' · ' + formatBytes(view.speed) + '/s' : ''}
        {remaining !== null ? ' · khoảng ' + remaining + ' giây' : ''}</p>
    </>}
    {view.url && <a className={button} href={view.url} referrerPolicy="no-referrer" download={view.filename}>Tải xuống</a>}
    {view.retry && <button type="button" className={button} onClick={transfers.resume}>Tiếp tục tải lên</button>}
    {canCancel && <button type="button" className={button} onClick={() => void transfers.cancel()}>Hủy</button>}
    {!active && <button type="button" className={button} onClick={transfers.clear}>Đóng</button>}
  </aside>;
}
