import { QueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';

export function clearAccountQueries(client: QueryClient) {
  client.removeQueries({ predicate: ({ queryKey }) => !(queryKey[0] === 'auth' && queryKey[1] === 'session') });
}

function isBadRequest(error: unknown) {
  return isAxiosError(error) && error.response?.status === 400;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => failureCount < 3 && !isBadRequest(error),
      refetchOnReconnect: (query) => !isBadRequest(query.state.error),
      refetchOnWindowFocus: (query) => !isBadRequest(query.state.error),
    },
  },
});
