import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApplication } from '../src/bootstrap/application';

// Leave time for the bounded cleanup batch, including a cold start.
export const config = { maxDuration: 45 };

let bootstrap: ReturnType<typeof createApplication> | undefined;

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  try {
    const requestUrl = request.url ?? '';
    const queryStart = requestUrl.indexOf('?');
    if (requestUrl.startsWith('/api/') && queryStart !== -1) {
      const query = new URLSearchParams(requestUrl.slice(queryStart + 1));
      const paths = query.getAll('__hacore_path');
      if (paths.length > 0) {
        // Vercel can forward either the original path or the rewrite destination.
        let pathname = requestUrl.slice(0, queryStart);
        const [path] = paths;
        if (pathname === '/api/index' && paths.length === 1 && path &&
          /^(?:[\w.-]+\/)*[\w.-]+\/?$/.test(path) &&
          !path.split('/').some((segment) => segment === '.' || segment === '..')) {
          pathname = `/api/${path}`;
        }

        query.delete('__hacore_path');
        const search = query.toString();
        request.url = search ? `${pathname}?${search}` : pathname;
      }
    }
    bootstrap ??= createApplication('vercel').catch((error: unknown) => {
      bootstrap = undefined;
      throw error;
    });
    const { server } = await bootstrap;
    server(request, response);
  } catch {
    console.error('VPSHub serverless initialization failed.');
    response.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'Dịch vụ tạm thời gián đoạn.' } }));
  }
}
