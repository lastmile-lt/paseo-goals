import type { PluginClientContext } from "@getpaseo/plugin/client";
import { useEffect, useSyncExternalStore } from "react";
import { archiveChecks } from "../shared/archive";
import { subscribeWindowFocus } from "./web";

// Before Paseo archives a workspace it looks for uncommitted work and running agents. In a large
// repository that takes seconds, and until then the app changes nothing, so the archive key seems
// dead. The sidebar marks the workspace from the start of the check instead.

/** How long a mark stays when nothing ends it: the user kept the workspace after Paseo asked. */
const MARK_MS = 15_000;

interface Marks {
  /** Ids of the marked workspaces; a new set on every change. */
  ids: ReadonlySet<string>;
  timers: Map<string, ReturnType<typeof setTimeout>>;
  listeners: Set<() => void>;
}

// Each connected host runs its own copy of this module and hears of its own workspaces, while one
// copy draws the sidebar for all of them, so the copies share the marks.
const shared = globalThis as { [key: symbol]: Marks | undefined };
const marks: Marks = (shared[Symbol.for("paseo-goals.archiving")] ??= {
  ids: new Set(),
  timers: new Map(),
  listeners: new Set(),
});

function setMarks(ids: ReadonlySet<string>): void {
  marks.ids = ids;
  for (const listener of marks.listeners) listener();
}

function unmark(id: string): void {
  clearTimeout(marks.timers.get(id));
  marks.timers.delete(id);
  if (marks.ids.has(id)) setMarks(new Set([...marks.ids].filter((item) => item !== id)));
}

/** Marks the workspaces of this copy's host while Paseo checks them. */
export function watchArchiveChecks(client: PluginClientContext): () => void {
  const stop = client.subscribe(archiveChecks, {}, ({ workspaceId }) => {
    clearTimeout(marks.timers.get(workspaceId));
    marks.timers.set(workspaceId, setTimeout(() => unmark(workspaceId), MARK_MS));
    setMarks(new Set([...marks.ids, workspaceId]));
  });
  return () => stop();
}

const subscribe = (listener: () => void) => {
  marks.listeners.add(listener);
  return () => {
    marks.listeners.delete(listener);
  };
};

/** Ids of the workspaces Paseo is about to archive. */
export function useArchiving(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, () => marks.ids);
}

/** Ends marks: of workspaces that left the sidebar, and of all when Paseo's question is answered. */
export function useArchivingEnd(open: readonly { id: string }[]): void {
  const archiving = useArchiving();
  useEffect(() => {
    for (const id of archiving) if (!open.some((item) => item.id === id)) unmark(id);
  }, [archiving, open]);
  // The question is a window of its own: closing it gives the app its focus back. An archived
  // workspace leaves the sidebar first, so the wait keeps its row from changing back for a moment.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = subscribeWindowFocus(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        for (const id of marks.ids) unmark(id);
      }, 500);
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, []);
}
