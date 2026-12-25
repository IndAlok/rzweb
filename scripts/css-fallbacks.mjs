// adds what chrome 87, firefox 78 and safari 14.1 need next to the css that they do not know.
import postcss from 'postcss';

const known = /:(?:is|where)\(/;

// every selector that :is() and :where() stand for.
function spelledOut(selector) {
  const start = known.exec(selector);
  if (!start) return [selector];
  const open = start.index + start[0].length;
  let end = open;
  for (let depth = 1; depth; end++) depth += { '(': 1, ')': -1 }[selector[end]] ?? 0;
  return postcss.list.comma(selector.slice(open, end - 1))
    .flatMap(part => spelledOut(selector.slice(0, start.index) + part + selector.slice(end)));
}

function unlessSupported(node, params, copy) {
  const block = postcss.atRule({ name: 'supports', params: 'not ' + params });
  block.append(copy);
  node.after(block);
}

export default {
  postcssPlugin: 'css-fallbacks',
  OnceExit(root) {
    const decls = [];
    root.walkDecls(decl => { decls.push(decl); });
    for (const decl of decls) {
      const value = decl.value.replace(/(\d)[dls](v[hw])\b/g, '$1$2');
      const before = decl.prev();
      if (value !== decl.value && !(before?.prop === decl.prop && before.value === value)) decl.cloneBefore({ value });
      // with a variable in it, a value that the browser does not know counts all the same and leaves nothing.
      if (value !== decl.value && decl.value.includes('var(')) {
        const rule = decl.parent.clone({ nodes: [] });
        rule.append(decl.clone());
        const block = postcss.atRule({ name: 'supports', params: '(height: 100dvh)' });
        block.append(rule);
        decl.parent.after(block);
        decl.remove();
        continue;
      }
      if (decl.prop === 'overflow-wrap' && decl.value === 'anywhere') {
        const rule = decl.parent.clone({ nodes: [] });
        rule.append({ prop: 'word-break', value: 'break-word' });
        unlessSupported(decl.parent, '(overflow-wrap: anywhere)', rule);
      }
    }
    const rules = [];
    root.walkRules(rule => { if (/:(?:is|where)\(|:focus-visible/.test(rule.selector)) rules.push(rule); });
    for (const rule of rules) {
      const plain = rule.selectors.filter(selector => !known.test(selector));
      if (plain.length && plain.length < rule.selectors.length) {
        rule.cloneBefore({ selectors: plain });
        rule.selectors = rule.selectors.filter(selector => known.test(selector));
      }
      const focus = rule.selectors.map(selector => selector.replace(/(^|[^\\]):focus-visible/g, '$1:focus'));
      if (focus.join() !== rule.selectors.join()) unlessSupported(rule, 'selector(:focus-visible)', rule.clone({ selectors: focus }));
      if (known.test(rule.selector)) unlessSupported(rule, 'selector(:is(a))', rule.clone({ selectors: rule.selectors.flatMap(spelledOut) }));
    }
    root.walkAtRules('container', query => {
      const width = query.params.slice(query.params.indexOf('('));
      unlessSupported(query, '(container-type: inline-size)', query.clone({ name: 'media', params: width }));
    });
  },
};
