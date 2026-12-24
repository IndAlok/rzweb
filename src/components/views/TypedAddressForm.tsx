import { useState } from 'react';
import { confirmed } from '@/lib/ask';
import { toast } from '@/lib/toast';
import { defaultName, type TypedAddress, type TypedAddressEdit } from '../../../mcp/src/typedAddress';
import type { RizinInstance } from '@/lib/rizin';
import { Button, Input } from '@/components/ui';

interface Props {
  rizin: RizinInstance;
  address: string;
  type: string;
  // what starts at the address already.
  kept?: Pick<TypedAddress, 'name' | 'type'>;
  onEdit?: () => void;
}

export function TypedAddressForm({ rizin, address, type: proposed, kept, onEdit }: Props) {
  const [name, setName] = useState(kept?.name ?? defaultName(address));
  const [type, setType] = useState(proposed);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function edit(change: TypedAddressEdit) {
    setError('');
    setBusy(true);
    try {
      const { changed } = await rizin.editTypedAddress(address, change);
      if (!changed) toast.info('This type is already there.');
      else toast.success(change.kind === 'remove' ? 'Removed ' + kept!.name + ' from ' + address : name.trim() + ' stays at ' + address);
      onEdit?.();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-wrap items-end gap-2 font-sans text-xs" onSubmit={event => {
      event.preventDefault();
      void edit({ kind: 'set', name: name.trim(), type: type.trim() });
    }}>
      {kept && kept.type !== proposed && <p className="basis-full">
        <span className="font-mono">{kept.name}</span> is <span className="font-mono">{kept.type}</span> here.
      </p>}
      <label className="flex-1">Name at this address
        <Input className="h-8 font-mono" value={name} required maxLength={255} disabled={busy} onChange={event => setName(event.target.value)} />
      </label>
      <label className="flex-1">Type at this address
        <Input className="h-8 font-mono" value={type} required maxLength={512} disabled={busy} onChange={event => setType(event.target.value)} />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={busy}>{kept ? 'Save changes' : 'Keep at this address'}</Button>
      {kept && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={async () => {
        if (await confirmed('Remove ' + kept.name + ' from ' + address + '?', { accept: 'Remove' })) void edit({ kind: 'remove' });
      }}>Remove from this address</Button>}
      {error && <p role="alert" className="basis-full text-sm text-destructive">{error}</p>}
    </form>
  );
}
