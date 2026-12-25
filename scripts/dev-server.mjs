// node scripts/dev-server.mjs <folder> <engine address> starts the dev server for scripts/test-offline.py and prints its port.
import { createServer } from 'vite';

const [cacheDir, engine] = process.argv.slice(2);
process.env.VITE_WASM_BASE_URL = engine;
// the launcher passes on requests, but no socket.
const server = await createServer({ cacheDir, logLevel: 'warn', server: { host: '127.0.0.1', port: 0, ws: false, hmr: false } });
await server.listen();
console.log(server.httpServer.address().port);
