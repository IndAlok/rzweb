// the page works without the app, so it can replace a broken release.
export function OfflineRecoveryLink() {
  if (!import.meta.env.VITE_RZWEB_OFFLINE) return null;
  return <a className="text-sm underline" href={import.meta.env.BASE_URL + 'offline-recovery.html'}>Open another installed version</a>;
}
