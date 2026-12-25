import { Button } from '@/components/ui';
import { useReading } from '@/hooks';
import type { RizinInstance } from '@/lib/rizin';
import { formatPosition } from '@/lib/utils/format';

// how far the running request has read a large file, with a way to end it.
export function Reading({ instance }: { instance: RizinInstance }) {
  const reading = useReading(instance);
  if (!reading) return null;
  const step = instance.stopStep();
  return <>
    <span className="tabular-nums">{formatPosition(reading)}</span>
    {step !== 'restart' && <Button variant="outline" size="sm" disabled={step === 'wait'} onClick={() => instance.stop()}>
      {step === 'wait' ? 'Stopping…' : 'Stop'}</Button>}
  </>;
}
