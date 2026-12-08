import { isAxiosError } from 'axios';
import { getApiErrorMessage, api } from './api';
import type { ApiSuccess, TaskStatus } from '../types/api';

export type FileRoot = { id: string; mode: 'READ_ONLY' | 'READ_WRITE' };
export type FileEntry = {
  name: string; path: string; type: 'file' | 'directory' | 'symlink' | 'special'; size: number;
  modifiedAt: string; mode: string; owner: string | null; group: string | null; hidden: boolean; readable: boolean; writable: boolean;
};
export type FileList = { entries: FileEntry[]; total: number; directory: FileEntry };
export type FilePreview = { entry: FileEntry; content: string };
type Location = { root: string; path: string };
type Requests = {
  FILE_ROOTS: Record<string, never>;
  FILE_LIST: Location & { page: number; limit: number; search?: string; hidden?: boolean; sort?: 'asc' | 'desc' };
  FILE_STAT: Location;
  FILE_READ: Location;
  DIRECTORY_CREATE: Location & { name: string };
  FILE_CREATE: Location & { name: string; content: string };
};
type Results = {
  FILE_ROOTS: { roots: FileRoot[] }; FILE_LIST: FileList; FILE_STAT: { entry: FileEntry }; FILE_READ: FilePreview;
  DIRECTORY_CREATE: { entry: FileEntry }; FILE_CREATE: { entry: FileEntry };
};
type FileTask<A extends keyof Requests> = { id: string; status: TaskStatus; error_message: string | null; result: Results[A] | null };

const taskMessages: Record<string, string> = {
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
  onStatus?: (status: TaskStatus) => void): Promise<Results[A]> {
  const path = `/servers/${serverId}/files/tasks`;
  const isWrite = action === 'FILE_CREATE' || action === 'DIRECTORY_CREATE';
  const deadline = Date.now() + 660_000;
  let queued = false;
  try {
    let { data: { data: task } } = await api.post<ApiSuccess<FileTask<A>>>(path, { action, input, requestId: crypto.randomUUID() }, { signal });
    queued = true;
    if (task.status === 'SUCCESS' && !task.result) {
      ({ data: { data: task } } = await api.get<ApiSuccess<FileTask<A>>>(`${path}/${task.id}`, { signal }));
    }
    let wait = 1500;
    while (task.status === 'PENDING' || task.status === 'RUNNING') {
      onStatus?.(task.status);
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error(isWrite ? taskMessages.FILE_WRITE_OUTCOME_UNKNOWN : 'Hết thời gian chờ Agent phản hồi.');
      await delay(Math.min(wait, remaining), signal);
      if (Date.now() >= deadline) continue;
      ({ data: { data: task } } = await api.get<ApiSuccess<FileTask<A>>>(`${path}/${task.id}`, { signal }));
      wait = Math.min(30_000, Math.round(wait * 1.55));
    }
    if (task.status !== 'SUCCESS' || !task.result) {
      throw new Error(taskMessages[task.error_message ?? ''] ?? `Thao tác tệp chưa hoàn tất (${task.status}).`);
    }
    return task.result;
  } catch (error) {
    if (signal.aborted) throw error;
    if (!isAxiosError(error)) throw error;
    if (isWrite && (queued || !error.response || error.response.status >= 500)) throw new Error(taskMessages.FILE_WRITE_OUTCOME_UNKNOWN);
    throw new Error(getApiErrorMessage(error, 'Không thể hoàn tất thao tác tệp.'));
  }
}
