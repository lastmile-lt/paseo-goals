import { defineAgentTool, type PluginServerContext } from "@getpaseo/plugin/server";
import { z } from "zod";
import { GOAL_KEY, HOME_KEY, NAME_KEY, membership } from "../shared/metadata";
import { formatNotes, readNotes, toMetadata, withNote } from "../shared/notes";

type Paseo = Parameters<Parameters<PluginServerContext["handle"]>[1]>[1] extends { paseo: infer P }
  ? P
  : never;
type Workspace = NonNullable<Awaited<ReturnType<ReturnType<Paseo["workspaces"]["ref"]>["refresh"]>>>;

export interface GoalPlace {
  role: "lead" | "task";
  home: Workspace;
  workspace: Workspace;
}

export function goalNameOf(home: Workspace): string {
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

/** Whether a workspace leads a goal or works on one, with the goal's main workspace. */
export async function goalPlaceOf(paseo: Paseo, workspaceId: string): Promise<GoalPlace | null> {
  const workspace = await read(paseo, workspaceId);
  if (!workspace) return null;
  if (workspace.metadata?.[HOME_KEY] === true) return { role: "lead", home: workspace, workspace };
  const goalId = workspace.metadata?.[GOAL_KEY];
  if (typeof goalId !== "string") return null;
  const home = await read(paseo, goalId);
  if (!home || home.metadata?.[HOME_KEY] !== true) return null;
  return { role: "task", home, workspace };
}

export const CREATE_TASK = "create_goal_task";
export const READ_CONTEXT = "read_goal_context";
export const SAVE_LINK = "save_goal_link";
export const ASK_LEAD = "ask_goal_lead";
const TASK_QUESTION = "[Goal task question]";

const LINK_RULES = `The goal context holds links to the goal's key documents: design docs, Linear issues, PRs. When you create or find one that matters to the whole goal, save it with ${SAVE_LINK}: its address, a short title (such as "PR #123" or "ABC-123") and one short line on what it is. Skip a link the goal context already has. Do not save decisions, findings or progress there.`;

/** Instructions for the agents of a goal's main workspace, on every session open. */
export function leadInstructions(place: GoalPlace): string {
  return [
    `You lead the goal "${goalNameOf(place.home)}" in Paseo. The user talks to you in this goal's main chat.`,
    "You delegate; you do not do the work yourself. Do not edit files, run builds or tests, or investigate code in this workspace.",
    `For every request that needs work (a code change, an investigation, an analysis, a review, a fix), call ${CREATE_TASK}, once for each independent piece of work. Give each task a short title and a complete prompt: what to do, the context from this conversation it needs (the task's agent cannot see this chat), the rules it must follow, and what to report back.`,
    "After starting tasks, tell the user in one or two lines which tasks you started.",
    `You may answer questions about the goal and its tasks yourself. To check on a task or change its direction, use Paseo's agent tools (get_agent_status, get_agent_activity, send_agent_prompt) on the agent ${CREATE_TASK} returned, instead of starting another task.`,
    `Tasks may send you messages that start with "${TASK_QUESTION}". Answer each with send_agent_prompt to the agent it names, with the background it asks for.`,
    `Keep the goal context current: save the design docs, Linear issues and PRs the goal works from or produces with ${SAVE_LINK}. ${LINK_RULES} ${READ_CONTEXT} shows the current context and tasks.`,
    "Do work yourself only when the user explicitly asks you to in this chat.",
    "",
    "Goal context:",
    formatNotes(readNotes(place.home.metadata?.["goals.notes"])),
  ].join("\n");
}

/** Instructions for the agents of a goal's task workspace, on every session open. */
export function taskInstructions(place: GoalPlace): string {
  return [
    `You work on the task "${taskName(place.workspace)}" of the goal "${goalNameOf(place.home)}" in Paseo. The goal's lead agent runs in the goal's main chat and coordinates its tasks.`,
    `If you need background the goal context below does not give (why the goal exists, earlier decisions, how this task fits with the others), ask the lead with ${ASK_LEAD}. The answer arrives later as a message; meanwhile continue with what does not depend on it. ${READ_CONTEXT} shows the latest context and the goal's other tasks.`,
    LINK_RULES,
    "When you finish, end with what you did and what the lead needs to know.",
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
 * A task agent's config from the lead's: the provider and model in Paseo's "provider/model" form
 * (the provider's default model when the lead has none), and the lead's permission mode.
 */
async function taskConfig(
  paseo: Paseo,
  agentId: string,
  provider: string,
): Promise<{ provider: string; modeId?: string }> {
  const lead = (await paseo.agents.ref(agentId).refresh())?.agent ?? null;
  const mode = lead?.currentModeId ? { modeId: lead.currentModeId } : {};
  if (lead?.model) return { provider: `${provider}/${lead.model}`, ...mode };
  const { models } = await paseo.providers.listModels(provider);
  const model = models?.find((item) => item.isDefault)?.id ?? models?.[0]?.id;
  if (!model) throw new Error(`No model is available for ${provider}.`);
  return { provider: `${provider}/${model}`, ...mode };
}

export const createGoalTask = defineAgentTool({
  name: CREATE_TASK,
  title: "Create a goal task",
  description:
    "Start a task of this goal: a new git worktree workspace with its own agent, which does the work. Returns the task's workspace and agent ids.",
  input: z.object({
    title: z.string().min(1).max(80).describe(
        'What the task is about in 3 to 6 words, specific enough to tell it apart from the goal\'s other tasks: the feature, bug, service or customer and what about it, such as "Refund split between cards", not the kind of work ("Design doc", "Post-release check"). No leading verb or issue number. Shown in the goal\'s list of threads',
      ),
    prompt: z
      .string()
      .min(1)
      .describe(
        "Complete instructions for the task's agent: the request, the context it needs from this conversation, and what to report back. The task's agent cannot see this conversation.",
      ),
    branchName: z.string().optional().describe("Optional name of the new git branch"),
  }),
  async execute({ title, prompt, branchName }, { agent, paseo }) {
    const place = await requirePlace(paseo, agent.workspaceId);
    if (place.role !== "lead") throw new Error("Only the goal's main chat starts tasks.");
    const config = await taskConfig(paseo, agent.id, agent.provider);
    const workspace = await paseo.workspaces.create({
      title,
      callerAgentId: agent.id,
      metadata: membership({ kind: "task", goalId: place.home.id }),
      source: { kind: "worktree", cwd: agent.cwd, action: "branch-off", ...(branchName ? { branchName } : {}) },
    });
    try {
      const task = await workspace.agents.create({ config, prompt });
      return {
        text: `Started task "${title}" for ${goalNameOf(place.home)}: workspace ${workspace.id}, agent ${task.id}.`,
        structuredContent: { workspaceId: workspace.id, agentId: task.id, title },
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
    const source = place.role === "lead" ? "lead" : taskName(place.workspace);
    // Brackets in the title and ")" in the address would end the Markdown link early.
    const name = title.replace(/[[\]]/g, "").trim() || "Link";
    const link = `[${name}](${url.replace(/\)/g, "%29")}): ${description.trim()}`;
    const notes = withNote(readNotes(home.metadata?.["goals.notes"]), link, source, place.workspace.id);
    await paseo.workspaces.ref(home.id).setMetadata(toMetadata(notes));
    return { text: `Saved to the context of ${goalNameOf(home)}.` };
  },
});

export const askGoalLead = defineAgentTool({
  name: ASK_LEAD,
  title: "Ask the goal's lead",
  description:
    "Ask the goal's lead agent for background, an overview, or a decision. The answer arrives later as a message to you.",
  input: z.object({ question: z.string().min(1).describe("What you need to know, and why") }),
  async execute({ question }, { agent, paseo }) {
    const place = await requirePlace(paseo, agent.workspaceId);
    if (place.role !== "task") throw new Error("Only a task's agents ask the lead.");
    const { entries } = await paseo.agents.list({ filter: { workspaceId: place.home.id } });
    const leads = entries
      .map((entry) => entry.agent)
      .filter(
        (item) =>
          !item.background &&
          !item.internal &&
          !item.archivedAt &&
          !item.labels?.["paseo.parent-agent-id"] &&
          item.status !== "closed",
      )
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const lead = leads[0];
    if (!lead) throw new Error("The goal's main chat has no agent to ask.");
    await paseo.agents
      .ref(lead.id)
      .send(
        `${TASK_QUESTION} From the task "${taskName(place.workspace)}" (agent ${agent.id}, workspace ${place.workspace.id}):\n${question}\n\nAnswer with send_agent_prompt to agent ${agent.id}.`,
        { activeTurnBehavior: "queue" },
      );
    return { text: "Asked the goal's lead. The answer will arrive as a message." };
  },
});

export const LEAD_TOOLS = [createGoalTask, readGoalContext, saveGoalLink];
export const TASK_TOOLS = [readGoalContext, saveGoalLink, askGoalLead];
