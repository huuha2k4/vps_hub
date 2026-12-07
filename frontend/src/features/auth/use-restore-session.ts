import { useQuery } from '@tanstack/react-query';
import axios from 'axios';
import { refreshSession } from '../../services/api';

export function useRestoreSession() {
  return useQuery({
    queryKey: ['auth', 'session'],
    queryFn: async () => {
      try {
        return (await refreshSession()).user;
      } catch (error) {
        if (axios.isAxiosError(error) && error.response?.status === 401) return null;
        throw error;
      }
    },
    staleTime: Infinity,
    retry: false,
  });
}
