// kept across engine restarts and save as, dropped with the tab.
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
