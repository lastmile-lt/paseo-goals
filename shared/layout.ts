import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// Sidebar layout choices, kept on this device only.
export const layoutSettings = defineSettings({
  id: "layout",
  scope: "device",
  version: 1,
  schema: z.object({
    /** Goals whose tasks are listed under them in the sidebar, by workspace ref key. */
    expanded: z.array(z.string()).default([]),
    /** Collapsed sidebar sections and project folders. */
    collapsed: z.array(z.string()).default([]),
    /**
     * How the sidebar orders goals: by name, by the latest activity in the goal or its tasks,
     * newest first, or in the order the user dragged them into.
     */
    goalSort: z.enum(["name", "recent", "created", "custom"]).default("name"),
    /** The dragged order of goals, by workspace ref key; goals missing from it come first, newest first. */
    goalOrder: z.array(z.string()).default([]),
    /**
     * The dragged order of tasks, as "<list key>><task key>": the list is the goal's or the parent
     * task's workspace ref key. Only tasks of one list are compared; tasks not placed in their
     * list come after, in the order they joined.
     */
    taskOrder: z.array(z.string()).default([]),
    /**
     * Thread statuses the sidebar's filter hides: "needs", "review", "running", "idle" and
     * "tomorrow" (marked as waiting for tomorrow). Empty shows every status.
     */
    hiddenStatuses: z.array(z.string()).default([]),
  }),
});

export type GoalSort = "name" | "recent" | "created" | "custom";

// The Threads panel's folded sections ("context", "threads"), kept on this device only.
export const panelSettings = defineSettings({
  id: "panel",
  scope: "device",
  version: 1,
  schema: z.object({
    collapsed: z.array(z.string()).default([]),
  }),
});
