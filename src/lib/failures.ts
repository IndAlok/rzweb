interface Failure { at: string; call: string; message: string }
const failures: Failure[] = [];

// remembered in this window only, for the problem report. call is a fixed name, message can hold names and addresses.
export function noteFailure(call: string, error: unknown) {
  failures.push({ at: new Date().toISOString(), call, message: error instanceof Error ? error.message : String(error) });
  if (failures.length > 20) failures.shift();
}
export const noted = (): readonly Failure[] => failures;
