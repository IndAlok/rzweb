import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';

const root = new URL('../../../../', import.meta.url).pathname;
// these hold code and instructions, not user sentences.
const sources = ['src', 'mcp/src'].flatMap(folder => readdirSync(root + folder, { recursive: true, encoding: 'utf8' })
  .filter(name => /\.tsx?$/.test(name) && !/__tests__|\.d\.ts$|^stores\/scriptStore|^lib\/assistant\/talk/.test(name)).map(name => `${folder}/${name}`));

const verbs = 'lists?|shows?|sets?|adds?|gives?|prints?|creates?|starts?|removes?|finds?|goes|takes?|turns?|prepares|does|draws|puts|makes|undoes|applies|reads|selects|searches|looks|opens|closes|disassembles|assembles|keeps|copies|exchanges|changes|writes|steps|filters|compares|calculates|marks|loads|tells|has|have|search|links|defines|chooses|suggest';
const word = '(?:[a-zA-Z/?%][\\w/?*+.!-]{0,9}|b|/|&)';
const argument = '(?:<[^>]+>|"[^"]*"|\\w[\\w.]*=[\\w.]+|-?\\d\\w*|@|@!\\d+|\\$\\{\\})';
const command = `${word}(?: ${argument}| ${word}(?= <| \\d))*`;
const prose = new RegExp(`(?:^|[.,;:] |\\b(?:and|then|so|until|or) )((?:${command}; )*${command}) (?:also |only )?(?:${verbs})\\b`, 'g');
const used = /\b[Uu]se the ([^\s.]+) command\b/g;
const example = /\b(?:for example|as in|and then|only wait after|counts only after) ([^,]+?)(?=[.,](?:\s|$)| on a | and then |$)/g;
const words = /^(?:``|cpu|[A-Z][a-z]{2,}|It|In|No|To|At|On|An?|If|Is|RzWeb|its|your|by|because|grid|function|paths|graphs|data|magic|plugins|commands|curl|-.*|\d.*|it|that|this|what|which|none|each|one|all|others?|server|page|app|engine|file|they|nothing|click|enter|space|both|some|name|option|also|then|and|or|not|so|only|first|saved|a|an|the|to|as|who|you|text|browser|views?|here|there)$/;

function textsOf(path: string) {
  const texts: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isJsxText(node)) texts.push(node.text);
    if (ts.isTemplateExpression(node)) texts.push(node.head.text + node.templateSpans.map(({ literal }) => '${}' + literal.text).join(''));
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(path, readFileSync(root + path, 'utf8'), ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS));
  return texts.filter(text => / /.test(text));
}

export function namedIn(text: string, path = '') {
  const marked = [...text.matchAll(/`([^`]+)`/g)].map(([, command]) => command);
  // server tools describe fields as commands are described.
  if (/^mcp\/src\/(?:host\/)?tools\.ts$/.test(path)) return marked;
  const plain = text.replace(/`[^`]*`/g, '``');
  return [
    ...marked,
    ...[...plain.matchAll(prose), ...plain.matchAll(example)].map(([, command]) => command).filter(command => !words.test(command.split(' ')[0])),
    ...[...plain.matchAll(used)].map(([, command]) => command).filter(command => command !== '${}'),
  ];
}

export function namedCommands() {
  const named = new Map<string, string>();
  for (const path of sources) for (const text of textsOf(path)) for (const command of namedIn(text, path)) named.set(command, `${path}: ${text.replace(/\s+/g, ' ')}`);
  return named;
}
