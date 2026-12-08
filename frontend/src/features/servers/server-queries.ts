import { queryOptions } from '@tanstack/react-query';
import { monitoringQuery } from '../../services/monitoring';
import { getServer, getServerAgent } from '../../services/servers';

export const serverDetailsQuery = (id: string) => queryOptions({
  ...monitoringQuery, queryKey: ['server', id], queryFn: ({ signal }) => getServer(id, signal), enabled: Boolean(id),
});

export const serverAgentQuery = (id: string) => queryOptions({
  ...monitoringQuery, queryKey: ['server-agent', id], queryFn: ({ signal }) => getServerAgent(id, signal), enabled: Boolean(id),
});
