// what a panel must remember for its project tab. it stays when the engine restarts or the project is saved
// as a copy, and goes away with the tab.
export function tabState<T>(create: () => T) {
  const states = new WeakMap<object, T>();
  return ({ currentFile }: { currentFile: { tab?: object } | null }): T => {
    const tab = currentFile?.tab;
    if (!tab) return create();
    const state = states.get(tab) ?? create();
    states.set(tab, state);
    return state;
  };
}
