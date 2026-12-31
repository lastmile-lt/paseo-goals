import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

// Sidebar layout choices, kept on this device only.
export const layoutSettings = defineSettings({
  id: "layout",
  scope: "device",
  // Raise the version with every field added. The copies of this plugin on all connected hosts share
  // these settings, and the app keeps one reading of them per version: a copy that does not know a
  // field drops it for the others too. A copy with a lower version leaves the settings alone.
  version: 3,
  migrate: (values) => values,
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
    /** Whether threads show the machine they are on, when more than one is connected. */
    showMachines: z.boolean().default(true),
  }),
});

export type GoalSort = "name" | "recent" | "created" | "custom";
