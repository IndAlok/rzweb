// the content policy of a site can refuse code that was not there from the start.
export function compiled<T>(compile: () => T, kind: string): T {
  try {
    return compile();
  } catch (error) {
    if (!(error instanceof EvalError)) throw error;
    throw new Error(`This site does not allow ${kind}: its content policy lacks 'unsafe-eval'. The person who runs the site can add it.`);
  }
}
