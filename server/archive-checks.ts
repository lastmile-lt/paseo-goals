const listeners = new Set<(workspaceId: string) => void>();

/** Calls back for each archive check until the returned function is called. */
export function onArchiveCheck(listener: (workspaceId: string) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announceArchiveCheck(workspaceId: string): void {
  for (const listener of listeners) listener(workspaceId);
}
