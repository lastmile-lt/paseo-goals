# Goals for Paseo

A [Paseo](https://paseo.sh) plugin that organizes your agents' workspaces by the goal they work
toward, such as "Speed up the test suite", instead of by project.

## Why

With many agents running at once, the project list stops telling you what each workspace is for.
Goals gives each piece of work a home: a goal's main chat stands for it and starts task
workspaces, each with its own agent and git worktree. The sidebar shows every goal with its tasks
and their state, so you can see what needs you and move between threads quickly.

## Features

**Goals and tasks**

- A goal is a workspace marked as the goal's main chat. When you ask it for work, its agent calls
  `create_goal_task`, which starts a new git worktree workspace in the goal with its own agent, on
  the same provider, model and permission mode. It does not coordinate the threads it starts.
- Task agents know which goal and task they work on. They report to you in their
  own thread, never to the main chat. They can read the goal's context and its other tasks
  (`read_goal_context`) and save a link to a key document, such as a design doc, an issue or a PR
  (`save_goal_link`).
- Workspaces an agent creates from a goal's workspace join the goal automatically.
- A new thread, in a goal or not, gets a short name within seconds that says what the work is
  about: "compose a design doc for splitting refunds" becomes "Refund split between cards". A name
  you or an agent gave it stays.

**Goals sidebar view**

- Lists goals with their tasks and sub-tasks, and the workspaces in no goal by project. Threads show
  their state; goal rows show none.
- Sort goals by name, recent activity or creation, or drag goals and tasks into your own order.
  Tasks keep their place instead of moving with activity.
- Drag a task onto another goal to move it there, with its sub-tasks.
- A filter picks the thread statuses to show (needs you, to review, running, idle, waiting for
  tomorrow); all are shown at first, and goals always stay. Its funnel icon is crossed out while it
  hides something.
- Thread names take up to two lines, so the sidebar can be narrow. An icon shows each thread's
  state; point at it to see the state in words.
- A bar in the margin marks the thread you have open.
- Keyboard: Cmd+1–9 open the first nine threads, Cmd+] and Cmd+[ open the next and previous
  thread (skipping goals and threads waiting for tomorrow), Cmd+Shift+M marks a thread as waiting
  for tomorrow (it shows a sunrise icon until the next day).
- A ⋯ menu on each row renames, adds to a goal, sets waiting for tomorrow, marks as unread, and
  archives.
- Archiving a goal asks first, also with Paseo's own archive key, menu or command line: its threads
  leave the goal and move to Projects.
- A new thread shows as "Creating…" under its goal from the moment you send it: Paseo lists it only
  when its git worktree is ready, which can take many seconds in a large repository.
- A row says "Archiving…" from the moment you press the archive key: Paseo's check for uncommitted
  work can take seconds in a large repository.

**Elsewhere in Paseo**

- A Goal field on the New workspace screen starts a goal or adds the workspace to one.
- `/set-goal [goal name | new | none]` adds a workspace to a goal, makes it a goal or takes it
  out. Command Center items do the last two.

`OVERVIEW.md` describes every capability in detail.

## Install

Requires Paseo 0.22.0 or later, with plugins enabled on the daemon (Settings > Plugins).

```bash
paseo plugin add git:lastmile-lt/paseo-goals
```

Then choose **Goals** in Settings > Sidebar > Sidebar view.

## Data and access

- Goal membership, goal names, the wait-for-tomorrow mark and the goal context (at most 40 links)
  are stored in workspace metadata (`goals.*`) on your daemon.
- Sidebar folds, sort, dragged order and the filter are stored on your device.
- Goal agents get the goal's name, their task's title and the goal context in their
  instructions, so these go to the model provider the agent uses, like any prompt.
- To name a new thread, a hidden helper agent gets the start of its first message and first answer
  (at most 10,000 characters). It runs on the thread's own provider, on its small model (such as
  Haiku) when it has one, and is archived afterwards.
- The plugin makes no network requests of its own; only the agents talk to their model provider.

## Limits

- Goals and their tasks live on one host; a task cannot move to a goal on another host.
- Dragging rows works with a mouse in the desktop app and in a browser; on a phone a drag scrolls.
- Only threads created while the plugin runs get a topic name, once. A name typed in the first
  seconds, before Paseo's own automatic name appears, can be replaced.
- Moving a task to another goal does not restart its agents: they learn of the new goal when
  their session next opens.

## Development

```bash
git clone https://github.com/lastmile-lt/paseo-goals.git
cd paseo-goals
npm install
npm run typecheck
paseo plugin install "$PWD"
```

After each change, run `npm run typecheck` and `paseo plugin reload goals`. `AGENTS.md` has the
rules for coding agents, including the check for private information before each commit.

## License

[MIT](LICENSE)
