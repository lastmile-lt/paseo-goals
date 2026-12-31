# Goals for Paseo

A [Paseo](https://paseo.sh) sidebar that groups your agents' threads by the goal they work toward,
instead of by project. See at a glance what needs you, what is running and what is ready to review.

![The Goals sidebar beside a goal's main chat, which has just started three threads](assets/overview.png)

**Ask once, get a thread for each piece of work.** A goal has a main chat. Tell it what you need, and
it starts threads, each with its own agent and git worktree. Every thread gets a short name that says
what it is about, and reports to you directly.

<table>
  <tr>
    <td width="33%"><b>Show only what needs you</b><br>Filter threads by state.<br><br><img src="assets/filter.png" alt="The filter with only Needs you and To review checked"></td>
    <td width="33%"><b>Jump with the keyboard</b><br>Hold Cmd to see the numbers.<br><br><img src="assets/keys.png" alt="Threads numbered from Cmd+1 to Cmd+9"></td>
    <td width="33%"><b>Drag to organize</b><br>Also from one goal to another.<br><br><img src="assets/drag.png" alt="A thread being dragged onto another goal"></td>
  </tr>
</table>

### Put a thread off until tomorrow

There are two ways:

- **With the mouse:** point at the thread, press **⋯** and choose **Wait for tomorrow**.
- **With the keyboard:** open the thread and press **Cmd+Shift+M**.

The thread shows a sunrise icon until the next day, and Cmd+] and Cmd+[ skip it. To stop waiting
sooner, press the same keys again, or choose **Stop waiting** in the menu.

<img src="assets/menu.png" width="320" alt="The ⋯ menu of a thread: Rename, Wait for tomorrow, Mark as unread, Archive">

The ⋯ menu also renames, archives and marks a thread as unread. For a thread in no goal, it has
**Add to goal** too.

### Several machines

Goals from all connected machines share one list, and each thread shows its machine under its name.
To hide the machine names, press the filter button and uncheck **Machine name**. Install the plugin on
every machine.

## Install

Requires Paseo 0.22.0 or later, with plugins enabled in Settings > Plugins.

```bash
paseo plugin add git:lastmile-lt/paseo-goals
```

Then choose **Goals** in Settings > Sidebar > Sidebar view, and press **+** beside Goals to start one.

## Shortcuts

| Shortcut | Action |
| --- | --- |
| Cmd+1–9 | Open one of the first nine threads |
| Cmd+] and Cmd+[ | Open the next or previous thread |
| Cmd+Shift+M | Put the open thread off until tomorrow, or stop waiting |
| `/set-goal [name \| new \| none]` | Move this workspace to a goal, make it a goal, or take it out of one |

On Windows and Linux, use Ctrl instead of Cmd.

## Data

Goals are stored on your Paseo daemon, and the sidebar's layout on your device. The plugin makes no
network requests of its own. Agents get the goal's name and saved links in their instructions, and a
hidden helper agent reads the start of a new thread to name it; both use the thread's own provider.

[OVERVIEW.md](OVERVIEW.md) has every feature, limit and stored field in detail.

## Development

```bash
git clone https://github.com/lastmile-lt/paseo-goals.git && cd paseo-goals
npm install
paseo plugin install "$PWD"
```

After a change, run `npm run typecheck` and `paseo plugin reload goals`. Coding agents follow
[AGENTS.md](AGENTS.md).

## License

[MIT](LICENSE)
