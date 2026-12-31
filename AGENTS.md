# AGENTS.md

Instructions for coding agents working on the Goals plugin for [Paseo](https://paseo.sh).

## The repository is public

Everything you commit is published, and a name that lands in a commit stays in git history:
removing it later takes a history rewrite. So:

- **Never write real identifiers**: the developer's employer or its products, customer names,
  colleagues' names or logins, work e-mail addresses, private repository names, Slack or Linear
  workspace URLs, issue keys from private trackers, machine hostnames, or absolute home paths. This
  covers code, defaults, tests, docs, screenshots and commit messages. The repository's own address
  in `README.md` is the one exception.
- **Use made-up stand-ins**: goal "Speed up the test suite", "Goal Alpha", "WS delta", issue
  `ABC-123`, `PR #123`, `example.com`, `alice@example.com`, `/absolute/path/to/paseo-goals`.
- **Output from real data stays local**: goal and task titles, chat text, agent output, logs and
  screenshots from your own Paseo don't go into a commit as they are. Take screenshots from a
  test daemon with made-up data.
- **Commit only source and docs.** Never commit `.env` files, tokens, keys, Paseo daemon files
  (`config.json`, logs) or scratch files; don't force-add ignored files. Stage only the files
  your change owns.

Before every commit:

1. Run `npm run check:private`. It scans the staged files for e-mail addresses, home directory
   paths, Paseo workspace, host and project ids, and credentials, plus the words listed in
   `.private-terms`. That file is gitignored, so names of companies, customers and internal
   projects never enter the repository; add words to it when you meet new ones.
2. Read `git status --short` and the whole staged diff (`git diff --cached`) yourself. A keyword
   scan alone is not enough: look for names, links, titles and copied output in context.
3. Check the commit message the same way. Commit with a GitHub noreply address
   (`git config user.email`), not a private or work address.
4. Found something private already in the repository? Fix it in a commit whose message does not
   quote it, and tell the developer, who decides whether the history must be rewritten.

## Layout

| Path | Runs in | Holds |
| --- | --- | --- |
| `index.client.tsx`, `client/` | the Paseo app (desktop, web, iOS, Android) | the Goals sidebar view, actions, keys, Command Center items, the New workspace field |
| `index.server.ts`, `server/` | a daemon subprocess | the agent tools (`create_goal_task`, `read_goal_context`, `save_goal_link`), the instructions goal agents get, the topic names of new threads (`thread-names.ts`), and what happens before a workspace is created (`creation.ts`) or archived (the goal warning) |
| `shared/` | both | settings schemas, metadata keys and notes parsing: Zod contracts and plain values only |
| `paseo-plugin.json` | | the manifest: id `goals`, `requirements.paseo` |
| `OVERVIEW.md` | | the listing page on paseo.sh: plain facts, no install commands |
| `README.md`, `assets/` | | the repository's front page and its screenshots |

Client code cannot import `server/` or `node:` modules; server code cannot import `client/`,
React or React Native. A code module in the repository root is a compile error.

## Commands

```bash
npm install
npm run typecheck          # before every reload and commit
npm run check:private      # before every commit
paseo plugin install /absolute/path/to/paseo-goals   # once, by path
paseo plugin reload goals  # after each change
paseo plugin logs goals    # server output and load errors
```

Load changes with `paseo plugin reload goals`. Never restart the Paseo daemon: it stops every
running agent.

## Rules for client code

- Use React Native primitives (`View`, `Text`, `Pressable`, `ScrollView`, `TextInput`). DOM code
  lives only in `client/web.ts`, gated on `Platform.OS === "web"`, with a native fallback.
- Take colours from `theme.colors` and sizes from `theme.fontSize`.
- No JavaScript animation loops: on web an `Animated` loop runs on every frame and kept the app's
  renderer busy. The sidebar shows states with still icons and words.
- Keys that clash with Paseo's own (Cmd+1–9, Cmd+], Cmd+[) are bound with
  `when: { scope: "sidebar" }`, so they apply only while the Goals sidebar is shown.
- Sidebar layout choices (folds, sort, dragged order, filter, machine names) are device settings in
  `shared/layout.ts`; goal membership and goal context live in workspace metadata (`goals.*`).
- Raise `version` in `shared/layout.ts` with every field you add there. The app shares device settings
  between the copies of the plugin on all connected hosts, so an older copy at the same version
  drops the fields it does not know, for the newer copies too.
- Dragging rows works with a mouse on web only; touch screens scroll instead.
- State the daemon side pushes to the app (`client/archiving.ts`, `client/creating.ts`) and the goal the
  New workspace screen should preselect (`client/goals.ts`) are kept on `globalThis`: each connected
  host runs its own copy of the plugin, while one copy draws the sidebar for all hosts.
- A row in the sidebar can be on another host than the copy that draws it. Pass its ref, not a plain
  id, to hooks and `paseo.workspaces.ref` (a plain id means the copy's own host), and use
  `getPaseoClient(ref.hostId)` for the rest of the SDK.

## Before you finish

1. `npm run typecheck` passes.
2. `paseo plugin reload goals`, then `paseo plugin ls` shows `goals` running with no error.
3. Try the change in the app, in a wide and a narrow window, in light and dark themes.
4. Update `OVERVIEW.md` and `README.md` when behaviour changes.
5. `npm run check:private` passes and you read the staged diff, as described at the top.
