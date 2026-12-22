import { useNewWorkspace, useWorkspaces } from "@getpaseo/plugin/client";
import { Select } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import {
  GOAL_KEY,
  HOME_KEY,
  byGoalName,
  goalName,
  isHome,
  isVisible,
  membership,
  subscribeIntent,
  takePendingIntent,
} from "./goals";

const NONE = "none";
const NEW = "new";

/** The Goal field on the New workspace screen. */
export function GoalField() {
  const newWorkspace = useNewWorkspace();
  const hostId = newWorkspace.host.id;
  const goals = useWorkspaces({
    hosts: [hostId],
    where: (item) => isHome(item) && isVisible(item),
    orderBy: byGoalName,
    groupBy: (item) => ({ key: item.id, title: goalName(item) }),
  });

  const choose = (value: string) => {
    if (value === NONE) return newWorkspace.setMetadata(membership({ kind: "none" }));
    if (value === NEW) return newWorkspace.setMetadata(membership({ kind: "home" }));
    return newWorkspace.setMetadata(membership({ kind: "task", goalId: value }));
  };
  const chooseRef = useRef(choose);
  chooseRef.current = choose;

  // Preselect what the sidebar's "New goal" or a goal's "+" asked for, also when this screen is
  // already open.
  const projectId = newWorkspace.project?.id ?? null;
  useEffect(() => {
    const apply = () => {
      const intent = takePendingIntent(hostId, projectId);
      if (!intent) return;
      chooseRef.current(intent.kind === "new" ? NEW : intent.goalId).catch((error: unknown) =>
        console.error("[goals] could not preselect the goal", error),
      );
    };
    apply();
    return subscribeIntent(apply);
  }, [hostId, projectId]);

  const stored = newWorkspace.metadata[GOAL_KEY];
  const value =
    newWorkspace.metadata[HOME_KEY] === true
      ? NEW
      : typeof stored === "string" && goals.some((goal) => goal.key === stored)
        ? stored
        : NONE;

  return (
    <Select
      title="Goal"
      icon="Target"
      value={value}
      options={[
        { value: NONE, label: "No goal" },
        { value: NEW, label: "New goal", description: "This workspace becomes the goal's main chat" },
        ...goals.map((goal) => ({ value: goal.key, label: goal.title ?? "Goal" })),
      ]}
      onValueChange={({ value: next }) => choose(next)}
    />
  );
}
