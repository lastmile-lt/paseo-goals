import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  LEAD_TOOLS,
  TASK_TOOLS,
  goalPlaceOf,
  leadInstructions,
  taskInstructions,
} from "./server/goal-agents";
import { nameThreads } from "./server/thread-names";

export default function contribute(server: PluginServerContext) {
  // A goal's main chat leads the goal; its tasks know the goal and can reach the lead.
  server.addHook("agent.open.before", async ({ request }, { paseo }) => {
    if (request.background || request.purpose === "history" || !request.workspaceId) return;
    // Helpers an agent starts (advisors, sub-agents) keep their own role.
    if (request.labels["paseo.parent-agent-id"]) return;
    const place = await goalPlaceOf(paseo, request.workspaceId);
    if (!place) return;
    const lead = place.role === "lead";
    return {
      ...request,
      ...(request.capabilities.appendSystemPrompt
        ? {
            appendSystemPrompt: [
              ...(request.appendSystemPrompt ?? []),
              lead ? leadInstructions(place) : taskInstructions(place),
            ],
          }
        : {}),
      ...(request.capabilities.tools
        ? { tools: [...request.tools, ...(lead ? LEAD_TOOLS : TASK_TOOLS)] }
        : {}),
    };
  });
  return nameThreads(server);
}
