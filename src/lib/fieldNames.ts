const fields = 'input:not([type=file]), select, textarea';

export function watchFieldNames() {
  if (!/Android/.test(navigator.userAgent)) return;
  const words = (label: Node) => {
    const copy = label.cloneNode(true) as Element;
    copy.querySelectorAll(fields + ', [aria-hidden=true]').forEach(node => node.remove());
    return copy.textContent!.trim();
  };
  const name = (field: HTMLInputElement) => {
    const text = field.getAttribute('aria-label') ?? Array.from(field.labels ?? [], words).join(' ');
    if (text && (!field.title || field.dataset.named)) {
      field.title = text;
      field.dataset.named = '';
    }
  };
  new MutationObserver(changes => {
    for (const { type, target, addedNodes } of changes) {
      if (type === 'attributes') { if ((target as Element).matches(fields)) name(target as HTMLInputElement); continue; }
      for (const node of addedNodes) if (node instanceof Element) {
        if (node.matches(fields)) name(node as HTMLInputElement);
        node.querySelectorAll<HTMLInputElement>(fields).forEach(name);
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributeFilter: ['aria-label'] });
}
