// Vercel serverless entry for the flight API. Same handler as `node server/index.mjs` and the Vite dev plugin.
import { createDefaultApi } from '../../server/create-default.mjs';
let api;
export default function handler(req, res) { api ??= createDefaultApi(); return api.handle(req, res); }
