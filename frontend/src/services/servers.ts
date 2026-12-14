import type {
  AgentAction,
  AgentInfo,
  AgentTask,
  ApiSuccess,
  CreateServerResponse,
  EnrollmentInfo,
  PageResult,
  ResultOk,
  ServerItem,
  ServerMetrics,
  ServerSnapshots,
} from '../types/api';
import { api } from './api';

export async function getAgentInstaller(signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<{ installerUrl?: string }>>('/agent/version', { signal });
  return data.data;
}

export type ServerCreateInput = {
  name: string;
  description?: string;
  provider?: string;
};

export type ServerPatchInput = {
  name?: string;
  description?: string;
  provider?: string;
};

export async function listServers(page = 1, limit = 20, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<PageResult<ServerItem>>>('/servers', {
    params: { page, limit }, signal,
  });
  return data.data;
}

export async function createServer(input: ServerCreateInput) {
  const { data } = await api.post<ApiSuccess<CreateServerResponse>>('/servers', input);
  return data.data;
}

export async function getServer(id: string, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<ServerItem>>(`/servers/${id}`, { signal });
  return data.data;
}

export async function updateServer(id: string, input: ServerPatchInput) {
  const { data } = await api.patch<ApiSuccess<ServerItem>>(`/servers/${id}`, input);
  return data.data;
}

export async function disableServer(id: string) {
  const { data } = await api.delete<ApiSuccess<ResultOk>>(`/servers/${id}`);
  return data.data;
}

export async function deleteServer(id: string) {
  const { data } = await api.delete<ApiSuccess<ResultOk>>(`/servers/${id}/permanent`);
  return data.data;
}

export async function renewRegistrationToken(id: string) {
  const { data } = await api.post<ApiSuccess<EnrollmentInfo>>(`/servers/${id}/registration-token`);
  return data.data;
}

export async function getServerAgent(id: string, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<AgentInfo | null>>(`/servers/${id}/agent`, { signal });
  return data.data;
}

export async function revokeServerAgent(id: string) {
  const { data } = await api.post<ApiSuccess<ResultOk>>(`/servers/${id}/agent/revoke`);
  return data.data;
}

export async function getServerMetrics(id: string, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<ServerMetrics | null>>(`/servers/${id}/metrics`, { signal });
  return data.data;
}

export async function refreshServerAction(id: string, action: AgentAction, signal?: AbortSignal) {
  const { data } = await api.post<ApiSuccess<AgentTask<AgentAction>>>(`/servers/${id}/refresh`, { action }, { signal });
  return data.data;
}

export async function listServerTasks(id: string, page = 1, limit = 20) {
  const { data } = await api.get<ApiSuccess<PageResult<AgentTask>>>(`/servers/${id}/tasks`, {
    params: { page, limit },
  });
  return data.data;
}

export async function getServerTask(id: string, taskId: string, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<AgentTask<AgentAction>>>(`/servers/${id}/tasks/${taskId}`, { signal });
  return data.data;
}

export async function getServerSnapshots(id: string, signal?: AbortSignal) {
  const { data } = await api.get<ApiSuccess<ServerSnapshots>>(`/servers/${id}/snapshots`, { signal });
  return data.data;
}
