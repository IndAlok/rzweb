import { useState } from 'react';
import { useFocusKept } from '@/hooks';
import { asTyped } from '@/lib/asTyped';
import { confirmed } from '@/lib/ask';
import { reasonOf } from '@/lib/reasons';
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
  useFocusKept(busy);
  const [error, setError] = useState('');
  // the form shows what is there now without being made again, so that the focus stays.
  const there = kept && kept.name + '\n' + kept.type;
  const [shown, setShown] = useState(there);
  if (shown !== there) {
    setShown(there);
    setName(kept?.name ?? defaultName(address));
    setType(proposed);
  }

  async function edit(change: TypedAddressEdit) {
    setError('');
    setBusy(true);
    try {
      const { changed } = await rizin.editTypedAddress(address, change);
      if (!changed) toast.info('This type is already there.');
      else toast.success(change.kind === 'remove' ? 'Removed ' + kept!.name + ' from ' + address : name.trim() + ' stays at ' + address);
      onEdit?.();
    } catch (error) {
      setError(reasonOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="flex flex-wrap items-center gap-x-3 gap-y-1.5" onSubmit={event => {
      event.preventDefault();
      void edit({ kind: 'set', name: name.trim(), type: type.trim() });
    }}>
      {kept && kept.type !== proposed && <p className="basis-full">
        <span className="font-mono text-xs">{kept.name}</span> is <span className="font-mono text-xs">{kept.type}</span> here.
      </p>}
      <label className="flex flex-[1_1_16rem] items-center gap-1.5">Name at this address
        <Input className="sm min-w-0 flex-1 font-mono text-xs" value={name} required maxLength={255} disabled={busy} {...asTyped} onChange={event => setName(event.target.value)} />
      </label>
      <label className="flex flex-[1_1_16rem] items-center gap-1.5">Type at this address
        <Input className="sm min-w-0 flex-1 font-mono text-xs" value={type} required maxLength={512} disabled={busy} {...asTyped} onChange={event => setType(event.target.value)} />
      </label>
      <Button type="submit" size="sm" variant="outline" disabled={busy}>{kept ? 'Save changes' : 'Keep at this address'}</Button>
      {kept && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={async () => {
        if (await confirmed('Remove ' + kept.name + ' from ' + address + '?', { accept: 'Remove', text: 'The type itself stays in the project.' })) void edit({ kind: 'remove' });
      }}>Remove from this address</Button>}
      {error && <p role="alert" className="basis-full text-danger">{error}</p>}
    </form>
  );
}
