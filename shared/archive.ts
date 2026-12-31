import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

/** Tells the app about each workspace Paseo starts to check before it archives it. */
export const archiveChecks = defineSubscription({
  name: "archive.checks",
  input: z.object({}),
  event: z.object({ workspaceId: z.string() }),
});
