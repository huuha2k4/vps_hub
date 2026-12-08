import { useEffect, useRef, useState } from 'react';
import { FileTaskError, runFileTask, type FileEntry } from '../services/file-manager';
import type { TaskStatus } from '../types/api';

export type OpenFile = {
  id: string;
  root: string;
  entry: FileEntry;
  content: string;
  draft: string;
  revision?: string;
  editable: boolean;
  loaded: boolean;
  pending?: 'read' | 'save';
  taskStatus?: TaskStatus;
  error?: string;
  saveBlocked?: boolean;
};

const failure = (error: unknown) => error instanceof Error ? error.message : 'Không thể hoàn tất thao tác tệp.';
export const isDirtyFile = (file: OpenFile) => file.draft !== file.content;

export function useFileTabs(serverId: string, onSaved: (file: OpenFile) => void, onDirtyChange?: (dirty: boolean) => void) {
  const [files, setFiles] = useState<OpenFile[]>([]);
  const [activeId, setActive] = useState<string | null>(null);
  const [discardId, setDiscard] = useState<string | null>(null);
  const requests = useRef(new Map<string, AbortController>());
  const dirty = files.some(isDirtyFile);

  useEffect(() => {
    const controllers = requests.current;
    return () => {
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
    };
  }, []);

  useEffect(() => {
    onDirtyChange?.(dirty);
    if (!dirty) return;
    const protect = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', protect);
    return () => {
      window.removeEventListener('beforeunload', protect);
      onDirtyChange?.(false);
    };
  }, [dirty, onDirtyChange]);

  function update(id: string, patch: Partial<OpenFile>) {
    setFiles(current => current.map(file => file.id === id ? { ...file, ...patch } : file));
  }

  function activate(id: string | null) {
    setDiscard(null);
    setActive(id);
  }

  function open(root: string, entry: FileEntry, edit: boolean, retry = false) {
    const id = `/${root}/${entry.path}`;
    activate(id);
    const current = files.find(file => file.id === id);
    if (requests.current.has(id) || (current && !retry)) return;
    const controller = new AbortController();
    requests.current.set(id, controller);
    const initial: OpenFile = { id, root, entry, draft: '', content: '', loaded: false, editable: edit,
      pending: 'read', taskStatus: 'PENDING' };
    if (current) update(id, { ...initial, error: undefined });
    else setFiles(previous => [...previous, initial]);
    const input = { root, path: entry.path };
    const status = (taskStatus: TaskStatus) => { if (!controller.signal.aborted) update(id, { taskStatus }); };
    const request = edit ? runFileTask(serverId, 'FILE_EDIT', input, controller.signal, status)
      : runFileTask(serverId, 'FILE_READ', input, controller.signal, status);
    void request.then(data => {
      if (controller.signal.aborted) return;
      update(id, { entry: data.entry, content: data.content, draft: data.content, loaded: true,
        revision: 'revision' in data && typeof data.revision === 'string' ? data.revision : undefined,
        editable: edit && data.entry.writable });
    }).catch(error => {
      if (!controller.signal.aborted) update(id, { error: failure(error) });
    }).finally(() => {
      if (requests.current.get(id) === controller) {
        requests.current.delete(id);
        update(id, { pending: undefined });
      }
    });
  }

  function close(id: string, discard = false) {
    const index = files.findIndex(file => file.id === id);
    const file = files[index];
    if (!file || file.pending === 'save' || requests.current.has(id) && file.loaded) return;
    if (isDirtyFile(file) && !discard) {
      setActive(id);
      setDiscard(id);
      return;
    }
    requests.current.get(id)?.abort();
    requests.current.delete(id);
    setFiles(current => current.filter(item => item.id !== id));
    if (activeId === id) setActive(files[index + 1]?.id ?? files[index - 1]?.id ?? null);
    setDiscard(null);
  }

  async function save(file: OpenFile) {
    if (!file.editable || !file.revision || !isDirtyFile(file) || file.saveBlocked || requests.current.has(file.id)) return;
    if (new TextEncoder().encode(file.draft).length > 64 * 1024) {
      update(file.id, { error: 'Nội dung chỉnh sửa vượt quá 64 KiB.' });
      return;
    }
    const controller = new AbortController();
    requests.current.set(file.id, controller);
    update(file.id, { pending: 'save', taskStatus: 'PENDING', error: undefined });
    try {
      const data = await runFileTask(serverId, 'FILE_SAVE', {
        root: file.root, path: file.entry.path, content: file.draft, revision: file.revision,
      }, controller.signal, taskStatus => { if (!controller.signal.aborted) update(file.id, { taskStatus }); });
      if (controller.signal.aborted) return;
      update(file.id, { content: file.draft, revision: data.revision });
      onSaved(file);
    } catch (error) {
      if (controller.signal.aborted) return;
      const code = error instanceof FileTaskError ? error.code : '';
      update(file.id, {
        saveBlocked: ['FILE_CHANGED', 'FILE_WRITE_OUTCOME_UNKNOWN', 'FILE_PARTIAL_FAILURE'].includes(code),
        error: code === 'FILE_CHANGED' ? 'Tệp đã thay đổi trên VPS. Hãy sao chép bản đang sửa trước khi đóng tab và mở lại tệp.' : failure(error),
      });
    } finally {
      if (requests.current.get(file.id) === controller) {
        requests.current.delete(file.id);
        update(file.id, { pending: undefined });
      }
    }
  }

  return {
    files, active: files.find(file => file.id === activeId), discardId, activate, open, close, save,
    change: (id: string, draft: string) => update(id, { draft }),
    cancelDiscard: () => setDiscard(null),
  };
}
