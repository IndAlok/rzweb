import { createFilter, defineConfig, loadEnv, normalizePath, runnerImport, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'path';
import { checkSyntax } from './scripts/check-syntax.mjs';

const optOut = 'or set RZWEB_UNPINNED_ENGINE=1 to run whatever the engine host serves.';

// normal builds pin engine.json's engine, offline builds their own.
export async function pinEngine(
  env: Record<string, string | undefined>, engine: { url: string; manifest: string; mirror?: string }, request = fetch,
) {
  if (env.VITE_RIZIN_MANIFEST_SHA256 || env.RZWEB_UNPINNED_ENGINE === '1') return {};
  if (env.VITE_WASM_BASE_URL)
    throw new Error('Set VITE_RIZIN_MANIFEST_SHA256 to the digest of the manifest at VITE_WASM_BASE_URL, ' + optOut);
  if (!/^[0-9a-f]{64}$/.test(engine.manifest))
    throw new Error('engine.json names no engine. Enter the manifest digest that the rzwasi deploy prints, ' + optOut);
  const id = engine.manifest.slice(0, 16);
  const base = `${engine.url}/${id}`;
  const response = await request(`${base}/manifest.json`, { redirect: 'manual' }).catch(error => {
    throw new Error(`Could not reach the engine at ${base}. Check the connection, ${optOut}`, { cause: error });
  });
  const raw = await response.text();
  if (!response.ok || createHash('sha256').update(raw).digest('hex') !== engine.manifest)
    throw new Error(`The engine in engine.json is not at ${base} (HTTP ${response.status}).`);
  const load = async <T>(name: string) => (await runnerImport<T>(path.resolve(__dirname, 'mcp/src', name))).module;
  const { parseManifest, versionText } = await load<typeof import('./mcp/src/runtimeManifest')>('runtimeManifest.ts');
  const { inventoryFile, inventoryText, parseInventory } = await load<typeof import('./mcp/src/runtimeInventory')>('runtimeInventory.ts');
  const manifest = parseManifest(raw);
  const answer = await request(`${base}/${inventoryFile}`, { redirect: 'manual' });
  if (!answer.ok && answer.status !== 404) throw new Error(`Could not read ${base}/${inventoryFile} (HTTP ${answer.status}).`);
  const report = answer.ok && new Uint8Array(await answer.arrayBuffer());
  if (report) parseInventory(inventoryText(report), manifest, engine.manifest);
  else console.warn(`${base} has no ${inventoryFile}, so the app shows no comparison with native Rizin.`);
  return {
    VITE_WASM_BASE_URL: base,
    ...engine.mirror && { VITE_WASM_MIRROR_URL: `${engine.mirror}/${id}` },
    VITE_RIZIN_MANIFEST_SHA256: engine.manifest,
    VITE_RIZIN_INVENTORY_SHA256: report ? createHash('sha256').update(report).digest('hex') : '',
    VITE_RIZIN_VERSION: `${versionText(manifest)} (${id})`,
  };
}

// licenses.txt for rzweb and bundled packages, texts deduplicated.
export function bundledLicenses() {
  // no module imports these: tailwind's reset is in the css, coi-serviceworker is copied from public.
  const folders = new Set(['tailwindcss', 'coi-serviceworker'].map(name => path.resolve(__dirname, 'node_modules', name)));
  const collect: Plugin = {
    name: 'bundled-packages',
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        for (const id of file.type === 'chunk' ? file.moduleIds : []) {
          const folder = /^\0?(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(id)?.[1];
          if (folder) folders.add(folder);
        }
      }
    },
  };
  const write: Plugin = {
    name: 'bundled-licenses',
    async generateBundle() {
      const texts = new Map<string, string[]>();
      const add = (name: string, text: string) => texts.set(text.trim(), [...texts.get(text.trim()) ?? [], name]);
      for (const name of ['LICENSE', 'COPYING']) add(`rzweb: ${name}`, await readFile(path.resolve(__dirname, name), 'utf8'));
      const fonts = path.resolve(__dirname, 'src/assets/fonts');
      for (const file of (await readdir(fonts)).filter(name => name.endsWith('-license.txt')).sort())
        add('font: ' + file.replace('-license.txt', ''), await readFile(path.join(fonts, file), 'utf8'));
      for (const folder of [...folders].sort()) {
        const { name, version, license, author } = JSON.parse(await readFile(path.join(folder, 'package.json'), 'utf8'));
        const files = (await readdir(folder)).filter(file => /^(licen[cs]e|copying|notice)/i.test(file));
        if (!files.length) add(`${name} ${version}: package.json`, `license: ${license}\nauthor: ${author?.name ?? author}`);
        for (const file of files) add(`${name} ${version}: ${file}`, await readFile(path.join(folder, file), 'utf8'));
      }
      const rule = '='.repeat(80);
      this.emitFile({
        type: 'asset', fileName: 'licenses.txt',
        source: 'Licenses of the software in this app. The engine has its own list.\n' + [...texts].map(
          ([text, names]) => `\n${rule}\n${names.join('\n')}\n${rule}\n\n${text}\n`).join(''),
      });
    },
  };
  return { app: [collect, write], worker: [collect] };
}

// preload the first page's two fonts to avoid redraw, and the unused third,
// as safari can lose script loads during stylesheet loading.
let base = '/';
const preloadFonts: Plugin = {
  name: 'preload-fonts',
  apply: 'build',
  configResolved: config => { base = config.base; },
  transformIndexHtml: {
    order: 'post',
    handler: (_, { bundle = {} }) => Object.keys(bundle).filter(name => /(national-park|jetbrains-mono(-more)?)-400-[^/]*\.woff2$/.test(name)).sort().map(name => ({
      tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: '', href: base + name, ...name.includes('-more-') && { fetchpriority: 'low' } }, injectTo: 'head',
    })),
  },
};

// connections stay open for user chosen model, symbol and local servers.
// the hash and data: serve the extension frame, which inherits this. safari before 15.5 uses child-src for workers.
export const contentPolicy = [
  "default-src 'self'", "script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval' 'sha256-wPK9vsalHRPjxI6kCBl1fbgK62OwCrcksoNgW9iO4LY='",
  "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:", "font-src 'self' data:", 'connect-src http: https: ws: wss: blob: data:',
  "frame-src 'self'", "child-src 'self' blob: data:", "worker-src 'self' blob: data:", "object-src 'none'", "base-uri 'none'", "form-action 'self'",
].join('; ');
const pagePolicy: Plugin = {
  name: 'page-policy',
  apply: 'build',
  transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: contentPolicy }, injectTo: 'head-prepend' }],
};

const oldestBrowsers: Plugin = {
  name: 'oldest-browsers',
  apply: 'build',
  writeBundle: ({ dir }) => checkSyntax(dir!),
};

const licenses = bundledLicenses();

// vite reads sideEffects only for relative imports, so mixed @ imports made builds differ.
const { sideEffects } = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf8'));
const hasEffects = createFilter(sideEffects, null, { resolve: __dirname });
const source = normalizePath(path.resolve(__dirname, 'src')) + '/';
const treeshake = { moduleSideEffects: (id: string) => !id.startsWith(source) || hasEffects(id) };

export default defineConfig({
  plugins: [react(), ...licenses.app, preloadFonts, pagePolicy, oldestBrowsers, {
    name: 'pinned-engine',
    apply: 'build',
    async config(_, { mode }) {
      const [engine, online] = await Promise.all(['engine.json', 'online.json']
        .map(async name => JSON.parse(await readFile(path.resolve(__dirname, name), 'utf8'))));
      const env = loadEnv(mode, __dirname, ['VITE_', 'RZWEB_']);
      Object.assign(process.env, { VITE_ONLINE_SERVER_URL: online.url ?? '', VITE_RELAY_URL: online.relay ?? '', ...env },
        await pinEngine(env, { ...engine, mirror: online.url && online.url + '/engine' }));
    },
  }],

  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },

  server: {
    port: 3000,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },

  preview: {
    port: 4173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },

  build: {
    // oldest browsers supported.
    target: ['es2020', 'chrome87', 'firefox78', 'safari14.1'],
    sourcemap: true,
    chunkSizeWarningLimit: 600,
    // webkit caches failed preloads across reloads, so only import() fetches lazy chunks.
    modulePreload: {
      resolveDependencies: (_, deps, { hostType }) => hostType === 'js' ? deps.filter(name => !name.endsWith('.js')) : deps,
    },
    rollupOptions: {
      treeshake,
      output: {
        manualChunks: {
          compat: ['src/lib/compat.ts'],
          'react-vendor': ['react', 'react-dom', 'react-dom/client'],
          'ui-vendor': ['@radix-ui/react-dialog'],
          terminal: [
            '@xterm/xterm',
            '@xterm/addon-fit',
            '@xterm/addon-search',
            '@xterm/addon-web-links',
          ],
          state: ['zustand'],
        },
      },
    },
  },

  worker: {
    format: 'iife',
    plugins: () => licenses.worker,
    rollupOptions: { treeshake },
  },
});
