import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import { creations, type Creation } from "../shared/create";
import { CREATING_KEY, GOAL_KEY, HOME_KEY } from "../shared/metadata";
import { signal } from "./signal";

const MAX_NAME = 120;

/**
 * Tells the app about a new workspace before Paseo creates it. In a large repository the git
 * worktree takes many seconds, and Paseo lists the workspace only after that.
 */
export function announceCreations(server: PluginServerContext): void {
  const starts = signal<Creation>();
  server.addHook("workspace.create.before", async ({ request }) => {
    if (request.background) return;
    const id = randomUUID();
    const goal = request.metadata?.[GOAL_KEY];
    const name = request.title ?? request.firstAgentContext?.prompt ?? "";
    starts.announce({
      id,
      name: name.trim().split("\n", 1)[0].slice(0, MAX_NAME),
      home: request.metadata?.[HOME_KEY] === true,
      goalId: typeof goal === "string" ? goal : null,
    });
    return { ...request, metadata: { ...request.metadata, [CREATING_KEY]: id } };
  });
  server.handle(creations, (_input, { push }) => starts.on((creation) => void push(creation)));
}
