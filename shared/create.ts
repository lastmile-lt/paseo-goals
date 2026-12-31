import { defineSubscription } from "@getpaseo/plugin";
import { z } from "zod";

const creation = z.object({
  /** Stored on the new workspace as CREATING_KEY, which tells the app that this one is finished. */
  id: z.string(),
  /** The title or the start of the first message; empty when there is neither. */
  name: z.string(),
  /** Becomes a goal's main chat. */
  home: z.boolean(),
  /** The goal it joins. */
  goalId: z.string().nullable(),
});
export type Creation = z.infer<typeof creation>;

/** Tells the app about each workspace Paseo starts to create. */
export const creations = defineSubscription({
  name: "creation.starts",
  input: z.object({}),
  event: creation,
});
