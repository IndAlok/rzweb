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
    <section aria-label="Unknown file" className="space-y-2 border-l-2 border-rule pl-3">
      <p>Rizin does not know this format. {lookText(look)}</p>
      {possible && !answer && <p role="status" className="text-ink-2">Trying the processors…</p>}
      {answer?.problem && <p role="status">The processors could not be tried. {answer.problem}</p>}
      {answer?.value && !answer.value.length && <p>It does not read like the code of any processor. You can still choose one.</p>}
      {!!answer?.value?.length && <ul aria-label="Proposals" className="space-y-1">
        {answer.value.map(({ target, sure, reasons }) => {
          const wanted = draftOf(target);
          return (
            <li key={targetLabel(target)}>
              <label className="flex items-baseline gap-2">
                <input type="radio" name="proposal" className="shrink-0 translate-y-0.5" disabled={disabled} checked={chosen(wanted)} onChange={() => onChoose(wanted)} />
                <span className="min-w-0">
                  <strong>{targetLabel(target)}{target.cpu && `, ${target.cpu}`}</strong>{target.base && <> at <span className="font-mono">{target.base}</span></>}, {sure}
                  <span className="block text-ink-2">{reasons.join(' ')}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>}
    </section>
  );
}
