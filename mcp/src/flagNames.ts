export interface FlagName {
  name: string;
  size: number;
}

const isSymbol = ({ name }: FlagName) => /^(?:sym|obj)\./.test(name);

// rizin lists the flags of an address in any order, which can change on reopen.
export const byRank = (a: FlagName, b: FlagName) =>
  Number(b.size > 0) - Number(a.size > 0) || Number(isSymbol(b)) - Number(isSymbol(a)) || (a.name < b.name ? -1 : 1);

// a name with a size says more than one that may belong to something else in another build.
export function shareName(a: FlagName[], b: FlagName[]) {
  const sized = [a, b].every(names => names.some(({ size }) => size > 0));
  const known = new Set(a.filter(({ size }) => !sized || size > 0).map(({ name }) => name));
  return b.some(({ name, size }) => (!sized || size > 0) && known.has(name));
}
