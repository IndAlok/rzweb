import { StreamLanguage, HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { Decoration, EditorView, MatchDecorator, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view';
import type { Extension } from '@codemirror/state';
import { tags as t } from '@lezer/highlight';
import { javascript } from '@codemirror/lang-javascript';
import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { cssVarHex } from '@/lib/utils';
import type { RizinCommandHelpEntry } from '@/lib/rizin';
import { apiNames, scriptApi, type ScriptLanguage } from '@/lib/rizin/scriptApi';
import { escape, hiddenSign } from '@/lib/visibleText';

export function languageOf(name: string): ScriptLanguage {
  return name.trim().toLowerCase().endsWith('.js') ? 'js' : 'rz';
}

// colours for scripts of rizin commands: comments, commands, addresses, operators, strings and $variables.
const rizinStream = StreamLanguage.define<{ start: boolean }>({
  startState: () => ({ start: true }),
  token(stream, state) {
    if (stream.eatSpace()) return null;
    if (state.start && stream.peek() === '#') {
      stream.skipToEnd();
      return 'comment';
    }
    const atStart = state.start;
    state.start = false;
    if (stream.match(/^0x[0-9a-fA-F]+/)) return 'number';
    if (stream.match(/^\$[a-zA-Z0-9_]+/)) return 'variableName';
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) return 'string';
    if (stream.match(/^;/)) {
      state.start = true;
      return 'operator';
    }
    if (stream.match(/^(@@|@|~|\||>|<)/)) return 'operator';
    if (atStart && stream.match(/^[a-zA-Z._?!/\\][a-zA-Z0-9._?!]*/)) return 'keyword';
    if (stream.match(/^[a-zA-Z._][a-zA-Z0-9._]*/)) return 'atom';
    if (stream.match(/^\d+/)) return 'number';
    stream.next();
    return null;
  },
});

export function languageExtension(language: ScriptLanguage): Extension {
  return language === 'js' ? javascript() : rizinStream;
}

class Escaped extends WidgetType {
  constructor(readonly text: string) { super(); }
  eq(other: Escaped) { return other.text === this.text; }
  toDOM() {
    const span = document.createElement('span');
    span.className = 'cm-escaped';
    span.textContent = this.text;
    return span;
  }
  ignoreEvent() { return false; }
}

const signs = new MatchDecorator({
  regexp: hiddenSign,
  decoration: ([, sign]) => sign ? Decoration.replace({ widget: new Escaped(escape(sign)) }) : null,
});

// a script can look like another one through characters that turn a line around or have no width. they show as escapes.
export const hiddenSigns: Extension = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(view: EditorView) { this.decorations = signs.createDeco(view); }
  update(update: ViewUpdate) { this.decorations = signs.updateDeco(update, this.decorations); }
}, { decorations: value => value.decorations });

// always matches app theme.
export function editorTheme(dark: boolean): Extension {
  const highlight = HighlightStyle.define([
    { tag: t.comment, color: cssVarHex('--ink-3') },
    { tag: [t.keyword, t.operatorKeyword], color: cssVarHex('--ink'), fontWeight: '600' },
    { tag: [t.string, t.special(t.string)], color: cssVarHex('--text') },
    { tag: [t.number, t.bool, t.null], color: cssVarHex('--data') },
    { tag: [t.operator, t.punctuation], color: cssVarHex('--ink-2') },
    { tag: [t.variableName, t.propertyName], color: cssVarHex('--func') },
    { tag: [t.function(t.variableName), t.definition(t.variableName)], color: cssVarHex('--func') },
    { tag: [t.atom, t.labelName], color: cssVarHex('--ink') },
    { tag: [t.typeName, t.className, t.tagName], color: cssVarHex('--ink') },
  ]);

  const view = EditorView.theme(
    {
      '&': { backgroundColor: cssVarHex('--sheet'), color: cssVarHex('--ink'), height: '100%', fontSize: 'var(--code-size)' },
      '&.cm-focused': { outline: 'none' },
      '.cm-scroller': { fontFamily: 'var(--code-font)', lineHeight: 'var(--code-line, 1.55)' },
      '.cm-content': { fontFamily: 'var(--code-font)', caretColor: cssVarHex('--ink') },
      '.cm-cursor, .cm-dropCursor': { borderLeftColor: cssVarHex('--ink') },
      '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
        backgroundColor: cssVarHex('--press'),
      },
      '.cm-gutters': { backgroundColor: cssVarHex('--sheet'), color: cssVarHex('--ink-3'), border: 'none' },
      '.cm-activeLineGutter': { backgroundColor: 'transparent', color: cssVarHex('--ink') },
      '.cm-escaped': { color: cssVarHex('--ink-3') },
      '.cm-activeLine': { backgroundColor: 'transparent' },
      '.cm-panels': { backgroundColor: cssVarHex('--chrome'), color: cssVarHex('--ink'), fontFamily: 'inherit' },
      '.cm-panels.cm-panels-bottom': { borderTop: `1px solid ${cssVarHex('--rule')}` },
      '.cm-panel.cm-search': { fontSize: '13px' },
      '.cm-textfield': { fontSize: '13px', backgroundColor: cssVarHex('--sheet'), border: `1px solid ${cssVarHex('--edge')}`, borderRadius: '3px' },
      '.cm-button': { fontSize: '13px', backgroundImage: 'none', backgroundColor: 'transparent', border: `1px solid ${cssVarHex('--edge')}`, borderRadius: '3px' },
      '.cm-searchMatch, .cm-selectionMatch': { backgroundColor: cssVarHex('--line'), outline: `1px solid ${cssVarHex('--edge')}` },
      '.cm-searchMatch-selected': { backgroundColor: cssVarHex('--ink'), color: cssVarHex('--sheet') },
      '.cm-searchMatch-selected *': { color: 'inherit' },
      '.cm-foldPlaceholder': { backgroundColor: cssVarHex('--line'), border: 'none', color: cssVarHex('--ink-2') },
      '.cm-tooltip': {
        backgroundColor: cssVarHex('--raised'),
        color: cssVarHex('--ink'),
        border: `1px solid ${cssVarHex('--rule')}`,
      },
      '.cm-tooltip-autocomplete ul li[aria-selected]': {
        backgroundColor: cssVarHex('--ink'),
        color: cssVarHex('--sheet'),
      },
    },
    { dark }
  );

  return [view, syntaxHighlighting(highlight)];
}

const RZ_API: Completion[] = apiNames.map(name => ({
  label: 'rz.' + name, type: 'method', detail: scriptApi[name].call.slice(name.length), info: scriptApi[name].gives,
}));

function jsCompletion(context: CompletionContext): CompletionResult | null {
  const dotted = context.matchBefore(/rz\.\w*/);
  if (dotted) {
    return { from: dotted.from, options: RZ_API, validFor: /^rz\.\w*$/ };
  }
  const word = context.matchBefore(/\w+/);
  if (word && word.from !== word.to && /^r/i.test(word.text)) {
    return { from: word.from, options: [{ label: 'rz', type: 'variable', info: 'Synchronous rizin command API' }], validFor: /^\w*$/ };
  }
  return null;
}

// Autocomplete: JS rz API (what we alr used).
export function completionSource(language: ScriptLanguage, catalog: Record<string, RizinCommandHelpEntry>, minChars: number) {
  if (language === 'js') {
    return jsCompletion;
  }
  const options: Completion[] = Object.values(catalog)
    .filter((entry) => entry.name)
    .map((entry) => ({ label: entry.name, type: 'keyword', detail: entry.summary, info: entry.description || entry.args }));
  const floor = Math.max(1, minChars);
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[a-zA-Z._?!/\\][\w._?!]*/);
    if (!word) return null;
    if (!context.explicit && word.to - word.from < floor) return null;
    return { from: word.from, options, validFor: /^[\w._?!/\\]*$/ };
  };
}
