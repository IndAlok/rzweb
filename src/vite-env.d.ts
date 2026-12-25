/// <reference types="vite/client" />

declare module '@wasmer/sdk/wasm?url' {
  const url: string;
  export default url;
}

interface ImportMetaEnv {
  readonly VITE_RIZIN_RELEASES_URL: string;
  // empty in a build without the online server.
  readonly VITE_ONLINE_SERVER_URL?: string;
  // empty without a relay for ai clients on other computers.
  readonly VITE_RELAY_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
