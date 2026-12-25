// a browser that translates the page puts nodes of its own in the place of text that react still holds. before react changes
// such an element again it gets back what react put into it, and the browser translates the new text.

const fromReact = (node: Node) => Object.keys(node).some(key => key.startsWith('__react'));
const heldText = (node: Node) => node.nodeType === Node.TEXT_NODE && fromReact(node);

const changed = new WeakSet<Node>();
const changes = ['insertBefore', 'removeChild', 'appendChild'] as const;

// the children before these changes, which are all of the same element.
function childrenBefore(records: MutationRecord[]) {
  const nodes = [...records[0].target.childNodes] as Node[];
  for (const { addedNodes, removedNodes, nextSibling } of records.reverse()) {
    const at = addedNodes.length ? nodes.indexOf(addedNodes[0]) : nextSibling ? nodes.indexOf(nextSibling) : nodes.length;
    nodes.splice(at, addedNodes.length, ...removedNodes);
  }
  return nodes;
}

function guard(element: Node, nodes: Node[]) {
  const texts = nodes.filter(heldText);
  const giveBack = () => {
    changed.delete(element);
    for (const name of changes) delete (element as Partial<Node>)[name];
    for (const text of texts) delete (text as Partial<Node>).nodeValue;
    for (const node of [...element.childNodes]) if (!nodes.includes(node)) node.remove();
    nodes.forEach((node, at) => { if (element.childNodes[at] !== node) element.insertBefore(node, element.childNodes[at] ?? null); });
  };
  changed.add(element);
  for (const name of changes) {
    Object.defineProperty(element, name, { configurable: true, value: (...given: [Node, Node]) => {
      giveBack();
      return element[name](...given);
    } });
  }
  for (const text of texts) {
    Object.defineProperty(text, 'nodeValue', { configurable: true, get: () => (text as Text).data, set(value: string) {
      giveBack();
      text.nodeValue = value;
    } });
  }
}

export function watchTranslation() {
  new MutationObserver(records => {
    if (!records.some(({ target, removedNodes }) => !changed.has(target) && [...removedNodes].some(heldText))) return;
    const byElement = new Map<Node, MutationRecord[]>();
    for (const record of records) {
      const list = byElement.get(record.target);
      if (list) list.push(record);
      else byElement.set(record.target, [record]);
    }
    for (const [element, own] of byElement) {
      if (changed.has(element) || !own.some(({ removedNodes }) => [...removedNodes].some(heldText))) continue;
      // react knows every node that it adds.
      const added = own.flatMap(({ addedNodes }) => [...addedNodes]);
      if (added.length && !added.some(fromReact)) guard(element, childrenBefore(own));
    }
  }).observe(document, { childList: true, subtree: true });
}
