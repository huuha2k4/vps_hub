const configuredApi = import.meta.env.VITE_API_URL ?? (import.meta.env.DEV ? 'http://localhost:3002/api' : '/api');

if (!configuredApi.startsWith('/') && !/^https?:\/\//.test(configuredApi)) {
  throw new Error('Invalid VITE_API_URL');
}
if (configuredApi.startsWith('//')) throw new Error('Invalid VITE_API_URL');

export const apiBaseUrl = configuredApi.replace(/\/$/, '');
