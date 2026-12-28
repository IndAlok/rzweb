interface Failure { at: string; call: string; message: string }
const failures: Failure[] = [];

// this window only, for the problem report. call is a fixed name, message may hold names and addresses.
export function noteFailure(call: string, error: unknown) {
  failures.push({ at: new Date().toISOString(), call, message: error instanceof Error ? error.message : String(error) });
  if (failures.length > 20) failures.shift();
}

export function noteShown(call: string, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  const last = failures[failures.length - 1]?.message;
  if (!last || !message.includes(last)) noteFailure(call, message);
}
export const noted = (): readonly Failure[] => failures;
