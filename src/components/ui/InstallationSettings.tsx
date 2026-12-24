import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getCachedVersions, installOffline, offlineFailure } from '@/lib/rizin/offlineCache';
import { Button } from './Button';

const { PROD, BASE_URL, VITE_RZWEB_OFFLINE, VITE_RIZIN_MANIFEST_SHA256, VITE_WASM_BASE_URL } = import.meta.env;
const engine = VITE_RIZIN_MANIFEST_SHA256 && VITE_WASM_BASE_URL?.replace(/\/+$/, '');

interface Props {
  versions: string[];
  onChange: (versions: string[]) => void;
}

function OfflineState({ versions, onChange }: Props) {
  const [state, setState] = useState<{ busy: boolean; failure?: string }>();
  const installed = versions.length > 0;

  useEffect(() => {
    let shown = true;
    let running = false;
    void offlineFailure(() => {
      running = true;
      if (shown) setState({ busy: true });
    }).catch(String).then(async failure => {
      if (!shown) return;
      setState({ busy: false, failure });
      if (running) onChange(await getCachedVersions());
    });
    return () => { shown = false; };
  }, [installed, onChange]);

  const install = async () => {
    setState({ busy: true });
    let failure: string | undefined;
    try {
      await installOffline();
      toast.success('Installed the app for offline use.');
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
      toast.error('The offline installation failed. ' + failure);
    }
    setState({ busy: false, failure });
    onChange(await getCachedVersions());
  };

  if (!state || (installed && !state.busy && !state.failure)) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
      <div>
        <p className="text-sm font-medium">{installed ? 'Offline update' : 'Offline installation'}</p>
        <p role="status" className="text-xs text-muted-foreground">
          {state.busy ? 'Downloading and checking the app. Keep the server available until this finishes.'
            : state.failure ? `The last attempt failed. ${state.failure}`
              : 'Not installed. The app needs its server to open.'}
        </p>
      </div>
      <Button size="sm" variant="outline" disabled={state.busy} onClick={() => void install()}>
        {state.busy ? 'Installing...' : state.failure ? 'Try again' : 'Install for offline use'}
      </Button>
    </div>
  );
}

export function InstallationSettings(props: Props) {
  if (!PROD) return null;
  return (
    <>
      {VITE_RZWEB_OFFLINE && <OfflineState {...props} />}
      <p className="border-t border-border pt-4 text-xs text-muted-foreground">
        Licenses of <a className="underline" href={BASE_URL + 'licenses.txt'} target="_blank" rel="noopener">the app</a>
        {engine && (
          <> and <a className="underline" href={engine + '/LICENSES.txt'} target="_blank" rel="noopener">the engine</a></>
        )}
      </p>
    </>
  );
}
