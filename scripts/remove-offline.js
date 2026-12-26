// for a host that goes back to a build without offline use: serve this file as offline.js beside index.html.
// visitors keep the installed app until its tabs are closed. the next visit removes it and comes from the server.
// saved projects and settings stay.
const base = new URL('./', location.href).pathname;
const place = base === '/' ? '' : base;

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    // an app below another path of this origin keeps its own.
    if (/^rzweb-(?:engine-data|offline-(?:control-v1|[a-f0-9]{64}))(.*)$/.exec(name)?.[1] === place) await caches.delete(name);
  }
  await self.registration.unregister();
})()));
