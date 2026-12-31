import { useWorkspaces, type PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useMemo, useSyncExternalStore } from "react";
import { creations, type Creation } from "../shared/create";
import { CREATING_KEY } from "../shared/metadata";

// Paseo lists a new workspace once its git worktree is ready, which takes many seconds in a large
// repository. The sidebar shows a row for it from the moment the user sends it instead.

/** How long a row stays when no workspace follows: Paseo does not say that a creation failed. */
const PENDING_MS = 60_000;

interface Pending {
  /** Oldest first; a new array on every change. */
  list: readonly Creation[];
  listeners: Set<() => void>;
}

// Shared by the copies of this module that the connected hosts run, as in archiving.ts.
const shared = globalThis as { [key: symbol]: Pending | undefined };
const pending: Pending = (shared[Symbol.for("paseo-goals.creating")] ??= {
  list: [],
  listeners: new Set(),
});

function setList(list: readonly Creation[]): void {
  pending.list = list;
  for (const listener of pending.listeners) listener();
}

function remove(id: string): void {
  if (pending.list.some((item) => item.id === id)) setList(pending.list.filter((item) => item.id !== id));
}

/** Notes the workspaces this copy's host starts to create. */
export function watchCreations(client: PluginClientContext): () => void {
  const stop = client.subscribe(creations, {}, (creation) => {
    // The same thread sent again after a failure takes the place of the failed one.
    const others = pending.list.filter(
      (item) => item.name !== creation.name || item.goalId !== creation.goalId || item.home !== creation.home,
    );
    setList([...others, creation]);
    setTimeout(() => remove(creation.id), PENDING_MS);
  });
  return () => stop();
}

const subscribe = (listener: () => void) => {
  pending.listeners.add(listener);
  return () => {
    pending.listeners.delete(listener);
  };
};

/** The workspaces being created that Paseo does not list yet. */
export function useCreating(): readonly Creation[] {
  const list = useSyncExternalStore(subscribe, () => pending.list);
  const finished = useWorkspaces({
    where: (item) => list.some(({ id }) => id === item.metadata[CREATING_KEY]),
    groupBy: (item) => String(item.metadata[CREATING_KEY]),
  });
  const creating = useMemo(
    () => list.filter(({ id }) => !finished.some((group) => group.key === id)),
    [list, finished],
  );
  useEffect(() => {
    for (const group of finished) remove(group.key);
  }, [finished]);
  return creating;
}
