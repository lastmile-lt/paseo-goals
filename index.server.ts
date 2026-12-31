import type { PluginServerContext } from "@getpaseo/plugin/server";
import { announceCreations } from "./server/creation";
import {
  MAIN_TOOLS,
  TASK_TOOLS,
  goalArchiveWarnings,
  goalPlaceOf,
  mainInstructions,
  taskInstructions,
} from "./server/goal-agents";
import { signal } from "./server/signal";
import { nameThreads } from "./server/thread-names";
import { archiveChecks } from "./shared/archive";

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
  announceCreations(server);
  const archiveStarts = signal<string>();
  // After a thread is archived the goal's main chat opens, so a second press of the archive key would
  // take the whole goal.
  server.addHook("workspace.archive.before", async ({ workspace }, { paseo }) => {
    archiveStarts.announce(workspace.id);
    return goalArchiveWarnings(paseo, workspace);
  });
  server.handle(archiveChecks, (_input, { push }) =>
    archiveStarts.on((workspaceId) => void push({ workspaceId })),
  );
  return nameThreads(server);
}
