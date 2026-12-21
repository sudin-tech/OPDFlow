import { createApp } from '../server/app.js';

// Single Vercel serverless function for the entire Express API.
// Do not add a second API function or a long-running server.
const app = createApp();

/**
 * Vercel may pass either the full path (`/api/health`) or a function-relative
 * path (`/health`) to a catch-all function. Normalize so the Express app always
 * sees `/api/...`; local development and tests already send `/api/...`.
 */
export default function handler(req, res) {
  if (typeof req.url === 'string' && req.url !== '/api' && !req.url.startsWith('/api/') && !req.url.startsWith('/api?')) {
    req.url = `/api${req.url.startsWith('/') ? '' : '/'}${req.url}`;
  }
  return app(req, res);
}
