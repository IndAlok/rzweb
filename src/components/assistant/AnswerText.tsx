import { memo, useMemo } from 'react';
import { readAnswer, type Part, type Places } from '@/lib/assistant/answerText';
import type { Address } from '@/lib/rizin/analysisModel';
import { visibleLines, visibleText } from '@/lib/visibleText';

interface Props {
  text: string;
  places: Places;
  open: (address: Address) => void;
}

export const AnswerText = memo(function AnswerText({ text, places, open }: Props) {
  const blocks = useMemo(() => readAnswer(text, places), [text, places]);
  const draw = (parts: Part[]) => parts.map((part, at) => {
    if ('code' in part) return <code key={at} className="font-mono">{visibleText(part.code)}</code>;
    if ('strong' in part) return <strong key={at} className="font-semibold">{visibleText(part.strong)}</strong>;
    if (!('to' in part)) return <span key={at}>{part.text}</span>;
    return <button key={at} type="button" className="font-mono underline underline-offset-2 hover:text-ink-2" onClick={() => open(part.to)}>{visibleText(part.text)}</button>;
  });
  return (
    <div className="space-y-2 [overflow-wrap:anywhere]">
      {blocks.map((block, at) => {
        if (block.kind === 'code') return <pre key={at} tabIndex={0} aria-label="Code" className="overflow-x-auto border border-rule p-2 font-mono text-xs">{visibleLines(block.text)}</pre>;
        if (block.kind === 'head') return <h4 key={at} className="font-semibold">{draw(block.parts)}</h4>;
        if (block.kind === 'text') return <p key={at} className="whitespace-pre-wrap">{draw(block.parts)}</p>;
        if (block.kind === 'table') return <div key={at} className="overflow-x-auto" tabIndex={0} role="region" aria-label="Table">
          <table className="border-collapse text-left align-top text-xs [overflow-wrap:normal]">
            <thead><tr>{block.head.map((cell, column) => <th key={column} scope="col" className="border border-rule px-2 py-1 font-semibold">{draw(cell)}</th>)}</tr></thead>
            <tbody>{block.rows.map((row, line) => <tr key={line}>{row.map((cell, column) => <td key={column} className="border border-rule px-2 py-1">{draw(cell)}</td>)}</tr>)}</tbody>
          </table>
        </div>;
        const items = block.items.map((item, row) => <li key={row}>{draw(item)}</li>);
        return block.from === null ? <ul key={at} className="list-disc space-y-1 pl-6">{items}</ul> : <ol key={at} start={block.from} className="list-decimal space-y-1 pl-6">{items}</ol>;
      })}
    </div>
  );
});
