export interface FlagName {
  name: string;
  // 0 for a name that only marks a place, such as __bss_start.
  size: number;
}

const isSymbol = ({ name }: FlagName) => /^(?:sym|obj)\./.test(name);

// rizin lists the flags of one address in any order, and another one once a project is reopened.
export const byRank = (a: FlagName, b: FlagName) =>
  Number(b.size > 0) - Number(a.size > 0) || Number(isSymbol(b)) - Number(isSymbol(a)) || (a.name < b.name ? -1 : 1);

// an address can have several names. a name with a size says more than one that something else can have in another build.
export function shareName(a: FlagName[], b: FlagName[]) {
  const sized = [a, b].every(names => names.some(({ size }) => size > 0));
  const known = new Set(a.filter(({ size }) => !sized || size > 0).map(({ name }) => name));
  return b.some(({ name, size }) => (!sized || size > 0) && known.has(name));
}
