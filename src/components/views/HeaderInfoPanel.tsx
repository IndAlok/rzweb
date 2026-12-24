import { useState } from 'react';
import { Button } from '@/components/ui';
import { cn } from '@/lib/utils';
import { formatField } from '@/lib/utils/format';
import { tableSources, versionSummary } from '@/lib/rizin/records';
import type { readElfNotes } from '../../../mcp/src/elfNotes';
import { Info, Shield, ShieldCheck, ShieldX } from 'lucide-react';

interface HeaderInfoPanelProps {
  info: unknown;
  fileSize?: number;
  className?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

const labels: Record<string, string> = {
  baddr: 'Base address', binsz: 'Binary size', bintype: 'Binary type', fd: 'File descriptor', humansz: 'Size, rounded',
  intrp: 'Interpreter', iorw: 'Open for writing', laddr: 'Load address',
};

function prettyLabel(key: string): string {
  return labels[key] ?? key
    .replace(/_/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, char => char.toUpperCase());
}

function SecurityBadge({ enabled, label }: { enabled: boolean; label: string }) {
  return (
    <div
      className={cn(
        'flex items-center gap-1.5 rounded px-2 py-1 text-xs font-medium',
        enabled ? 'bg-success/10 text-success' : 'bg-destructive/10 text-destructive'
      )}
    >
      {enabled ? <ShieldCheck className="h-3 w-3" /> : <ShieldX className="h-3 w-3" />}
      {label}
      <span className="sr-only">{enabled ? 'on' : 'off'}</span>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;

  return (
    <div className="flex items-start justify-between gap-4 border-b border-border/20 py-1.5">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="max-w-[60%] break-words text-right font-mono text-xs text-foreground">
        {value}
      </span>
    </div>
  );
}

function InfoSection({
  title,
  source,
  data,
  label = prettyLabel,
  bits,
}: {
  title: string;
  source?: string;
  data: Record<string, unknown>;
  label?: (key: string) => string;
  bits?: number;
}) {
  const entries = Object.entries(data).filter(([, value]) => value != null && value !== '');

  if (entries.length === 0) return null;

  return (
    <section>
      <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h4>
      {source && <p className="text-xs text-muted-foreground">{source}</p>}
      <div className="space-y-0">
        {entries.map(([key, value]) => (
          <InfoRow key={key} label={label(key)} value={formatField(key, value, bits)} />
        ))}
      </div>
    </section>
  );
}

const FIELDS = 8;
const STEP = 100;

function RecordCard({ record, bits }: { record: Record<string, unknown>; bits?: number }) {
  const [all, setAll] = useState(false);
  const entries = Object.entries(record).filter(([, value]) => value != null && value !== '');
  const hidden = entries.length - FIELDS;
  return (
    <div className="rounded-md border border-border/40 bg-muted/20 px-3 py-2">
      <div className="grid gap-x-4 gap-y-1 md:grid-cols-2">
        {(all ? entries : entries.slice(0, FIELDS)).map(([key, value]) => (
          <InfoRow
            key={key}
            label={prettyLabel(key)}
            value={formatField(key, value, bits)}
          />
        ))}
      </div>
      {!all && hidden > 0 && (
        <button className="mt-1 text-xs underline" onClick={() => setAll(true)}>
          {hidden} more {hidden === 1 ? 'field' : 'fields'}
        </button>
      )}
    </div>
  );
}

function ArraySection({
  title,
  items,
  bits,
}: {
  title: string;
  items: unknown[];
  bits?: number;
}) {
  const [limit, setLimit] = useState(/relocation|version/i.test(title) ? 20 : 40);
  if (items.length === 0) return null;

  const visibleItems = items.slice(0, limit);
  const hidden = items.length - visibleItems.length;

  return (
    <section>
      <div className="mb-2 flex items-center justify-between gap-3">
        <h4 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          {title}
        </h4>
        <span className="rounded bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
          {hidden > 0 && visibleItems.length.toLocaleString() + ' of '}{items.length.toLocaleString()} items
        </span>
      </div>

      <div className="space-y-2">
        {visibleItems.map((item, index) => {
          const record = asRecord(item);

          if (!record) {
            return (
              <div
                key={`${title}-${index}`}
                className="rounded-md border border-border/40 bg-muted/20 px-3 py-2 font-mono text-xs text-foreground"
              >
                {formatField('value', item, bits)}
              </div>
            );
          }

          return <RecordCard key={`${title}-${index}`} record={record} bits={bits} />;
        })}
      </div>
      {hidden > 0 && (
        <Button size="sm" variant="outline" className="mt-2" onClick={() => setLimit(limit + STEP)}>
          Show {Math.min(STEP, hidden)} more
        </Button>
      )}
    </section>
  );
}

export function HeaderInfoPanel({ info, fileSize, className }: HeaderInfoPanelProps) {
  const root = asRecord(info);
  const overview = asRecord(root?.overview) ?? root;
  const core = asRecord(overview?.core) ?? {};
  const legacyBin = asRecord(overview?.bin);
  const richBin = asRecord(root?.binaryInfo);
  const bin = richBin ?? legacyBin ?? asRecord(info) ?? {};
  const bits = typeof bin.bits === 'number' ? bin.bits : 64;

  const summaryData: Record<string, unknown> = {};
  if (fileSize) summaryData.fileSize = fileSize;
  if (Object.keys(core).length === 0 && Object.keys(bin).length > 0) {
    Object.assign(summaryData, bin);
  }

  const extraObjectSections = Object.entries(root ?? {}).filter(
    ([key, value]) =>
      !['core', 'bin', 'overview', 'binaryInfo', 'hashes', 'versionInfo', 'notes'].includes(key) &&
      asRecord(value)
  ) as Array<[string, Record<string, unknown>]>;

  // Explorer has a table of the maps, and the files behind them only matter for links.
  const extraArraySections = Object.entries(root ?? {}).filter(
    ([key, value]) =>
      !['core', 'bin', 'overview', 'binaryInfo', 'maps', 'files'].includes(key) &&
      Array.isArray(value)
  ) as Array<[string, unknown[]]>;

  const versions = versionSummary(root?.versionInfo);
  const elf = root?.notes as ReturnType<typeof readElfNotes> | undefined;

  const checksums = asRecord(bin.checksums) ?? asRecord(root?.hashes);

  const relro = ['partial', 'full'].find(kind => kind === bin.relro);
  // the engine leaves out what a format does not have.
  const securityFlags = [
    { label: 'Canary', value: bin.canary },
    { label: 'NX', value: bin.NX ?? bin.nx },
    { label: 'PIE', value: bin.pie },
    { label: relro ? 'RELRO ' + relro : 'RELRO', value: bin.relro && !!relro },
    { label: 'Static', value: bin.static },
    { label: 'Symbols', value: bin.stripped == null ? null : !bin.stripped },
  ].filter(flag => flag.value != null);

  if (!root && !Object.keys(bin).length) {
    return (
      <div className={cn('flex h-full items-center justify-center text-sm text-muted-foreground', className)}>
        No binary info available
      </div>
    );
  }

  return (
    <div className={cn('relative flex h-full flex-col overflow-auto', className)}>
      <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-2">
        <Info className="h-3.5 w-3.5 text-muted-foreground" />
        <span className="text-sm font-medium">Binary Info</span>
      </div>

      <div className="space-y-6 p-4">
        {Object.keys(core).length > 0 && (
          <InfoSection
            title="Core"
            data={{ ...core, ...(fileSize ? { uploadedFileSize: fileSize } : {}) }}
            bits={bits}
          />
        )}

        {Object.keys(bin).length > 0 && (
          <InfoSection
            title="Binary"
            data={Object.fromEntries(Object.entries(bin).filter(([key]) => key !== 'checksums'))}
            label={key => key === 'lang' ? 'Lang (worked out by Rizin)' : prettyLabel(key)}
            bits={bits}
          />
        )}

        {Object.keys(summaryData).length > 0 && (
          <InfoSection title="Summary" data={summaryData} bits={bits} />
        )}

        {securityFlags.length > 0 && (
          <section>
            <h4 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              <div className="flex items-center gap-1.5">
                <Shield className="h-3.5 w-3.5" />
                Security
              </div>
            </h4>
            <div className="flex flex-wrap gap-2">
              {securityFlags.map(flag => (
                <SecurityBadge key={flag.label} enabled={!!flag.value} label={flag.label} />
              ))}
            </div>
          </section>
        )}

        {checksums && <InfoSection title="Checksums" data={checksums} bits={bits} />}

        <InfoSection title="Needed library versions" label={name => name}
          data={Object.fromEntries(versions.needed.map(({ library, versions }) => [library, versions]))} />
        <InfoSection title="Defined versions" data={{ names: versions.defined.length ? versions.defined : null }} />
        <InfoSection title="Version strings" data={asRecord(versions.strings) ?? {}} />
        <InfoSection title="Fixed version info" data={asRecord(versions.fixed) ?? {}} />

        {elf && <ArraySection title="Notes" items={elf.notes} bits={bits} />}
        {elf?.problem && <p className="text-xs text-warning">Not all notes could be read. {elf.problem}</p>}

        {extraObjectSections.map(([key, value]) => (
          <InfoSection key={key} title={prettyLabel(key)} data={value} bits={bits}
            source={key === 'mainAddress' ? tableSources.iMj : undefined} />
        ))}

        {extraArraySections.map(([key, value]) => (
          <ArraySection key={key} title={prettyLabel(key)} items={value} bits={bits} />
        ))}
      </div>
    </div>
  );
}
