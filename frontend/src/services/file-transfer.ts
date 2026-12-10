import { sha256 } from '@noble/hashes/sha2.js';
import { api, getApiErrorMessage } from './api';
import { cancelQueuedArchive, FileTaskError, runFileTask } from './file-manager';
import type { ApiSuccess, TaskStatus } from '../types/api';

export type TransferFile = { file: File | null; relative: string };
export type TransferLocation = { root: string; path: string };
export type ConflictPolicy = 'skip' | 'keep' | 'overwrite';
type Job = { id: string; status: TaskStatus; error_message: string | null; result?: { url?: string; filename?: string; size: number; skipped?: boolean } };
export type UploadSession = { id: string; partSize: number; completed: Set<number>; taskId?: string };
export type TransferStage = 'PREPARING' | 'TRANSFERRING' | 'PROCESSING' | 'VERIFYING';
const maxFile = 1024 ** 3;
const baseURL = (serverId: string) => '/servers/' + serverId + '/files';

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

async function watchTask(serverId: string, id: string, signal: AbortSignal, onStatus: (status: TaskStatus) => void) {
  let wait = 1000;
  const deadline = Date.now() + 26 * 60_000;
  while (Date.now() <= deadline) {
    const { data: { data: task } } = await api.get<ApiSuccess<Job>>(baseURL(serverId) + '/tasks/' + id, { signal });
    onStatus(task.status);
    if (task.status === 'SUCCESS' && task.result) return task.result;
    if (task.status !== 'PENDING' && task.status !== 'RUNNING') {
      throw new FileTaskError(task.status === 'CANCELLED' ? 'FILE_TASK_CANCELLED' : task.error_message ?? 'FILE_WRITE_OUTCOME_UNKNOWN');
    }
    await pause(wait, signal);
    wait = Math.min(10000, Math.round(wait * 1.3));
  }
  throw new FileTaskError('FILE_WRITE_OUTCOME_UNKNOWN');
}

async function checksum(file: File, signal: AbortSignal) {
  const hash = sha256.create();
  const block = 1024 * 1024;
  for (let start = 0; start < file.size; start += block) {
    signal.throwIfAborted();
    hash.update(new Uint8Array(await file.slice(start, start + block).arrayBuffer()));
  }
  return Array.from(hash.digest(), byte => byte.toString(16).padStart(2, '0')).join('');
}

function uploadPart(url: string, file: Blob, signal: AbortSignal, progress: (size: number) => void) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const request = new XMLHttpRequest();
    const cancel = () => request.abort();
    const close = () => signal.removeEventListener('abort', cancel);
    request.open('PUT', url);
    request.setRequestHeader('Content-Type', 'application/octet-stream');
    request.timeout = 5 * 60_000;
    request.upload.onprogress = event => progress(event.loaded);
    request.onerror = request.ontimeout = () => { close(); reject(new Error('Truyền dữ liệu lên R2 bị gián đoạn.')); };
    request.onabort = () => { close(); reject(signal.reason); };
    request.onload = () => {
      close();
      if (request.status >= 200 && request.status < 300 && request.getResponseHeader('etag')) resolve();
      else reject(new Error('R2 từ chối phần tải lên hoặc thiếu ETag. HTTP ' + request.status));
    };
    signal.addEventListener('abort', cancel, { once: true });
    request.send(file);
  });
}

export async function ensureDirectory(server: string, root: string, path: string, signal: AbortSignal) {
  const index = path.lastIndexOf('/');
  const parent = index < 0 ? '' : path.slice(0, index);
  const name = path.slice(index + 1);
  try {
    await runFileTask(server, 'DIRECTORY_CREATE', { root, path: parent, name }, signal);
  } catch (error) {
    if (!(error instanceof FileTaskError) || error.code !== 'FILE_ALREADY_EXISTS') throw error;
    const { entry } = await runFileTask(server, 'FILE_STAT', { root, path }, signal);
    if (entry.type !== 'directory') throw error;
  }
}

export async function uploadFile(server: string, root: string, path: string, file: File, conflict: ConflictPolicy,
  signal: AbortSignal, onStage: (stage: TransferStage, sent: number) => void, setSession: (session: UploadSession) => void, current?: UploadSession) {
  if (file.size > maxFile) throw new Error('Mỗi tệp tải lên tối đa 1 GiB.');
  const base = baseURL(server) + '/uploads';
  let session = current;
  try {
    if (!session) {
      onStage('PREPARING', 0);
      const digest = await checksum(file, signal);
      const { data: { data } } = await api.post<ApiSuccess<{ id: string; partSize: number }>>(base,
        { root, path, size: file.size, checksum: digest, conflict }, { signal });
      session = { ...data, completed: new Set() };
      setSession(session);
    }
    const count = Math.ceil(file.size / session.partSize);
    for (let part = 1; part <= count; part++) {
      const offset = (part - 1) * session.partSize;
      const chunk = file.slice(offset, offset + session.partSize);
      if (!session.completed.has(part)) {
        const { data: { data } } = await api.get<ApiSuccess<{ url: string }>>(base + '/' + session.id + '/parts/' + part, { signal });
        await uploadPart(data.url, chunk, signal, bytes => onStage('TRANSFERRING', offset + bytes));
        session.completed.add(part);
      }
      onStage('TRANSFERRING', Math.min(file.size, offset + chunk.size));
    }
    onStage('VERIFYING', file.size);
    if (!session.taskId) {
      const { data: { data } } = await api.post<ApiSuccess<{ id: string }>>(base + '/' + session.id + '/complete', {}, { signal });
      session.taskId = data.id;
    }
    onStage('PROCESSING', file.size);
    return await watchTask(server, session.taskId, signal, () => {});
  } catch (error) {
    if (signal.aborted || error instanceof FileTaskError) throw error;
    throw new Error(getApiErrorMessage(error, error instanceof Error ? error.message : 'Không thể tải tệp lên.'));
  }
}

export async function cancelUpload(server: string, session: UploadSession) {
  if (session.taskId) return cancelQueuedArchive(server, session.taskId);
  await api.delete(baseURL(server) + '/uploads/' + session.id);
  return undefined;
}

export async function downloadFiles(server: string, root: string, paths: string[], singleFile: boolean,
  signal: AbortSignal, queued: (id: string) => void, status: (status: TaskStatus) => void) {
  try {
    const { data: { data } } = await api.post<ApiSuccess<{ id: string }>>(baseURL(server) + '/downloads', {
      requestId: crypto.randomUUID(), input: singleFile ? { root, path: paths[0] } : { root, paths },
    }, { signal });
    queued(data.id);
    return await watchTask(server, data.id, signal, status);
  } catch (error) {
    if (signal.aborted || error instanceof FileTaskError) throw error;
    throw new Error(getApiErrorMessage(error, 'Không thể chuẩn bị tệp tải xuống.'));
  }
}

// Obtain entries before the drag event ends. The directory reader delivers batches.
export async function droppedFiles(transfer: DataTransfer): Promise<TransferFile[]> {
  const entries = [...transfer.items].filter(item => item.kind === 'file').map(item => item.webkitGetAsEntry());
  const files = [...transfer.files];
  if (!entries.length || entries.some(entry => !entry)) return files.map(file => ({ file, relative: file.name }));
  const result: TransferFile[] = [];
  let visited = 0;
  async function visit(entry: FileSystemEntry, parent: string) {
    if (++visited > 1000) throw new Error('Tối đa 1.000 mục trong một lượt tải lên.');
    const relative = parent ? parent + '/' + entry.name : entry.name;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      result.push({ file, relative });
    } else if (entry.isDirectory) {
      result.push({ file: null, relative });
      const reader = (entry as FileSystemDirectoryEntry).createReader();
      while (true) {
        const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
        if (!batch.length) return;
        for (const child of batch) await visit(child, relative);
      }
    }
  }
  for (const entry of entries) await visit(entry!, '');
  return result;
}

type BrowserDirectory = { name: string; kind: 'directory'; values: () => AsyncIterable<BrowserDirectory | BrowserFile> };
type BrowserFile = { name: string; kind: 'file'; getFile: () => Promise<File> };

export async function pickDirectory(): Promise<TransferFile[] | null> {
  const chooser = (window as Window & { showDirectoryPicker?: () => Promise<BrowserDirectory> }).showDirectoryPicker;
  if (!chooser) return null;
  const root = await chooser.call(window);
  const result: TransferFile[] = [];
  async function visit(entry: BrowserDirectory | BrowserFile, parent: string) {
    if (result.length >= 1000) throw new Error('Tối đa 1.000 mục trong một lượt tải lên.');
    const relative = parent ? parent + '/' + entry.name : entry.name;
    if (entry.kind === 'file') result.push({ file: await entry.getFile(), relative });
    else {
      result.push({ file: null, relative });
      for await (const child of entry.values()) await visit(child, relative);
    }
  }
  await visit(root, '');
  return result;
}
