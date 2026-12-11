import { defineConfig } from 'vite';
import { createDefaultApi } from './server/create-default.mjs';

// Mounts the flight API (server/flight-api.mjs) on the dev and preview servers: no separate process needed.
function flightApiPlugin() {
  let flights = null;
  const mount = (server) => {
    flights ??= createDefaultApi();
    server.middlewares.use((req, res, next) => {
      if ((req.url || '').startsWith('/api/flights')) return flights.handle(req, res);
      next();
    });
  };
  return { name: 'sky-game-flight-api', configureServer: mount, configurePreviewServer: mount };
}

export default defineConfig({ server: { port: 5173, open: false }, plugins: [flightApiPlugin()] });
