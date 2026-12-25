// what a browser does to a page while it translates it: its own nodes take the place of each text, now and after every change.
// the words stay the same, so the suites still find them. kind: fonts (chrome, edge) or texts (safari, firefox).
function translator(kind) {
  const { replaceChild } = Node.prototype;
  const mine = new WeakSet();
  let waiting = [];
  function translate(text) {
    const { parentNode: parent, data } = text;
    if (!parent || mine.has(text) || !/[a-z]/i.test(data) || (parent.closest ?? (() => true)).call(parent, 'script, style, textarea, [translate=no], [contenteditable=true]')) return;
    const copy = document.createTextNode(data);
    mine.add(copy);
    let stand = copy;
    for (let i = 0; kind === 'fonts' && i < 2; i++) {
      const font = document.createElement('font');
      font.style.verticalAlign = 'inherit';
      font.append(stand);
      stand = font;
    }
    replaceChild.call(parent, stand, text);
  }
  function work() {
    const roots = waiting;
    waiting = [];
    for (const root of roots) {
      if (root.nodeType === 3) translate(root);
      else if (root.nodeType === 1 || root.nodeType === 9) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const texts = [];
        while (walker.nextNode()) texts.push(walker.currentNode);
        texts.forEach(translate);
      }
    }
  }
  const later = nodes => {
    if (!waiting.length) setTimeout(work, 30);
    waiting.push(...nodes);
  };
  new MutationObserver(records => later(records.flatMap(({ type, target, addedNodes }) => type === 'characterData' ? [target] : [...addedNodes])))
    .observe(document, { subtree: true, childList: true, characterData: true });
  later([document]);
}
