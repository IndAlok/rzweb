// an address as the listing writes it. the zeros in front are only drawn, so that a copy has none.
export const zeros = (address: string, digits: number) => ({ 'data-zeros': '0'.repeat(Math.max(0, digits + 2 - address.length)) });

// for an element with these zeros.
export const AddressText = ({ address }: { address: string }) => <><span className="sr-only">0x</span>{address.slice(2)}</>;
