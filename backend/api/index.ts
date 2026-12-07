import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApplication } from '../src/bootstrap/application';

let bootstrap: ReturnType<typeof createApplication> | undefined;

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  try {
    // A Node adapter can forward the rewrite destination as the request URL.
    if (request.url?.split('?')[0] === '/api/index') {
      const url = new URL(request.url, 'http://localhost');
      const path = url.searchParams.get('__hacore_path');
      if (path && /^(?:[\w.-]+\/)*[\w.-]+\/?$/.test(path) &&
        !path.split('/').some((segment) => segment === '.' || segment === '..')) {
        url.searchParams.delete('__hacore_path');
        request.url = `/api/${path}${url.search}`;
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
