import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Button } from '@/components/ui';
import { COPIED, CopyButton } from '@/components/ui/CopyButton';
import { ReportProblem } from '@/components/ui/ReportProblem';
import { VisibleText } from '@/components/ui/VisibleText';
import { useLeaving, ViewMemory } from '@/hooks';
import { useEngineData } from '@/hooks/useEngineData';
import { useStops } from '@/hooks/useStops';
import { useWidth } from '@/hooks/useWidth';
import type { RizinInstance } from '@/lib/rizin';
import { reasonOf } from '@/lib/rizin/projectInfo';
import type { Table } from '@/lib/rizin/records';
import type { ReportState } from '@/lib/rizin/rizinProtocol';
import { opensBeside } from '@/lib/shortcuts';
import { toast } from '@/lib/toast';
import { cn } from '@/lib/utils';
import { nativeHashLimit } from '../../../mcp/src/fileHashes';
import { linkedPlugins } from '@/lib/rizin/RizinLoader';
import type { RzSection } from '@/types/rizin';
import { FloorPlan, type Goes } from './FloorPlan';
import { infoSheet, pluginTable, type InfoFact } from './infoFacts';
import { InfoRecords } from './InfoRecords';

interface HeaderInfoPanelProps extends Goes {
  rizin: RizinInstance | null;
  revision: number;
  info: unknown;
  fileSize?: number;
  sections?: readonly RzSection[];
  onView?: (view: 'sections' | 'explorer') => void;
  state?: ReportState;
  onReload: () => Promise<unknown>;
}

const WIDE = 900;
const MOST = 960;
const LEFT = 16;
const RIGHT = 24;
const BETWEEN = 40;
// takes no width, so it never wraps a value.
const INLINE = '-mr-6 ml-1 inline-grid align-top';

function Group({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section data-stops="">
      <div className="mb-1 flex h-5 items-center justify-between gap-3"><h3 className="font-semibold">{title}</h3>{action}</div>
      {children}
    </section>
  );
}

function Facts({ facts, across, explained, onNavigate, onBeside }: Goes & { facts: InfoFact[]; across: number; explained?: boolean }) {
  return (
    <dl>
      {facts.map(({ name, text, plain = text, address, note, meaning }, i) => (
        <div key={i} className={cn('group/value flex min-h-5 items-start gap-x-3', COPIED)} title={meaning}>
          <dt className={cn('shrink-0 text-ink-2 [overflow-wrap:anywhere]', across < 320 ? 'w-[104px]' : 'w-[132px]')}><VisibleText text={name} /></dt>
          <dd className="min-w-0 flex-1">
            <span translate="no" className="select-text font-mono text-xs leading-5 [overflow-wrap:anywhere]">
              {address && onNavigate
                ? <button type="button" data-stop="" tabIndex={-1} className="underline decoration-edge underline-offset-2 hover:decoration-ink" title={'Open ' + address}
                    onClick={(event: MouseEvent) => (opensBeside(event) && onBeside || onNavigate)(address)}>{text}</button>
                : <VisibleText text={text} />}
            </span>
            {note && <>{'\u2002'}<span className="text-ink-2">{note}</span></>}
            <CopyButton name={name} text={plain} data-stop="" tabIndex={-1} className={INLINE} />
            {explained && meaning && <p className="pb-1 text-ink-2">{meaning}</p>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

async function hashesOf(engine: RizinInstance, large: boolean, revision: { current: number | null }) {
  if (!large) return (await engine.readRecords('iTj')).items as { name: string; value: unknown }[];
  for (;;) {
    const at = revision.current;
    const rows = [];
    for (const name of (await engine.hashFile()).names!) {
      if (revision.current !== at) break;
      rows.push((await engine.hashFile(name)).hash!);
    }
    if (revision.current === at || revision.current === null) return rows;
  }
}

export function HeaderInfoPanel({ rizin, revision, info, fileSize, sections, onView, state, onReload, ...goes }: HeaderInfoPanelProps) {
  const box = useRef<HTMLDivElement>(null);
  const memory = useContext(ViewMemory);
  const inside = Math.min(MOST, useWidth(box)) - LEFT - RIGHT;
  const shown = useRef<number | null>(revision);
  useEffect(() => {
    shown.current = revision;
    return () => { shown.current = null; };
  }, [revision]);
  // hashes take seconds, so only this view asks.
  const { value: hashes, error } = useEngineData(rizin, 'iTj', revision, engine => hashesOf(engine, !!fileSize && fileSize > nativeHashLimit, shown));
  const sheet = useMemo(() => infoSheet(info, fileSize, hashes ? Object.fromEntries(hashes.map(({ name, value }) => [name, value])) : error ? 'Not calculated. ' + error : 'Reading the file…', rizin?.currentFile?.name),
    [info, fileSize, hashes, error, rizin]);
  const { value: plugins, error: unlisted } = useEngineData(rizin, 'Lcj', 0, engine => Promise.all((['Lcj', 'Laj', 'Lij'] as const).map(table => engine.readRecords(table))));
  const extensions = useMemo(() => plugins && pluginTable(plugins[0].items, linkedPlugins(), [...plugins[1].items, ...plugins[2].items]), [plugins]);
  const [explained, setExplained] = useState(false);
  const [reading, setReading] = useState(false);
  const stops = useStops(box);
  const filled = !!sheet && inside > 0;
  useLayoutEffect(() => { if (filled) box.current!.scrollTop = memory?.get('Info/top') as number | undefined ?? 0; }, [filled, memory]);
  useLeaving(() => { if (filled) memory?.set('Info/top', box.current!.scrollTop); });

  // a file without sections still has loaded segments.
  const segments = sheet?.tables.find(({ title }) => title === 'Segments')?.rows;
  const [parts, noun] = useMemo(() => sections?.length || !segments ? [sections ?? [], ['section', 'sections'] as const] : [segments, ['segment', 'segments'] as const], [sections, segments]);
  const columns = inside + LEFT + RIGHT >= WIDE ? 2 : 1;
  const across = (inside - (columns - 1) * BETWEEN) / columns;
  const inExplorer = (table?: Table) => table && onView && (() => {
    memory?.set('Explorer', table);
    onView('explorer');
  });

  async function reload() {
    setReading(true);
    try {
      await onReload();
    } catch (error) {
      toast.error('Info not reloaded', { description: reasonOf(error) });
    } finally {
      setReading(false);
    }
  }

  return (
    <div ref={box} tabIndex={0} data-first="" role="region" aria-label="Binary info" {...stops} onScroll={() => memory?.set('Info/top', box.current!.scrollTop)}
      className="relative h-full overflow-y-auto overscroll-contain text-sm focus-visible:-outline-offset-2">
      {state?.status === 'stale' && <div className="sticky top-0 z-10"><ReportProblem message={state.message} busy={reading} onReload={() => void reload()} /></div>}
      {!sheet ? <p className="px-4 py-3 text-ink-2">No binary info available.</p> : inside > 0 && (
        <div className="flex flex-col gap-6 pb-8 pl-4 pr-6 pt-3" style={{ maxWidth: MOST }}>
          <div className={cn('grid gap-y-6', columns === 2 && 'grid-cols-2')} style={{ columnGap: BETWEEN }}>
            <div className="flex min-w-0 flex-col gap-5">
              {sheet.groups.map(({ title, facts }) => {
                const words = title === 'Protections';
                return (
                  <Group key={title} title={title} action={words && <Button variant="link" size="sm" className="h-5 px-0 text-ink-2" aria-expanded={explained} onClick={() => setExplained(!explained)}>{explained ? 'Hide meanings' : 'What they mean'}</Button>}>
                    <Facts facts={facts} across={across} explained={words && explained} {...goes} />
                  </Group>
                );
              })}
            </div>
            <div className="flex min-w-0 flex-col gap-5">
              {parts.length > 0 && <FloorPlan rows={parts} noun={noun} size={fileSize ?? 0} width={across} onAll={onView && (() => onView('sections'))} {...goes} />}
              <InfoRecords table={sheet.entries} width={across} onAll={inExplorer(sheet.entries.table)} {...goes} />
              {sheet.libraries.length > 0 && (
                <Group title="Libraries">
                  <ul translate="no" className="font-mono text-xs leading-5">
                    {sheet.libraries.map(({ name, versions }) => (
                      <li key={name} className={cn('group/value pl-4 -indent-4 [overflow-wrap:anywhere]', COPIED)}><VisibleText text={name} />{'\u2002'}<span className="text-ink-2"><VisibleText text={versions.join(', ')} /></span>
                        <CopyButton name={name} text={name} data-stop="" tabIndex={-1} className={cn(INLINE, 'indent-0')} /></li>
                    ))}
                  </ul>
                </Group>
              )}
              {sheet.defined.length > 0 && <Group title="Defined versions"><p translate="no" className="select-text font-mono text-xs leading-5 [overflow-wrap:anywhere]"><VisibleText text={sheet.defined.join(', ')} /></p></Group>}
              {sheet.more.map(({ title, facts }) => <Group key={title} title={title}><Facts facts={facts} across={across} {...goes} /></Group>)}
              {sheet.problem && <p className="text-ink-2">Not all notes could be read. {sheet.problem}</p>}
            </div>
          </div>
          {sheet.tables.map(table => <InfoRecords key={table.title} table={table} width={inside} onAll={inExplorer(table.table)} {...goes} />)}
          {extensions && <InfoRecords table={extensions} width={inside} onAll={inExplorer(extensions.table)} {...goes} />}
          {unlisted && <p className="text-ink-2">The plugins could not be listed. {unlisted}</p>}
        </div>
      )}
    </div>
  );
}
