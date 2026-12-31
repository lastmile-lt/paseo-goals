import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  MAIN_TOOLS,
  TASK_TOOLS,
  goalArchiveWarnings,
  goalPlaceOf,
  mainInstructions,
  taskInstructions,
} from "./server/goal-agents";
import { nameThreads } from "./server/thread-names";

export default function contribute(server: PluginServerContext) {
  // A goal's main chat starts the goal's threads; the threads know the goal and report to the user.
  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.background || request.purpose === "history" || !request.workspaceId) return;
    // Helpers an agent starts (advisors, sub-agents) keep their own role.
    if (request.labels["paseo.parent-agent-id"]) return;
    const place = await goalPlaceOf(paseo, request.workspaceId);
    if (!place) return;
    const main = place.role === "main";
    return {
      ...request,
      ...(request.capabilities.appendSystemPrompt
        ? {
            appendSystemPrompt: [
              ...(request.appendSystemPrompt ?? []),
              main ? mainInstructions(place) : taskInstructions(place),
            ],
          }
        : {}),
      ...(request.capabilities.tools
        ? { tools: [...request.tools, ...(main ? MAIN_TOOLS : TASK_TOOLS)] }
        : {}),
    };
  });
  // After a thread is archived the goal's main chat opens, so a second press of the archive key would
  // take the whole goal.
  server.addHook("workspace.archive.before", async ({ workspace }, { paseo }) =>
    goalArchiveWarnings(paseo, workspace),
  );
  return nameThreads(server);
}
