// Workspace metadata keys of a goal, shared by the app and the daemon side.
export const HOME_KEY = "goals.home";
export const GOAL_KEY = "goals.goal";
/** When the workspace became a goal or joined one. Only workspaces created later join with it. */
export const SINCE_KEY = "goals.since";
/** The goal's own name. Without it the goal shows its main workspace's title. */
export const NAME_KEY = "goals.name";
/** The day ("YYYY-MM-DD", the user's local date) a thread waits for; it waits until that day starts. */
export const WAIT_KEY = "goals.waitUntil";
/** True on a thread the user marked as unread; opening the thread removes it. */
export const UNREAD_KEY = "goals.unread";
/** Names the "Creating…" row that a new workspace takes the place of in the sidebar. */
export const CREATING_KEY = "goals.creating";

/** The code of the plugin's warning that a workspace about to be archived is a goal's main chat. */
export const GOAL_ARCHIVE_WARNING = "goals.archive-goal";

/** Metadata that makes a workspace a goal's main workspace, a task of a goal, or neither. */
export function membership(
  choice: { kind: "home" } | { kind: "task"; goalId: string } | { kind: "none" } | { kind: "removed" },
  since = new Date().toISOString(),
): Record<string, string | boolean | null> {
  switch (choice.kind) {
    case "home":
      return { [HOME_KEY]: true, [GOAL_KEY]: null, [SINCE_KEY]: since };
    case "task":
      return { [HOME_KEY]: null, [GOAL_KEY]: choice.goalId, [SINCE_KEY]: since };
    case "none":
      return { [HOME_KEY]: null, [GOAL_KEY]: null, [SINCE_KEY]: null, [NAME_KEY]: null };
    case "removed":
      // false (not null) keeps the workspace out even when the workspace that created it is in a goal.
      return { [HOME_KEY]: null, [GOAL_KEY]: false, [SINCE_KEY]: null, [NAME_KEY]: null };
  }
}

