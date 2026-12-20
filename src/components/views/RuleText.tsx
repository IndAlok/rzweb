import { useState } from 'react';
import { Button, Dialog, DialogPanel, Field, Input } from '@/components/ui';
import { HiddenNote } from '@/components/ui/HiddenNote';
import { confirmed } from '@/lib/ask';
import { asTyped } from '@/lib/asTyped';
import { reasonOf } from '@/lib/reasons';
import type { RizinInstance } from '@/lib/rizin';
import { projectPath } from '../../../mcp/src/projectFiles';
import { isRuleFile } from '../../../mcp/src/yara';

const example = 'rule header {\n  strings: $magic = { 7f 45 4c 46 }\n  condition: $magic at 0\n}';

export function RuleText({ rizin, taken, file, onClose }: { rizin: RizinInstance; taken: string[]; file?: { path: string; text: string }; onClose: () => void }) {
  const [name, setName] = useState(file?.path ?? 'rules.yar');
  const [text, setText] = useState(file?.text ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ at: 'name' | 'text'; text: string }>();
  const leave = async () => {
    if (!busy && (text === (file?.text ?? '') || await confirmed('Discard these rules?', { accept: 'Discard', danger: true, text: 'They are not in the project yet.' }))) onClose();
  };
  const save = async () => {
    let path = name;
    if (!file) {
      try { path = projectPath(name.trim()); } catch (error) { return setProblem({ at: 'name', text: reasonOf(error) }); }
      if (!isRuleFile(path)) return setProblem({ at: 'name', text: 'The name of a rule file ends in .yar or .yara.' });
      if (taken.includes(path)) return setProblem({ at: 'name', text: `This project has a file ${path}. Choose another name, or edit the rules of that file.` });
    }
    setProblem(undefined);
    setBusy(true);
    try {
      await rizin.projectFiles({ add: [{ path, role: 'data', data: new TextEncoder().encode(text) }] });
      onClose();
    } catch (error) {
      setProblem({ at: 'text', text: reasonOf(error) });
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={open => { if (!open) void leave(); }}>
      <DialogPanel title={file ? 'Edit rules' : 'Write rules'} text="Yara rules are kept as a file of this project. Search with them in the list of files." width="lg"
        className="grid content-start gap-3" submit={() => void save()}
        actions={<>
          <Button type="button" variant="outline" disabled={busy} onClick={() => void leave()}>Cancel</Button>
          <Button type="submit" disabled={busy || !text.trim() || text === file?.text}>{busy ? 'Saving…' : 'Save rules'}</Button>
        </>}>
        <Field label="File name" problem={problem?.at === 'name' && problem.text}>
          {props => <Input {...props} {...asTyped} required disabled={busy || !!file} translate="no" className="font-mono" value={name} onChange={event => setName(event.target.value)} />}
        </Field>
        <Field label="Rules" problem={problem?.at === 'text' && problem.text}>
          {props => <textarea {...props} {...asTyped} autoFocus required rows={14} disabled={busy} translate="no" placeholder={example}
            className="field w-full font-mono text-xs leading-5 low:!h-[50vh]" value={text} onChange={event => setText(event.target.value)} />}
        </Field>
        <HiddenNote text={text} />
      </DialogPanel>
    </Dialog>
  );
}
