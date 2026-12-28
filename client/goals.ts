import type { PluginClientContext } from "@getpaseo/plugin/client";
import type { PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";

// A goal is a workspace marked as the goal's main workspace (its lead chat). Workspaces that work
// on the goal store the main workspace's id. Both live in workspace metadata on the daemon, so
// every device sees the same goals.
export { GOAL_KEY, HOME_KEY, NAME_KEY, SINCE_KEY, UNREAD_KEY, WAIT_KEY, membership } from "../shared/metadata";
import { GOAL_KEY, HOME_KEY, NAME_KEY, SINCE_KEY, UNREAD_KEY, WAIT_KEY, membership } from "../shared/metadata";

type Snapshot = Pick<PluginWorkspaceSnapshot, "id" | "metadata">;

export function isHome(workspace: Snapshot): boolean {
  return workspace.metadata[HOME_KEY] === true;
}

/** The goal a workspace belongs to: its own id for a main workspace, else the stored goal id. */
export function goalIdOf(workspace: Snapshot): string | null {
  if (isHome(workspace)) return workspace.id;
  const value = workspace.metadata[GOAL_KEY];
  return typeof value === "string" ? value : null;
}

/** A task of the goal, without the goal's main workspace. */
export function isTaskOf(
  workspace: PluginWorkspaceSnapshot,
  hostId: string,
  goalId: string,
): boolean {
  return (
    workspace.hostId === hostId &&
    !isHome(workspace) &&
    workspace.metadata[GOAL_KEY] === goalId &&
    isVisible(workspace)
  );
}

export function isVisible(workspace: Pick<PluginWorkspaceSnapshot, "background" | "archivingAt">) {
  return !workspace.background && !workspace.archivingAt;
}

export function displayName(workspace: Pick<PluginWorkspaceSnapshot, "title" | "name">): string {
  return workspace.title ?? workspace.name;
}

/** A goal's name: its own name, else its main workspace's title. */
export function goalName(
  workspace: Pick<PluginWorkspaceSnapshot, "title" | "name" | "metadata">,
): string {
  const name = workspace.metadata[NAME_KEY];
  return typeof name === "string" && name.trim() ? name : displayName(workspace);
}

/** Metadata that renames a goal; an empty name goes back to the main workspace's title. */
export function renameMetadata(name: string): Record<string, string | null> {
  const trimmed = name.trim();
  return { [NAME_KEY]: trimmed ? trimmed : null };
}

export function byName(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number {
  return displayName(a).localeCompare(displayName(b));
}

export function byGoalName(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number {
  return goalName(a).localeCompare(goalName(b));
}

export function byRecent(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number {
  return activityTime(b) - activityTime(a);
}

/** Goals started last first: when the workspace became a goal, else when it was created. */
export function byGoalStart(a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot): number {
  return goalStart(b) - goalStart(a);
}

function goalStart(workspace: PluginWorkspaceSnapshot): number {
  const since = workspace.metadata[SINCE_KEY];
  return Date.parse(typeof since === "string" ? since : (workspace.createdAt ?? "")) || 0;
}

export function activityTime(
  workspace: Pick<PluginWorkspaceSnapshot, "statusEnteredAt" | "lastPromptAt" | "createdAt">,
): number {
  const value = workspace.statusEnteredAt ?? workspace.lastPromptAt ?? workspace.createdAt;
  return value ? Date.parse(value) || 0 : 0;
}

export type Bucket = "needs" | "review" | "running" | "idle";

export function bucketOf(indicator: WorkspaceIndicator): Bucket {
  if (indicator === "needs_input" || indicator === "failed") return "needs";
  if (indicator === "attention") return "review";
  if (indicator === "running" || indicator === "waiting") return "running";
  return "idle";
}

/** Whether the user marked the thread as unread from its menu. */
export function isMarkedUnread(workspace: Pick<PluginWorkspaceSnapshot, "metadata">): boolean {
  return workspace.metadata[UNREAD_KEY] === true;
}

/** The state to show for a thread: Paseo's own, except that an idle one marked as unread is unread. */
export function indicatorOf(
  workspace: Pick<PluginWorkspaceSnapshot, "indicator" | "metadata">,
): WorkspaceIndicator {
  return isMarkedUnread(workspace) && bucketOf(workspace.indicator) === "idle"
    ? "attention"
    : workspace.indicator;
}

export function relativeTime(epochMs: number, now: number): string {
  if (!epochMs) return "";
  const minutes = Math.max(0, Math.round((now - epochMs) / 60_000));
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  return `${Math.round(days / 30)}mo`;
}

// What the New workspace screen should preselect when a sidebar button opened it. Each host runs
// its own copy of this module; the field takes an intent only for its own host and project.
export type GoalIntent = { hostId: string; projectId: string } & (
  | { kind: "new" }
  | { kind: "task"; goalId: string }
);
let pendingIntent: { intent: GoalIntent; at: number } | null = null;
const INTENT_TTL_MS = 30_000;
const intentListeners = new Set<() => void>();

export function setPendingIntent(intent: GoalIntent | null): void {
  pendingIntent = intent ? { intent, at: Date.now() } : null;
  // After the caller's navigation, so a New workspace screen that switches project sees it.
  setTimeout(() => {
    for (const listener of intentListeners) listener();
  }, 0);
}

/** Lets a New workspace field that is already on screen pick up a new intent. */
export function subscribeIntent(listener: () => void): () => void {
  intentListeners.add(listener);
  return () => intentListeners.delete(listener);
}

/** The intent for this host and project, if a button set it moments ago. */
export function takePendingIntent(hostId: string, projectId: string | null): GoalIntent | null {
  const pending = pendingIntent;
  if (!pending) return null;
  if (Date.now() - pending.at >= INTENT_TTL_MS) {
    pendingIntent = null;
    return null;
  }
  if (pending.intent.hostId !== hostId || pending.intent.projectId !== projectId) return null;
  pendingIntent = null;
  return pending.intent;
}

let pluginClient: PluginClientContext | null = null;

export function setPluginClient(client: PluginClientContext | null): void {
  pluginClient = client;
}

/** Shows the goal's Threads panel in the workspace's Explorer. Wide layouts only. */
export function showThreads(workspaceId: string): void {
  if (!pluginClient) return;
  try {
    const layout = pluginClient.workspaceLayout(workspaceId);
    const state = layout.get();
    const existing = state.tabs.find((tab) => tab.panelId.endsWith("/threads"));
    // The user moved Threads into a main pane: leave it there rather than covering the chat.
    if (existing && state.panes.some((pane) => pane.id === existing.paneId && pane.kind === "main"))
      return;
    layout.open({ panelId: "threads" }, { placement: { type: "explorer" } });
    layout.explorer.show();
  } catch {
    // The workspace is on another host or not loaded yet; opening it is enough.
  }
}

// Actions shared by the panel, the Command Center and the /goal command.
type Paseo = import("@getpaseo/plugin/client").PluginPaseoApi;

/**
 * Reopens the idle top-level agents of a workspace so they get, drop or update the goal lead's
 * instructions. Agents with live background work (a dev server, a watcher) are left alone, as
 * reopening could stop it; they pick the change up on their next session open.
 */
async function reopenIdleAgents(paseo: Paseo, workspaceId: string): Promise<void> {
  const { entries } = await paseo.agents.list({ filter: { workspaceId } });
  await Promise.all(
    entries
      .filter(
        ({ agent }) =>
          agent.status === "idle" &&
          !agent.background &&
          !agent.internal &&
          !agent.labels?.["paseo.parent-agent-id"] &&
          !(agent.backgroundWork && (agent.backgroundWork as { count?: number }).count),
      )
      .map(({ agent }) =>
        paseo.agents
          .ref(agent.id)
          .reload()
          .catch((error: unknown) => console.error("[goals] could not reopen an agent", error)),
      ),
  );
}

/** Renames a goal and its main chat; its lead agents reopen to use the new name. */
export async function renameGoal(paseo: Paseo, goalId: string, name: string): Promise<void> {
  const workspace = paseo.workspaces.ref(goalId);
  await workspace.setMetadata(renameMetadata(name));
  // The main chat carries the goal's name, so the Threads list and the sidebar agree.
  if (name.trim()) await workspace.setTitle(name.trim());
  await reopenIdleAgents(paseo, goalId);
}

export async function makeGoal(paseo: Paseo, workspaceId: string): Promise<void> {
  await paseo.workspaces.ref(workspaceId).setMetadata(membership({ kind: "home" }));
  await reopenIdleAgents(paseo, workspaceId);
}

export async function joinGoal(
  paseo: Paseo,
  workspace: Pick<PluginWorkspaceSnapshot, "id" | "metadata">,
  goalId: string,
): Promise<void> {
  await paseo.workspaces.ref(workspace.id).setMetadata(membership({ kind: "task", goalId }));
  if (isHome(workspace)) await reopenIdleAgents(paseo, workspace.id);
}

export async function leaveGoal(
  paseo: Paseo,
  workspace: Pick<PluginWorkspaceSnapshot, "id" | "metadata">,
): Promise<void> {
  await paseo.workspaces.ref(workspace.id).setMetadata(membership({ kind: "removed" }));
  if (isHome(workspace)) await reopenIdleAgents(paseo, workspace.id);
}

/** A day as "YYYY-MM-DD" in the user's time zone. */
function localDay(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whether a thread's stored wait day (its `goals.waitUntil`) is still to come. */
export function isWaiting(waitUntil: unknown, now: number): boolean {
  return typeof waitUntil === "string" && waitUntil > localDay(new Date(now));
}

/**
 * Marks a thread as waiting for tomorrow, or, when it already waits, clears the mark.
 * `current` is the thread's stored `goals.waitUntil`.
 */
export async function toggleWaiting(paseo: Paseo, target: string | WorkspaceRefLike, current: unknown): Promise<void> {
  const now = new Date();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const waitUntil = isWaiting(current, now.getTime()) ? null : localDay(tomorrow);
  await paseo.workspaces.ref(target).setMetadata({ [WAIT_KEY]: waitUntil });
}

/**
 * Marks a thread as unread, or as read again. The mark is the plugin's own: Paseo 0.22.4 has no call
 * for plugins that sets its unread state.
 */
export async function setUnread(paseo: Paseo, target: string | WorkspaceRefLike, unread: boolean): Promise<void> {
  await paseo.workspaces.ref(target).setMetadata({ [UNREAD_KEY]: unread ? true : null });
}

export interface GoalSummary {
  id: string;
  name: string;
}

/** The goals of the host, read from the daemon (for callbacks that cannot use hooks). */
export async function listGoals(paseo: Paseo): Promise<GoalSummary[]> {
  const goals: GoalSummary[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page += 1) {
    const result = await paseo.workspaces.list({ page: { limit: 200, ...(cursor ? { cursor } : {}) } });
    for (const workspace of result.entries) {
      const metadata = workspace.metadata ?? {};
      if (metadata[HOME_KEY] !== true) continue; // The list holds active workspaces only.
      goals.push({
        id: workspace.id,
        name: goalName({ title: workspace.title ?? null, name: workspace.name, metadata }),
      });
    }
    cursor = result.pageInfo.nextCursor ?? undefined;
    if (!cursor) break;
  }
  return goals;
}

/** The goal a typed name means: an exact name, else the only name that starts with or contains it. */
export function findGoal(goals: GoalSummary[], query: string): GoalSummary | "ambiguous" | null {
  const needle = query.trim().toLowerCase();
  const exact = goals.filter((goal) => goal.name.toLowerCase() === needle);
  if (exact.length === 1) return exact[0];
  for (const test of [
    (name: string) => name.startsWith(needle),
    (name: string) => name.includes(needle),
  ]) {
    const found = goals.filter((goal) => test(goal.name.toLowerCase()));
    if (found.length === 1) return found[0];
    if (found.length > 1) return "ambiguous";
  }
  return exact.length > 1 ? "ambiguous" : null;
}

// Cmd+1..9: the sidebar publishes its first nine visible rows; the actions jump to them.
export const JUMP_SLOTS = 9;
/**
 * Active while the goals sidebar is mounted. A scoped keybinding outranks Paseo's own
 * Cmd+1..9 "Jump to workspace", which would otherwise open its own Nth workspace.
 */
export const JUMP_SCOPE = "sidebar";
/** Action ids are lowercase words joined by dots, so a slot is spelled "row1", not "1". */
export const jumpActionId = (slot: number) => `jump.row${slot}`;
/** Cmd with any number key, matched by the key's place on the keyboard, for any layout. */
export const JUMP_ANY_ACTION = "jump.by-key";

/**
 * The number key (1–9) of the key press being handled, by its place on the keyboard, or null.
 * Paseo runs a shortcut's action while it handles the key press, so the browser's current event is
 * that press. Native apps have no current event and no Cmd+number.
 */
export function pressedDigit(): number | null {
  const event = (globalThis as { event?: { type?: unknown; code?: unknown } }).event;
  if (event?.type !== "keydown" || typeof event.code !== "string") return null;
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(event.code);
  return match ? Number(match[1]) : null;
}
/** Cmd+] and Cmd+[: the next and previous rows of the goals sidebar, in the same scope. */
export const NEXT_ROW_ACTION = "row.next";
export const PREVIOUS_ROW_ACTION = "row.previous";

let jumpTargets: readonly WorkspaceRefLike[] = [];
let jumpSlots: readonly WorkspaceRefLike[] = [];
let jumpCurrent: number | null = null;
let jumpOpen: ((target: WorkspaceRefLike) => void) | null = null;
type WorkspaceRefLike = import("@getpaseo/plugin/client").WorkspaceRef;

/**
 * The sidebar's threads as shown, top to bottom; the open row's place among them; and the threads
 * Cmd+1 to Cmd+9 open, in order. The place is the open thread's index, or, when the open row is not
 * one of them (a goal), the number of threads above it less a half; null when no row is open.
 */
export function setJumpTargets(
  targets: readonly WorkspaceRefLike[],
  open: ((target: WorkspaceRefLike) => void) | null,
  current: number | null = null,
  numbered: readonly WorkspaceRefLike[] = targets,
): void {
  jumpTargets = targets;
  jumpSlots = numbered;
  jumpOpen = open;
  jumpCurrent = current;
}

export function jumpTo(slot: number): void {
  const target = slot <= JUMP_SLOTS ? jumpSlots[slot - 1] : undefined;
  if (target && jumpOpen) jumpOpen(target);
}

/**
 * Opens the thread `delta` threads below the open row (above it when negative), going round at the
 * ends. From a goal, the next thread is the first one below it and the previous the last one above.
 */
export function stepRow(delta: number): void {
  const count = jumpTargets.length;
  if (!count || !jumpOpen) return;
  let index: number;
  if (jumpCurrent === null) index = delta > 0 ? 0 : count - 1;
  else if (Number.isInteger(jumpCurrent)) index = jumpCurrent + delta;
  else index = delta > 0 ? Math.ceil(jumpCurrent) + delta - 1 : Math.floor(jumpCurrent) + delta + 1;
  jumpOpen(jumpTargets[((index % count) + count) % count]);
}
