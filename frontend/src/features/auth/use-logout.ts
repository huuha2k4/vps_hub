import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { logoutSession } from '../../services/api';
import { clearAccountQueries } from '../../app/query-client';

export function useLogout() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  return useMutation({
    mutationFn: logoutSession,
    onSettled: () => {
      queryClient.setQueryData(['auth', 'session'], null);
      clearAccountQueries(queryClient);
      navigate('/login', { replace: true });
    },
  });
}
