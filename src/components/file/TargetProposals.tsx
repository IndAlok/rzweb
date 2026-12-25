import { Check } from '@/components/ui';
import { useAnswer } from '@/hooks';
import { draftOf, type OpeningDraft } from '@/lib/rizin/rawMapping';
import type { TargetPreview } from '@/lib/rizin/targetPreview';
import { lookText, type TargetFacts } from '../../../mcp/src/targetFacts';
import { targetLabel } from '../../../mcp/src/target';

interface Props {
  preview: TargetPreview | null;
  look: NonNullable<TargetFacts['look']>;
  draft: OpeningDraft;
  disabled: boolean;
  onChoose: (draft: OpeningDraft) => void;
}

// what a file without a known header could be. nothing is chosen by itself.
export function TargetProposals({ preview, look, draft, disabled, onChoose }: Props) {
  const possible = !look.kind && (look.order === 'regular' || look.order === 'mixed');
  const answer = useAnswer(preview, possible ? 'proposals' : null, engine => engine.propose());
  const chosen = (wanted: OpeningDraft) => Object.entries(wanted).every(([name, value]) => String(value) === String(draft[name as keyof OpeningDraft]));
  return (
    <section aria-label="Unknown file" className="grid gap-2">
      <p>Rizin does not know this format. {lookText(look)}</p>
      {possible && !answer && <p role="status" className="late text-ink-2">Trying the processors…</p>}
      {answer?.problem && <p role="status">The processors could not be tried. {answer.problem}</p>}
      {answer?.value && !answer.value.length && <p className="text-ink-2">It does not read like the code of any processor. You can still choose one.</p>}
      {!!answer?.value?.length && <ul aria-label="Proposals" className="grid gap-2">
        {answer.value.map(({ target, sure, reasons }) => {
          const wanted = draftOf(target);
          return (
            <li key={targetLabel(target)}>
              <Check type="radio" name="proposal" disabled={disabled} checked={chosen(wanted)} onChange={() => onChoose(wanted)} hint={reasons.join(' ')}
                label={<><b translate="no" className="font-semibold">{targetLabel(target)}</b>{target.base && <> at <span className="font-mono text-xs">{target.base}</span></>}, {sure}</>} />
            </li>
          );
        })}
      </ul>}
    </section>
  );
}
