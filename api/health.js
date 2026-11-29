// GET /api/health — what the server is configured with (never reveals keys).
import { json, defaultProvider } from './_lib.js';
import { PROVIDERS } from '../src/core/providers.js';

export function GET() {
  const serverKeys = Object.fromEntries(Object.entries(PROVIDERS).map(([id, p]) => [id, Boolean(process.env[p.env])]));
  return json(200, {
    ok: true,
    defaultProvider: defaultProvider(),
    serverKeys,
    hasKey: serverKeys[defaultProvider()],
    accessCodeRequired: Boolean(process.env.ACCESS_CODE),
    mock: process.env.MOCK_AI === '1',
  });
}
