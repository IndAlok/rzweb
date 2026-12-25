// takes a file that another app shares with the installed app. the start page asks for it.
if (location.pathname.endsWith('/share.js')) {
  // everything else goes past this worker, where the browser can do that without starting it.
  self.addEventListener('install', event => event.addRoutes?.({ condition: { requestMethod: 'GET' }, source: 'network' }));
}
self.addEventListener('fetch', event => {
  const { request } = event;
  const start = self.registration.scope;
  if (request.method !== 'POST' || request.url !== start + 'share') return;
  event.stopImmediatePropagation();
  event.respondWith((async () => {
    try {
      const files = (await request.formData()).getAll('file');
      const cache = await caches.open('rzweb-shared');
      await cache.put('file', new Response(files[0], { headers: { 'File-Name': encodeURIComponent(files[0].name), 'File-Count': files.length } }));
    } catch (error) {
      console.error('A shared file could not be stored', error);
    }
    return Response.redirect(start + '?shared', 303);
  })());
});
