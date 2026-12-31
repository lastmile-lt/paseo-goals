import {
  defineAgentTool,
  type PluginArchiveWarning,
  type PluginHookWorkspace,
  type PluginServerContext,
} from "@getpaseo/plugin/server";
import { z } from "zod";
import { GOAL_ARCHIVE_WARNING, GOAL_KEY, HOME_KEY, NAME_KEY, membership } from "../shared/metadata";
import { formatNotes, readNotes, toMetadata, withNote } from "../shared/notes";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1] extends { paseo: infer P }
  ? P
  : never;
type Workspace = NonNullable<Awaited<ReturnType<ReturnType<Paseo["workspaces"]["ref"]>["refresh"]>>>;

export interface GoalPlace {
  role: "main" | "task";
  home: Workspace;
  workspace: Workspace;
}

export function goalNameOf(home: Pick<Workspace, "metadata"> & { title?: string | null; name: string | null }): string {
  const name = home.metadata?.[NAME_KEY];
  return typeof name === "string" && name.trim() ? name : (home.title ?? home.name ?? "this goal");
}

function taskName(workspace: Workspace): string {
  return workspace.title ?? workspace.name ?? "a task";
}

async function read(paseo: Paseo, workspaceId: string): Promise<Workspace | null> {
  return paseo.workspaces
    .ref(workspaceId)
    .refresh()
    .catch(() => null);
}

/** Whether a workspace is a goal's main workspace or works on a goal, with the goal's main workspace. */
export async function goalPlaceOf(paseo: Paseo, workspaceId: string): Promise<GoalPlace | null> {
  const workspace = await read(paseo, workspaceId);
  if (!workspace) return null;
  if (workspace.metadata?.[HOME_KEY] === true) return { role: "main", home: workspace, workspace };
  const goalId = workspace.metadata?.[GOAL_KEY];
  if (typeof goalId !== "string") return null;
  const home = await read(paseo, goalId);
  if (!home || home.metadata?.[HOME_KEY] !== true) return null;
  return { role: "task", home, workspace };
}

/**
 * What Paseo tells the user before it archives a goal's main chat, so it asks first however the
 * archive starts: a key, a menu, the command line or an agent. Nothing for any other workspace.
 */
export async function goalArchiveWarnings(
  paseo: Paseo,
  workspace: PluginHookWorkspace,
): Promise<{ warnings: PluginArchiveWarning[] } | undefined> {
  if (workspace.metadata[HOME_KEY] !== true) return;
  const { entries } = await paseo.workspaces.list({ page: { limit: 200 } });
  const open = entries.filter(
    (item) => item.metadata?.[GOAL_KEY] === workspace.id && item.metadata?.[HOME_KEY] !== true && !item.archivingAt,
  ).length;
  const threads =
    open === 0 ? "" : open === 1 ? " Its open thread will move to Projects." : ` Its ${open} open threads will move to Projects.`;
  return {
    warnings: [
      { code: GOAL_ARCHIVE_WARNING, message: `This is the goal "${goalNameOf(workspace)}", not one of its threads.${threads}` },
    ],
  };
}

export const CREATE_TASK = "create_goal_task";
export const READ_CONTEXT = "read_goal_context";
export const SAVE_LINK = "save_goal_link";

const LINK_RULES = `The goal context holds links to the goal's key documents: design docs, Linear issues, PRs. When you create or find one that matters to the whole goal, save it with ${SAVE_LINK}: its address, a short title (such as "PR #123" or "ABC-123") and one short line on what it is. Skip a link the goal context already has. Do not save decisions, findings or progress there.`;

/** Instructions for the agents of a goal's main workspace, on every session open. */
export function mainInstructions(place: GoalPlace): string {
  return [
    `This is the main chat of the goal "${goalNameOf(place.home)}" in Paseo. It stands for the goal and starts its threads; it does not coordinate them.`,
    `When the user asks for work (a code change, an investigation, an analysis, a review, a fix), call ${CREATE_TASK}, once for each independent piece of work. Give each thread a short title and a complete prompt: what to do, the context from this conversation it needs (the thread's agent cannot see this chat) and the rules it must follow. Do not ask it to report back here: its agent reports to the user in its own thread.`,
    "After starting threads, tell the user in one or two lines which ones you started. That ends your part: do not check on them, wait for them, subscribe to them or send them messages, unless the user asks you to in this chat.",
    "Do not do the work yourself (edit files, run builds or tests, investigate code) unless the user explicitly asks you to in this chat.",
    `You may answer questions about the goal from the goal context. ${READ_CONTEXT} shows the current context and the goal's threads with their state.`,
    LINK_RULES,
    "",
    "Goal context:",
    formatNotes(readNotes(place.home.metadata?.["goals.notes"])),
  ].join("\n");
}

/** Instructions for the agents of a goal's task workspace, on every session open. */
export function taskInstructions(place: GoalPlace): string {
  return [
    `You work on the task "${taskName(place.workspace)}" of the goal "${goalNameOf(place.home)}" in Paseo. ${READ_CONTEXT} shows the goal's latest context and its other tasks.`,
    'Report only to the user, in this thread. The goal has no lead or coordinator: do not message or report to its main chat or its other threads, and do not write anything meant for them in your replies (such as a "For the lead" line), even when the first message or an earlier reply does. Only the user can ask for that, in this thread. When you need background the goal context does not give, ask the user.',
    LINK_RULES,
    "",
    "Goal context:",
    formatNotes(readNotes(place.home.metadata?.["goals.notes"])),
  ].join("\n");
}

async function requirePlace(paseo: Paseo, workspaceId: string | null): Promise<GoalPlace> {
  const place = workspaceId ? await goalPlaceOf(paseo, workspaceId) : null;
  if (!place) throw new Error("This agent's workspace is not part of a goal.");
  return place;
}

/**
 * A task agent's config from the main chat's agent: the provider and model in Paseo's
 * "provider/model" form (the provider's default model when it has none), and its permission mode.
 */
async function taskConfig(
  paseo: Paseo,
  agentId: string,
  provider: string,
): Promise<{ provider: string; modeId?: string }> {
  const main = (await paseo.agents.ref(agentId).refresh())?.agent ?? null;
  const mode = main?.currentModeId ? { modeId: main.currentModeId } : {};
  if (main?.model) return { provider: `${provider}/${main.model}`, ...mode };
  const { models } = await paseo.providers.listModels(provider);
  const model = models?.find((item) => item.isDefault)?.id ?? models?.[0]?.id;
  if (!model) throw new Error(`No model is available for ${provider}.`);
  return { provider: `${provider}/${model}`, ...mode };
}

export const createGoalTask = defineAgentTool({
  name: CREATE_TASK,
  title: "Create a goal task",
  description:
    "Start a task of this goal: a new git worktree workspace with its own agent, which does the work and reports to the user in its own thread, not here. Returns the task's workspace id.",
  input: z.object({
    title: z.string().min(1).max(80).describe(
        'What the task is about in 3 to 6 words, specific enough to tell it apart from the goal\'s other tasks: the feature, bug, service or customer and what about it, such as "Refund split between cards", not the kind of work ("Design doc", "Post-release check"). No leading verb or issue number. Shown in the goal\'s list of threads',
      ),
    prompt: z
      .string()
      .min(1)
      .describe(
        "Complete instructions for the task's agent: the request, the rules to follow and the context it needs from this conversation, which it cannot see. Do not ask it to report back to this chat.",
      ),
    branchName: z.string().optional().describe("Optional name of the new git branch"),
  }),
  async execute({ title, prompt, branchName }, { agent, paseo }) {
    const place = await requirePlace(paseo, agent.workspaceId);
    if (place.role !== "main") throw new Error("Only the goal's main chat starts tasks.");
    const config = await taskConfig(paseo, agent.id, agent.provider);
    const workspace = await paseo.workspaces.create({
      title,
      callerAgentId: agent.id,
      metadata: membership({ kind: "task", goalId: place.home.id }),
      source: { kind: "worktree", cwd: agent.cwd, action: "branch-off", ...(branchName ? { branchName } : {}) },
    });
    try {
      await workspace.agents.create({ config, prompt });
      return {
        text: `Started task "${title}" for ${goalNameOf(place.home)}: workspace ${workspace.id}.`,
        structuredContent: { workspaceId: workspace.id, title },
      };
    } catch (error) {
      // Leave no empty worktree behind.
      await workspace.archive().catch(() => undefined);
      throw error;
    }
  },
});

export const readGoalContext = defineAgentTool({
  name: READ_CONTEXT,
  title: "Read the goal context",
  description: "The goal's name, its recorded context, and its tasks with their state.",
  input: z.object({}),
  async execute(_input, { agent, paseo }) {
    const place = await requirePlace(paseo, agent.workspaceId);
    const { entries } = await paseo.workspaces.list({ page: { limit: 200 } });
    const tasks = entries
      .filter((item) => item.metadata?.[GOAL_KEY] === place.home.id && item.metadata?.[HOME_KEY] !== true)
      .map((item) => `- ${item.title ?? item.name} (${item.status}, workspace ${item.id})`);
    return {
      text: [
        `Goal: ${goalNameOf(place.home)} (main workspace ${place.home.id})`,
        "",
        "Context:",
        formatNotes(readNotes(place.home.metadata?.["goals.notes"])),
        "",
        "Tasks:",
        tasks.length ? tasks.join("\n") : "No tasks yet.",
      ].join("\n"),
    };
  },
});

export const saveGoalLink = defineAgentTool({
  name: SAVE_LINK,
  title: "Save a link to the goal context",
  description: `Save a link to one of the goal's key documents. ${LINK_RULES}`,
  input: z.object({
    url: z
      .string()
      .max(300)
      .regex(/^https?:\/\/\S+$/, "A web address starting with https://")
      .describe("The document's web address"),
    title: z.string().min(1).max(60).describe('A short title, such as "PR #123", "ABC-123" or "Design doc"'),
    description: z.string().min(1).max(200).describe("One short line on what the document is"),
  }),
  async execute({ url, title, description }, { agent, paseo }) {
    const place = await requirePlace(paseo, agent.workspaceId);
    const home = (await read(paseo, place.home.id)) ?? place.home;
    const source = place.role === "main" ? "main chat" : taskName(place.workspace);
    // Brackets in the title and ")" in the address would end the Markdown link early.
    const name = title.replace(/[[\]]/g, "").trim() || "Link";
    const link = `[${name}](${url.replace(/\)/g, "%29")}): ${description.trim()}`;
    const notes = withNote(readNotes(home.metadata?.["goals.notes"]), link, source, place.workspace.id);
    await paseo.workspaces.ref(home.id).setMetadata(toMetadata(notes));
    return { text: `Saved to the context of ${goalNameOf(home)}.` };
  },
});

export const MAIN_TOOLS = [createGoalTask, readGoalContext, saveGoalLink];
export const TASK_TOOLS = [readGoalContext, saveGoalLink];
