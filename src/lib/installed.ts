import { onWaitingUpdate, updateReady } from './rizin/offlineCache';
import { toast } from './toast';

const { BASE_URL, PROD, VITE_RZWEB_OFFLINE } = import.meta.env;

// shared files reach a worker, which the offline build and hosts without isolation headers have.
export function watchInstall() {
  if (!PROD || VITE_RZWEB_OFFLINE || !('onappinstalled' in window) || !('serviceWorker' in navigator)) return;
  const register = async () => {
    try {
      if (!await navigator.serviceWorker.getRegistration()) await navigator.serviceWorker.register(BASE_URL + 'share.js');
    } catch (error) {
      console.warn('Other apps cannot share files with this one', error);
    }
  };
  if (window.matchMedia('(display-mode: standalone)').matches) void register();
  window.addEventListener('appinstalled', () => void register());
}

export function watchUpdate() {
  if (!PROD || !VITE_RZWEB_OFFLINE) return;
  void onWaitingUpdate(() => toast.warning('A new version of RzWeb is ready', { id: 'update-ready', project: null, description: updateReady }));
}
