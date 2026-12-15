import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from './app.ts';

const app = createApiApp({ mountRootApi: true });

export default function handler(
  req: IncomingMessage & { url?: string },
  res: ServerResponse
) {
  if (req.url) {
    const parsed = new URL(req.url, 'http://localhost');
    const pathParam = parsed.searchParams.get('__path');
    if (pathParam !== null) {
      parsed.searchParams.delete('__path');
      const cleaned = pathParam.replace(/^\/+/, '');
      const qs = parsed.searchParams.toString();
      req.url = `/api/${cleaned}${qs ? `?${qs}` : ''}`;
    }
  }
  return app(req as never, res as never);
}
