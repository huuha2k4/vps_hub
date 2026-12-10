import { isAxiosError } from 'axios';
import type { ApiSuccess, TaskStatus } from '../types/api';
import { api, getApiErrorMessage } from './api';

export const dockerKinds = ['containers', 'images', 'volumes', 'networks', 'compose'] as const;
export type DockerProgress = { step: string; status: string; elapsedMs: number };
export type DockerKind = typeof dockerKinds[number];
export type DockerInput = {
  operation: string; kind?: DockerKind; id?: string; ids?: string[]; name?: string; image?: string; network?: string;
  search?: string; state?: string; sort?: 'asc' | 'desc'; page?: number; limit?: number;
  tail?: 100 | 500 | 1000; since?: string; confirm?: boolean; config?: Record<string, unknown>;
};
export type DockerItem = {
  id: string; name?: string; State?: string; Status?: string; Image?: string; Size?: number;
  Driver?: string; Scope?: string; containers?: number | string[]; services?: { id: string; name: string; state: string }[];
  ok?: boolean; errorCode?: string; size?: number;
  Ports?: { IP?:string; PublicPort?:number; PrivatePort:number; Type:string }[];
};
export type DockerResult = {
  status?: 'running' | 'stopped' | 'not-installed' | 'permission-denied' | 'incompatible';
  engine?: { Version: string; ApiVersion: string }; composeVersion?: string; socket?: string; systemdStatus?: string;
  info?: Record<string, string | number>; volumes?: number; networks?: number;
  items?: DockerItem[]; total?: number; page?: number; limit?: number;
  usage?: Record<string, number>; lines?: string[]; cursor?: string; truncated?: boolean; layers?: Record<string, string>;
  project?:string; projectState?:string; serviceNames?:string[];
};
type Task = { id: string; status: TaskStatus; result: DockerResult | null; error_message: string | null; progress?: DockerProgress[] };

const messages: Record<string, string> = {
  DOCKER_INVALID: 'Cấu hình Docker không hợp lệ.',
  DOCKER_FORBIDDEN: 'Thao tác bị chặn bởi quyền Linux hoặc chính sách bảo vệ Docker của Agent.',
  DOCKER_NOT_FOUND: 'Không tìm thấy tài nguyên Docker.',
  DOCKER_CONFLICT: 'Tài nguyên đang được sử dụng, trùng tên hoặc port đã bị chiếm.',
  DOCKER_UNAVAILABLE: 'Docker daemon không thể hoàn tất yêu cầu.',
  DOCKER_COMPOSE_FAILED: 'Docker Compose báo lỗi khi thực thi. Kiểm tra trạng thái project trước khi gửi lại.',
  DOCKER_BUILD_FAILED: 'Docker báo lỗi khi build image. Kiểm tra Dockerfile và thư mục build.',
  DOCKER_INCOMPATIBLE: 'Phiên bản Docker Engine API chưa được hỗ trợ.',
  DOCKER_LIMIT: 'Thao tác vượt giới hạn dữ liệu hoặc số tài nguyên.',
  DOCKER_OUTCOME_UNKNOWN: 'Chưa rõ thay đổi đã hoàn tất hay chưa. Kiểm tra trạng thái thực tế trước khi gửi lại.',
  FILE_TASK_CANCELLED: 'Đã hủy tác vụ.',
  TASK_TIMEOUT: 'Tác vụ đã hết thời gian xử lý.',
};
export const dockerError = (error: unknown) => error instanceof DockerTaskError ? error.message :
  getApiErrorMessage(error, 'Không thể hoàn tất thao tác Docker.');
class DockerTaskError extends Error {
  constructor(code: string) { super(messages[code] ?? 'Agent chưa hoàn tất tác vụ Docker.'); }
}
const taskPath = (server: string) => `/servers/${server}/docker/tasks`;
const delay = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  signal.throwIfAborted();
  const abort = () => { window.clearTimeout(timer); reject(signal.reason); };
  const timer = window.setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
  signal.addEventListener('abort', abort, { once: true });
});

export async function runDockerTask(server: string, input: DockerInput, signal: AbortSignal, onQueued: (id: string) => void,
  onProgress?: (value: DockerProgress[]) => void) {
  const path = taskPath(server);
  const read = ['overview', 'list', 'inspect', 'logs', 'stats', 'disk', 'cleanup-preview', 'daemon-logs','compose-validate','compose-status'].includes(input.operation);
  let submitted = false;
  try {
    const response = await api.post<ApiSuccess<Task>>(path, { input, requestId: crypto.randomUUID() }, { signal });
    submitted = true;
    let task = response.data.data;
    onQueued(task.id);
    const deadline = Date.now() + 930_000;
    let interval = 850;
    while (task.status === 'PENDING' || task.status === 'RUNNING') {
      if (Date.now() > deadline) throw new DockerTaskError(read ? 'TASK_TIMEOUT' : 'DOCKER_OUTCOME_UNKNOWN');
      await delay(interval, signal);
      interval = Math.min(3000, interval + 350);
      const response = await api.get<ApiSuccess<Task>>(`${path}/${task.id}`, { signal });
      task = response.data.data;
      if (task.progress) onProgress?.(task.progress);
    }
    if (task.status === 'SUCCESS' && task.result) return task.result;
    throw new DockerTaskError(task.error_message ?? (read ? 'DOCKER_UNAVAILABLE' : 'DOCKER_OUTCOME_UNKNOWN'));
  } catch (error) {
    if (!read && !signal.aborted && isAxiosError(error) && (submitted || !error.response || error.response.status >= 500)) {
      throw new DockerTaskError('DOCKER_OUTCOME_UNKNOWN');
    }
    throw error;
  }
}
export const cancelDockerTask = (server: string, id: string) => api.delete(`${taskPath(server)}/${id}`);
