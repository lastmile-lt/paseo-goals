/** Passes each announced value to every listener, such as the open subscriptions of the app. */
export function signal<Value>() {
  const listeners = new Set<(value: Value) => void>();
  return {
    /** Calls back for each value until the returned function is called. */
    on(listener: (value: Value) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    announce(value: Value): void {
      for (const listener of listeners) listener(value);
    },
  };
}
