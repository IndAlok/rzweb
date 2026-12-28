// node 20 lacks navigator.
if (!('navigator' in globalThis)) Object.assign(globalThis, { navigator: {} });

export {};
