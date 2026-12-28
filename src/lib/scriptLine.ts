// browsers wrap the source in a function, starting on their line four.
// sent to extension workers as text, so uses nothing outside.
export function lineOf(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  // safari only gives the error's line, without a file for the script.
  const { line, sourceURL } = error as { line?: number; sourceURL?: string };
  const at = line && !sourceURL ? line : Number(/(?:<anonymous>|> AsyncFunction):(\d+):\d+/.exec(error.stack ?? '')?.[1]);
  return at > 3 ? at - 3 : undefined;
}
