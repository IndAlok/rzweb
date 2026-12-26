export function filesOf(why: (command: string) => string | undefined): Promise<Record<string, string>>;
export function isSyntax(command: string): boolean;
