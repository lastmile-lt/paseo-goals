// The goal's context: a short list of important facts, stored on the goal's main workspace.
export const NOTES_KEY = "goals.notes";
export const MAX_NOTES = 40;
const MAX_NOTE_LENGTH = 600;

export interface GoalNote {
  id: string;
  text: string;
  /** ISO time it was saved. */
  at: string;
  /** Who saved it: "you", "main chat" ("lead" on older links), or the task's title. */
  source: string | null;
  /** The thread it was saved in: the workspace's id. Null for links saved before threads were kept. */
  workspaceId: string | null;
}

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

/** The notes stored in metadata; anything malformed is skipped. */
export function readNotes(value: unknown): GoalNote[] {
  if (!Array.isArray(value)) return [];
  const notes: GoalNote[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const { id, text, at, source, workspaceId } = item as Record<string, unknown>;
    if (typeof id !== "string" || typeof text !== "string" || typeof at !== "string") continue;
    notes.push({
      id,
      text,
      at,
      source: typeof source === "string" ? source : null,
      workspaceId: typeof workspaceId === "string" ? workspaceId : null,
    });
  }
  return notes;
}

/** Adds a note; the oldest ones go when there are more than MAX_NOTES. */
export function withNote(
  notes: GoalNote[],
  text: string,
  source: string | null,
  workspaceId: string | null,
): GoalNote[] {
  const note: GoalNote = {
    id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    text: text.trim().slice(0, MAX_NOTE_LENGTH),
    at: new Date().toISOString(),
    source,
    workspaceId,
  };
  return [...notes, note].slice(-MAX_NOTES);
}

export function toMetadata(notes: GoalNote[]): Record<string, Json> {
  return { [NOTES_KEY]: notes.map((note) => ({ ...note })) };
}

export function formatNotes(notes: GoalNote[]): string {
  if (!notes.length) return "No links saved yet.";
  return notes
    .map((note) => `- ${note.text}${note.source ? ` (from ${note.source}, ${note.at.slice(0, 10)})` : ""}`)
    .join("\n");
}
