import { DEFAULT_MODEL } from '../server/aiHandlers.ts';

interface ApiRequest {
  method?: string;
}

interface ApiResponse {
  status(code: number): ApiResponse;
  json(payload: unknown): void;
}

export default function handler(_req: ApiRequest, res: ApiResponse) {
  res.status(200).json({ ok: true, model: DEFAULT_MODEL, runtime: 'vercel-serverless' });
}
