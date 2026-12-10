export const languages: Record<'c' | 'c++' | 'rust', number>;
export const kinds: ('struct' | 'union' | 'enum' | 'typedef')[];
export function namedTypes(rows: { name: string; kind: string }[], options?: { language?: string; whole?: boolean }): Uint8Array;
