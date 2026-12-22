import type { PluginClientContext } from "@getpaseo/plugin/client";
import { z } from "zod";
import {
  JUMP_ANY_ACTION,
  JUMP_SCOPE,
  JUMP_SLOTS,
  WAIT_KEY,
  NEXT_ROW_ACTION,
  PREVIOUS_ROW_ACTION,
  findGoal,
  goalIdOf,
  joinGoal,
  jumpActionId,
  jumpTo,
  leaveGoal,
  listGoals,
  makeGoal,
  pressedDigit,
  setPluginClient,
  stepRow,
  toggleWaiting,
} from "./client/goals";
import { GoalField } from "./client/new-workspace";
import { GoalsSidebar } from "./client/sidebar";
import { ThreadsPanel } from "./client/threads";

type Layout = ReturnType<PluginClientContext["workspaceLayout"]>;

function showThreadsIn(layout: Layout, params: { rename?: number; choose?: number } = {}) {
  layout.open({ panelId: "threads", params }, { placement: { type: "explorer" } });
  layout.explorer.show();
}

function openPicker(layout: Layout) {
  showThreadsIn(layout, { choose: Date.now() });
}

export default function contribute(client: PluginClientContext) {
  setPluginClient(client);
  const cleanups = [
    client.addSidebarView({
      id: "goals",
      title: "Goals",
      description: "Workspaces grouped by the goal they work on",
      Component: GoalsSidebar,
    }),
    client.addWorkspacePanel({
      id: "threads",
      title: "Threads",
      icon: "ListTodo",
      locations: ["explorer", "workspace"],
      minWidth: 320,
      params: z.object({ rename: z.number().optional(), choose: z.number().optional() }),
      Component: ThreadsPanel,
    }),
    client.addNewWorkspaceItem({ id: "goal", Component: GoalField }),
    client.addCommandCenterItem({
      id: "toggle-sidebar",
      title: "Goals: switch the sidebar to goals",
      icon: "Target",
      keywords: ["sidebar", "goal"],
      context: "global",
      onSelect: () => client.sidebarView.toggle("goals"),
    }),
    client.addCommandCenterItem({
      id: "open-threads",
      title: "Goals: show threads",
      icon: "ListTodo",
      keywords: ["goal", "tasks"],
      context: "workspace",
      onSelect({ workspaceLayout }) {
        showThreadsIn(workspaceLayout);
      },
    }),
    client.addCommandCenterItem({
      id: "make-goal",
      title: "Goals: make this workspace a goal",
      icon: "Target",
      keywords: ["goal"],
      context: "workspace",
      async onSelect({ paseo, workspace }) {
        await makeGoal(paseo, workspace.id);
      },
    }),
    client.addCommandCenterItem({
      id: "rename-goal",
      title: "Goals: rename this goal",
      icon: "Pencil",
      keywords: ["goal", "rename", "name"],
      context: "workspace",
      onSelect({ workspace, workspaceLayout }) {
        // Renames the goal this workspace belongs to, in the Threads panel's header.
        showThreadsIn(workspaceLayout, { rename: goalIdOf(workspace) ? Date.now() : undefined });
      },
    }),
    client.addCommandCenterItem({
      id: "leave-goal",
      title: "Goals: remove this workspace from its goal",
      icon: "CircleSlash",
      keywords: ["goal", "remove", "ungroup"],
      context: "workspace",
      async onSelect({ paseo, workspace }) {
        await leaveGoal(paseo, workspace);
      },
    }),
    client.addCommandCenterItem({
      id: "choose-goal",
      title: "Goals: add this workspace to a goal or move it to another",
      icon: "ArrowRightLeft",
      keywords: ["goal", "move", "add", "assign"],
      context: "workspace",
      onSelect({ workspaceLayout }) {
        openPicker(workspaceLayout);
      },
    }),
    client.addSlashCommand({
      name: "set-goal",
      description: "Add this workspace to a goal or move it: a goal name, new, or none",
      argumentHint: "[goal name | new | none]",
      context: "workspace",
      async onSubmit({ args, paseo, workspace, workspaceLayout }) {
        const query = args.trim();
        if (!query) return openPicker(workspaceLayout);
        if (/^new$/i.test(query)) {
          await makeGoal(paseo, workspace.id);
        } else if (/^(none|remove)$/i.test(query)) {
          await leaveGoal(paseo, workspace);
        } else {
          const goals = (await listGoals(paseo)).filter((goal) => goal.id !== workspace.id);
          const goal = findGoal(goals, query);
          if (goal === "ambiguous") {
            openPicker(workspaceLayout);
            throw new Error(`Several goals match "${query}". Pick one in the Threads panel.`);
          }
          if (!goal) throw new Error(`No goal matches "${query}".`);
          await joinGoal(paseo, workspace, goal.id);
        }
        showThreadsIn(workspaceLayout);
      },
    }),
  ];
  // Cmd+1..9 (Ctrl off macOS) go to the goals sidebar's numbered rows; holding Cmd shows the numbers.
  // The keys apply only while the goals sidebar is shown; otherwise Paseo's own jump keeps them.
  for (let slot = 1; slot <= JUMP_SLOTS; slot += 1) {
    cleanups.push(
      client.addAction({
        id: jumpActionId(slot),
        title: `Go to goals sidebar row ${slot}`,
        icon: "Target",
        context: "global",
        run: () => jumpTo(slot),
      }),
      client.addKeybinding({
        action: jumpActionId(slot),
        combo: `Mod+${slot}`,
        when: { scope: JUMP_SCOPE },
      }),
    );
  }
  // Paseo matches "Mod+1" by the character the key types, so on a layout whose number row types
  // letters (Lithuanian: ą, č, ę…) the keys above never match and Paseo's own jump wins. "Mod+Digit"
  // matches any number key by its place on the keyboard; registered last, it only acts when the keys
  // above did not match. Its action is not told the digit, so it reads it from the key press.
  cleanups.push(
    client.addAction({
      id: JUMP_ANY_ACTION,
      title: "Go to the goals sidebar row of the pressed number",
      icon: "Target",
      context: "global",
      run: () => {
        const slot = pressedDigit();
        if (slot) jumpTo(slot);
      },
    }),
    client.addKeybinding({ action: JUMP_ANY_ACTION, combo: "Mod+Digit", when: { scope: JUMP_SCOPE } }),
  );
  // Cmd+Shift+M marks the open thread as waiting for tomorrow, or clears the mark. The sidebar
  // shows a sunrise icon on it until tomorrow starts.
  cleanups.push(
    client.addAction({
      id: "thread.tomorrow",
      title: "Goals: wait for tomorrow, or stop waiting",
      icon: "Sunrise",
      context: "workspace",
      run: ({ paseo, workspace }) => toggleWaiting(paseo, workspace.id, workspace.metadata[WAIT_KEY]),
    }),
    client.addKeybinding({ action: "thread.tomorrow", combo: "Mod+Shift+M" }),
    client.addCommandCenterItem({
      id: "wait-tomorrow",
      action: "thread.tomorrow",
      keywords: ["tomorrow", "wait", "later", "snooze", "defer"],
    }),
  );
  // Cmd+] and Cmd+[ (Ctrl off macOS) go to the thread below or above the open one in the goals
  // sidebar's order, goals left out. Like the keys above they apply only while the goals sidebar is shown, in
  // place of Paseo's own "Next workspace" and "Previous workspace".
  cleanups.push(
    client.addAction({
      id: NEXT_ROW_ACTION,
      title: "Go to the next thread of the goals sidebar",
      icon: "ArrowDown",
      context: "global",
      run: () => stepRow(1),
    }),
    client.addKeybinding({ action: NEXT_ROW_ACTION, combo: "Mod+]", when: { scope: JUMP_SCOPE } }),
    client.addAction({
      id: PREVIOUS_ROW_ACTION,
      title: "Go to the previous thread of the goals sidebar",
      icon: "ArrowUp",
      context: "global",
      run: () => stepRow(-1),
    }),
    client.addKeybinding({ action: PREVIOUS_ROW_ACTION, combo: "Mod+[", when: { scope: JUMP_SCOPE } }),
  );
  return async () => {
    setPluginClient(null);
    for (const cleanup of cleanups) await cleanup();
  };
}
