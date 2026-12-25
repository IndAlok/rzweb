// the settings record a removal. after that only the user installs again.
const { pathname } = new URL('./', document.currentScript.src);
let removed;
try {
  removed = localStorage.getItem('rzweb-offline-removed' + (pathname === '/' ? '' : pathname));
} catch (error) {
  console.warn('Site data is blocked', error);
}
// firefox stops an install after a minute without a message. one file on a slow line takes longer.
const keepInstalling = ({ installing }) => {
  const timer = installing && setInterval(() => {
    if (installing.state === 'installing') installing.postMessage('go on');
    else clearInterval(timer);
  }, 10000);
};
if (!removed) {
  navigator.serviceWorker?.register(pathname + 'offline.js').then(registration => {
    keepInstalling(registration);
    registration.addEventListener('updatefound', () => keepInstalling(registration));
  }).catch(error => console.error('Offline installation failed', error));
}

// a slow machine renders late. the app replaces this message if it still starts.
addEventListener('load', () => setTimeout(() => {
  const root = document.getElementById('root');
  if (root.childElementCount) return;
  root.innerHTML = '<p class="p-6">RzWeb did not start. Reload the page or <a class="underline" href="' + pathname + 'offline-recovery.html">open another installed version</a>.</p>';
}, 15000));
