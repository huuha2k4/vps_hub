import axios from 'axios';
import { apiBaseUrl } from '../lib/env';
import type { Account, ApiFailure, ApiSuccess, ResultOk, SessionInfo, TokenResponse } from '../types/api';

const csrf = { 'X-CSRF-Protection': '1' };
const options = { baseURL: apiBaseUrl, allowAbsoluteUrls: false, withCredentials: true, timeout: 10_000 };
const publicApi = axios.create(options);
export const api = axios.create(options);
let accessToken: string | undefined;
let inFlight: Promise<TokenResponse> | undefined;

async function withCookieLock<T>(action: () => Promise<T>): Promise<T> {
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request('vpshub-refresh-cookie:' + apiBaseUrl, () => action())
    : action();
}

export function clearAccessToken() {
  accessToken = undefined;
}

export function refreshSession() {
  inFlight ??= withCookieLock(async () => {
    try {
      const { data } = await publicApi.post<ApiSuccess<TokenResponse>>('/auth/refresh', undefined, { headers: csrf });
      accessToken = data.data.accessToken;
      return data.data;
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 401) clearAccessToken();
      throw error;
    }
  }).finally(() => { inFlight = undefined; });
  return inFlight;
}

export function loginSession(identifier: string, password: string) {
  return withCookieLock(async () => {
    const { data } = await publicApi.post<ApiSuccess<TokenResponse>>('/auth/login', { identifier, password }, { headers: csrf });
    accessToken = data.data.accessToken;
    return data.data;
  });
}

export type RegisterPayload = {
  username: string;
  email: string;
  fullName: string;
  password: string;
  confirmPassword: string;
};

export async function registerAccount(payload: RegisterPayload) {
  const { data } = await publicApi.post<ApiSuccess<TokenResponse['user']>>('/auth/register', payload);
  return data.data;
}

export function getApiErrorMessage(error: unknown, fallback = 'Đã xảy ra lỗi. Vui lòng thử lại.'): string {
  if (axios.isAxiosError<ApiFailure>(error)) {
    const msg = error.response?.data?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg;
    if (error.response?.status === 429) return 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.';
    if (!error.response) return 'Không thể kết nối đến máy chủ. Vui lòng kiểm tra lại mạng.';
  }
  return fallback;
}

export function logoutSession() {
  return withCookieLock(async () => {
    await publicApi.post('/auth/logout', undefined, { headers: csrf });
    clearAccessToken();
  });
}

export function logoutAllSessions() {
  return withCookieLock(async () => {
    const { data } = await api.post<ApiSuccess<ResultOk>>('/auth/logout-all', undefined, { headers: csrf });
    clearAccessToken();
    return data.data;
  });
}

export async function fetchCurrentUser() {
  const { data } = await api.get<ApiSuccess<Account>>('/users/me');
  return data.data;
}

export type UpdateProfilePayload = {
  fullName?: string;
  avatarUrl?: string | null;
};

export async function updateProfile(payload: UpdateProfilePayload) {
  const { data } = await api.patch<ApiSuccess<Account>>('/users/me', payload);
  return data.data;
}

export type ChangePasswordPayload = {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
};

export async function changePassword(payload: ChangePasswordPayload) {
  const { data } = await api.patch<ApiSuccess<ResultOk>>('/users/me/password', payload);
  clearAccessToken();
  return data.data;
}

export async function fetchSessions() {
  const { data } = await api.get<ApiSuccess<SessionInfo[]>>('/auth/sessions');
  return data.data;
}

export async function revokeSession(id: string) {
  const { data } = await api.delete<ApiSuccess<ResultOk>>(`/auth/sessions/${id}`);
  return data.data;
}

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.set('Authorization', `Bearer ${accessToken}`);
  return config;
});

api.interceptors.response.use(undefined, async (error: unknown) => {
  if (!axios.isAxiosError<ApiFailure>(error) || !error.config || error.response?.status !== 401) throw error;
  const code = error.response.data?.error?.code;
  if (!['UNAUTHORIZED', 'INVALID_ACCESS_TOKEN'].includes(code ?? '')) throw error;
  const original = error.config;
  const attempted = original.headers.get('Authorization');
  if (!accessToken || attempted === `Bearer ${accessToken}`) await refreshSession();
  // Retry once through the unwrapped client to prevent an interceptor loop.
  return publicApi.request({ ...original, headers: { ...original.headers.toJSON(), Authorization: `Bearer ${accessToken}` } });
});
