// node 20 has none, every browser and worker does.
if (!('navigator' in globalThis)) Object.assign(globalThis, { navigator: {} });

export {};
