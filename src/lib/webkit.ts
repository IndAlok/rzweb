// includes every ios browser.
export const isWebKit = () => /AppleWebKit(?!.*Chrom(e|ium)\/)/.test(navigator.userAgent);

// safari before 15 lacks memory.fill. its page dies at the fifth engine.
export const fills = () => WebAssembly.validate(new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 3, 2, 1, 0, 5, 3, 1, 0, 1,
  10, 13, 1, 11, 0, 0x41, 0, 0x41, 0, 0x41, 0, 0xfc, 11, 0, 11]));
