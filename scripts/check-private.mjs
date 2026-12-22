#!/usr/bin/env node
// Finds private information in what is about to be committed: e-mail addresses, home directory
// paths, Paseo workspace and host ids, and credentials, plus the terms listed in `.private-terms`
// (one regular expression per line, matched without case; the file is gitignored, so names of
// companies, customers and projects stay out of the repository).
//
//   node scripts/check-private.mjs          staged files (run before `git commit`)
//   node scripts/check-private.mjs --all    every tracked file
//
// Exits with 1 and lists file:line for each match.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";

const SELF = "scripts/check-private.mjs";
const SKIP = /(^|\/)package-lock\.json$|\.(png|jpe?g|gif|webp|ico|mp4|mov|woff2?)$/i;
// Addresses that are fine in public: commit trailers and placeholders.
const PUBLIC_EMAIL = /noreply@anthropic\.com|@users\.noreply\.github\.com|@example\.(com|org)/i;

const PATTERNS = [
  ["e-mail address", /[\w.+-]+@[\w-]+(\.[\w-]+)+/g],
  ["home directory path", /\/Users\/[\w.-]+|\/home\/[\w.-]+|[A-Z]:\\Users\\[\w.-]+/g],
  ["Paseo workspace, host or project id", /\b(wks|srv|prj)_[A-Za-z0-9_-]{6,}/g],
  ["GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|github_pat_\w{20,}/g],
  ["API key", /\bsk-[A-Za-z0-9_-]{20,}|\blin_api_\w{20,}|\bxox[abpr]-[\w-]{10,}|\bAKIA[0-9A-Z]{16}\b/g],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
];

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

const all = process.argv.includes("--all");
const files = (all ? git("ls-files") : git("diff", "--cached", "--name-only", "--diff-filter=ACMR"))
  .split("\n")
  .filter((file) => file && file !== SELF && !SKIP.test(file));

const terms = existsSync(".private-terms")
  ? readFileSync(".private-terms", "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("#"))
      .map((term) => ["private term", new RegExp(term, "gi")])
  : [];

const found = [];
for (const file of files) {
  // The staged version is what gets committed.
  const text = all ? readFileSync(file, "utf8") : git("show", `:${file}`);
  text.split("\n").forEach((line, index) => {
    for (const [name, pattern] of [...PATTERNS, ...terms]) {
      for (const match of line.matchAll(pattern)) {
        if (name === "e-mail address" && PUBLIC_EMAIL.test(match[0])) continue;
        found.push(`${file}:${index + 1}: ${name}: ${match[0]}`);
      }
    }
  });
}

if (found.length) {
  console.error(`Private information found:\n${found.join("\n")}`);
  console.error("\nRemove it, or replace it with a generic example, before committing.");
  process.exit(1);
}
console.log(
  `No private information found in ${files.length} file(s)${terms.length ? "" : " (no .private-terms file)"}.`,
);
