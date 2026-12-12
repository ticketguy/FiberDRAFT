import { getHttpErrorStatus, runDesignGenerate } from '../../server/aiHandlers.ts';

interface ApiRequest {
  method?: string;
  body?: unknown;
}

interface ApiResponse {
  status(code: number): ApiResponse;
  json(payload: unknown): void;
}

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed. Use POST.' });
    return;
  }
  try {
    const parsedBody =
      typeof req.body === 'string' ? JSON.parse(req.body) : (req.body as Record<string, unknown>);
    const result = await runDesignGenerate(parsedBody);
    res.status(200).json(result);
  } catch (err) {
    const customStatus =
      err && typeof err === 'object' && 'statusCode' in err
        ? Number((err as { statusCode?: number }).statusCode)
        : undefined;
    const fallback = getHttpErrorStatus(err);
    res.status(customStatus || fallback.status).json({ error: fallback.error });
  }
}
