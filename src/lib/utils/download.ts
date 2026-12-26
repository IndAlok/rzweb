import { straightName } from '../../../mcp/src/names';

function save(href: string, name: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = straightName(name);
  document.body.appendChild(link);
  link.click();
  link.remove();
}

export function downloadBytes(data: Uint8Array | Blob, name: string) {
  const blob = new Blob([data as BlobPart], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  save(url, name);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// a file of this site in a new window, or saved where the browser opens none.
export function openText(name: string) {
  if (!window.open(name, '_blank')) save(name, name);
}
