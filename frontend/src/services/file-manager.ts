import { isAxiosError } from 'axios';
import { getApiErrorMessage, api } from './api';
import type { ApiSuccess, TaskStatus } from '../types/api';

export type FileRoot = { id: string; mode: 'READ_ONLY' | 'READ_WRITE' };
export type FileEntry = {
  name: string; path: string; type: 'file' | 'directory' | 'symlink' | 'special'; size: number;
  modifiedAt: string; mode: string; owner: string | null; group: string | null; hidden: boolean; readable: boolean; writable: boolean;
  actions?: { edit: boolean; copy: boolean; change: boolean; destination: boolean };
};
export type FileList = { entries: FileEntry[]; total: number; directory: FileEntry };
export type FilePreview = { entry: FileEntry; content: string };
export type FileEdit = FilePreview & { revision: string };
export type FileTransfer = 'FILE_RENAME' | 'FILE_COPY' | 'FILE_MOVE' | 'FILE_DUPLICATE';
export type ArchiveFormat = 'zip' | 'tar' | 'tar.gz' | 'tgz';
type Location = { root: string; path: string };
type Requests = {
  FILE_ROOTS: Record<string, never>;
  FILE_LIST: Location & { page: number; limit: number; search?: string; hidden?: boolean; sort?: 'asc' | 'desc' };
  FILE_STAT: Location;
  FILE_READ: Location;
  DIRECTORY_CREATE: Location & { name: string };
  FILE_CREATE: Location & { name: string; content: string };
  FILE_EDIT: Location;
  FILE_SAVE: Location & { content: string; revision: string };
  FILE_RENAME: Location & { destination: string };
  FILE_COPY: Location & { destination: string };
  FILE_MOVE: Location & { destination: string };
  FILE_DUPLICATE: Location & { destination: string };
  FILE_DELETE: { root: string; paths: string[] };
  FILE_ARCHIVE_CREATE: { root: string; paths: string[]; destination: string; format: ArchiveFormat };
  FILE_ARCHIVE_EXTRACT: Location & { destination: string };
};
type Results = {
  FILE_ROOTS: { roots: FileRoot[] }; FILE_LIST: FileList; FILE_STAT: { entry: FileEntry }; FILE_READ: FilePreview;
  DIRECTORY_CREATE: { entry: FileEntry }; FILE_CREATE: { entry: FileEntry };
  FILE_EDIT: FileEdit; FILE_SAVE: { revision: string };
  FILE_RENAME: { count: number }; FILE_COPY: { count: number }; FILE_MOVE: { count: number };
  FILE_DUPLICATE: { count: number }; FILE_DELETE: { count: number };
  FILE_ARCHIVE_CREATE: { count: number }; FILE_ARCHIVE_EXTRACT: { count: number };
};
type FileTask<A extends keyof Requests> = { id: string; status: TaskStatus; error_message: string | null; result: Results[A] | null };
export class FileTaskError extends Error {
  constructor(public readonly code: string) { super(taskMessages[code] ?? 'Thao tác tệp chưa hoàn tất.'); }
}

const taskMessages: Record<string, string> = {
  FILE_PARTIAL_FAILURE: 'Một số mục đã bị xóa trước khi gặp lỗi. Kiểm tra thư mục trước khi thực hiện tiếp.',
  FILE_INVALID_ARCHIVE: 'Archive không hợp lệ hoặc chứa mục không được hỗ trợ.',
  FILE_NO_SPACE: 'VPS không đủ dung lượng trống để hoàn tất archive.',
  FILE_TASK_CANCELLED: 'Đã hủy tác vụ.',
  FILE_CHECKSUM_MISMATCH: 'Kích thước hoặc SHA-256 của tệp không khớp.',
  FILE_STORAGE_UNAVAILABLE: 'Agent chưa kết nối được với kho truyền tệp.',
  FILE_OPERATION_LIMIT: 'Thao tác vượt giới hạn dung lượng hoặc số mục. Hãy chia nhỏ thao tác.',
  FILE_FORBIDDEN: 'Agent không có quyền truy cập đường dẫn này. Kiểm tra quyền Linux và chế độ workspace qua SSH.',
  FILE_INVALID_PATH: 'Đường dẫn hoặc tên không hợp lệ.', FILE_NOT_FOUND: 'Tệp hoặc thư mục không còn tồn tại.',
  FILE_ALREADY_EXISTS: 'Tên này đã tồn tại. Chọn tên khác.', FILE_NOT_DIRECTORY: 'Đường dẫn không phải thư mục.',
  FILE_UNSUPPORTED_TYPE: 'Không thể mở symlink hoặc tệp đặc biệt.', FILE_TOO_LARGE: 'Tệp vượt giới hạn xem trước.',
  FILE_BINARY: 'Tệp nhị phân hoặc mã hóa không phải UTF-8.', FILE_CHANGED: 'Tệp vừa thay đổi. Hãy làm mới thư mục.',
  FILE_DIRECTORY_TOO_LARGE: 'Thư mục vượt giới hạn 12.000 mục. Hãy mở một thư mục con theo đường dẫn.',
  FILE_UNAVAILABLE: 'Agent không thể truy cập filesystem. Kiểm tra cấu hình workspace và hỗ trợ của hệ điều hành.',
  FILE_INPUT_UNAVAILABLE: 'Yêu cầu đã hết hạn hoặc kho tạm gián đoạn.', TASK_QUEUE_EXPIRED: 'Yêu cầu hết hạn trong hàng đợi.',
  TASK_TIMEOUT: 'Agent đã hết thời gian xử lý.', FILE_WRITE_OUTCOME_UNKNOWN: 'Chưa rõ thao tác ghi đã hoàn tất hay chưa. Hãy làm mới thư mục trước khi thử lại.',
};

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const cancel = () => { window.clearTimeout(timer); reject(signal.reason); };
    const timer = window.setTimeout(() => { signal.removeEventListener('abort', cancel); resolve(); }, ms);
    signal.addEventListener('abort', cancel, { once: true });
  });
}

export async function runFileTask<A extends keyof Requests>(serverId: string, action: A, input: Requests[A], signal: AbortSignal,
  onStatus?: (status: TaskStatus) => void, onQueued?: (id: string) => void): Promise<Results[A]> {
  const path = `/servers/${serverId}/files/tasks`;
  const isWrite = !(['FILE_ROOTS', 'FILE_LIST', 'FILE_STAT', 'FILE_READ', 'FILE_EDIT'] as const as readonly string[]).includes(action);
  const deadline = Date.now() + 660_000;
  let queued = false;
  try {
    let { data: { data: task } } = await api.post<ApiSuccess<FileTask<A>>>(path, { action, input, requestId: crypto.randomUUID() }, { signal });
    queued = true;
    onQueued?.(task.id);
    if (task.status === 'SUCCESS' && !task.result) {
      ({ data: { data: task } } = await api.get<ApiSuccess<FileTask<A>>>(`${path}/${task.id}`, { signal }));
    }
    let wait = 1500;
    while (task.status === 'PENDING' || task.status === 'RUNNING') {
      onStatus?.(task.status);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new FileTaskError(isWrite ? 'FILE_WRITE_OUTCOME_UNKNOWN' : 'TASK_TIMEOUT');
      await delay(Math.min(wait, remaining), signal);
      if (Date.now() >= deadline) continue;
      ({ data: { data: task } } = await api.get<ApiSuccess<FileTask<A>>>(`${path}/${task.id}`, { signal }));
      wait = Math.min(30_000, Math.round(wait * 1.55));
    }
    if (task.status !== 'SUCCESS' || !task.result) {
      throw new FileTaskError(task.status === 'CANCELLED' ? 'FILE_TASK_CANCELLED' : task.error_message ?? 'UNKNOWN_FILE_TASK');
    }
    return task.result;
  } catch (error) {
    if (signal.aborted) throw error;
    if (!isAxiosError(error)) throw error;
    if (isWrite && (queued || !error.response || error.response.status >= 500)) throw new FileTaskError('FILE_WRITE_OUTCOME_UNKNOWN');
    throw new Error(getApiErrorMessage(error, 'Không thể hoàn tất thao tác tệp.'));
  }
}

export async function cancelQueuedArchive(serverId: string, taskId: string) {
  try {
    const { data } = await api.delete<ApiSuccess<{ pending?: boolean }>>(`/servers/${serverId}/files/tasks/${taskId}`);
    return data.data;
  }
  catch (error) { throw new Error(getApiErrorMessage(error, 'Không thể hủy tác vụ nén.')); }
}
