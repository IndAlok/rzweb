// the settings record a removal. after that only the user installs again.
let removed;
try {
  removed = localStorage.getItem('rzweb-offline-removed');
} catch (error) {
  console.warn('Site data is blocked', error);
}
if (!removed) {
  navigator.serviceWorker?.register('/offline.js').catch(error => console.error('Offline installation failed', error));
}

// a slow machine renders late. the app replaces this message if it still starts.
addEventListener('load', () => setTimeout(() => {
  const root = document.getElementById('root');
  if (root.childElementCount) return;
  root.innerHTML = '<p class="p-6">RzWeb did not start. Reload the page or <a class="underline" href="/offline-recovery.html">open another installed version</a>.</p>';
}, 15000));
