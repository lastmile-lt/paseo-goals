// The goal's context: a short list of important facts, stored on the goal's main workspace.
export const NOTES_KEY = "goals.notes";
export const MAX_NOTES = 40;
export const MAX_NOTE_LENGTH = 600;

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

/**
 * Whether a note was saved in this thread. A note saved before notes kept their thread goes by who
 * saved it: the task's title, or "lead" and "you" for the goal's main chat.
 */
export function isNoteOf(note: GoalNote, thread: { id: string; name: string; isGoal: boolean }): boolean {
  if (note.workspaceId) return note.workspaceId === thread.id;
  return thread.isGoal ? note.source === null || note.source === "lead" || note.source === "you" : note.source === thread.name;
}

export function withoutNote(notes: GoalNote[], id: string): GoalNote[] {
  return notes.filter((note) => note.id !== id);
}

export function toMetadata(notes: GoalNote[]): Record<string, Json> {
  return { [NOTES_KEY]: notes.map((note) => ({ ...note })) };
}

export type NotePart = { kind: "text"; text: string } | { kind: "link"; text: string; url: string };

// A Markdown link "[title](url)", or a bare web address without trailing punctuation.
const LINK = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/g;

/** A fact's text split into plain text and links, so the links can be shown and opened. */
export function noteParts(text: string): NotePart[] {
  const parts: NotePart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push(
      match[2]
        ? { kind: "link", text: match[1], url: match[2] }
        : { kind: "link", text: shortUrl(match[0]), url: match[0] },
    );
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/**
 * A bare address as a short name: a GitHub PR or issue as "PR #123" or "Issue #123", a Linear
 * issue by its id, anything else as "example.com/a/b" cut to a readable length.
 */
function shortUrl(url: string): string {
  const github = /^https?:\/\/(?:www\.)?github\.com\/[^/]+\/[^/]+\/(pull|issues)\/(\d+)/.exec(url);
  if (github) return `${github[1] === "pull" ? "PR" : "Issue"} #${github[2]}`;
  const linear = /^https?:\/\/linear\.app\/[^/]+\/issue\/([A-Za-z][A-Za-z0-9]*-\d+)/.exec(url);
  if (linear) return linear[1].toUpperCase();
  const bare = url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  return bare.length > 48 ? `${bare.slice(0, 47)}…` : bare;
}

export function formatNotes(notes: GoalNote[]): string {
  if (!notes.length) return "No links saved yet.";
  return notes
    .map((note) => `- ${note.text}${note.source ? ` (from ${note.source}, ${note.at.slice(0, 10)})` : ""}`)
    .join("\n");
}
