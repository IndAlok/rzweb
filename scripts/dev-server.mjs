// node scripts/dev-server.mjs <folder> <engine address> <digest of its manifest> starts the dev server for scripts/test-offline.py and prints its port.
import { createServer } from 'vite';

const [cacheDir, engine, digest] = process.argv.slice(2);
Object.assign(process.env, { VITE_WASM_BASE_URL: engine, VITE_RIZIN_MANIFEST_SHA256: digest });
// the launcher passes on requests, but no socket.
// it cannot tell the page to reload either, so the packages of workers have to be found before the first request.
const optimizeDeps = { entries: ['index.html', 'src/**/*.{ts,tsx}', '!src/**/__tests__/**'] };
const server = await createServer({ cacheDir, optimizeDeps, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, ws: false, hmr: false } });
await server.listen();
console.log(server.httpServer.address().port);
