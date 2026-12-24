import { containers, fileFormats, processors } from './formatList.js';

export { containers, fileFormats, processors };

// what can be opened. every word has to be somewhere in a row.
export function findFormats(filter = '') {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (row: unknown[]) => {
    const text = row.join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  return { fileFormats: fileFormats.filter(fits), processors: processors.filter(fits), containers: containers.filter(fits) };
}
