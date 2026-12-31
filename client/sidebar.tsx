import type { PluginTheme, PluginWorkspaceSnapshot, WorkspaceIndicator } from "@getpaseo/plugin";
import {
  useActionScope,
  useHosts,
  usePaseo,
  useProject,
  useProjects,
  useSettings,
  useWorkspace,
  useWorkspaces,
  type PluginSidebarViewProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ProjectIcon, ScrollView, Shortcut, useToast } from "@getpaseo/plugin/client/ui";
import {
  Fragment,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Animated,
  PanResponder,
  Platform,
  Text,
  View,
  type GestureResponderEvent,
  type GestureResponderHandlers,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import type { Creation } from "../shared/create";
import { layoutSettings, type GoalSort } from "../shared/layout";
import { GOAL_ARCHIVE_WARNING } from "../shared/metadata";
import { useArchiving, useArchivingEnd } from "./archiving";
import { useCreating } from "./creating";
import {
  GOAL_KEY,
  JUMP_SCOPE,
  JUMP_SLOTS,
  activityTime,
  jumpActionId,
  byGoalName,
  byGoalStart,
  byName,
  byRecent,
  bucketOf,
  displayName,
  goalIdOf,
  goalName,
  indicatorOf,
  isHome,
  isMarkedUnread,
  isWaiting,
  isVisible,
  membership,
  relativeTime,
  renameGoal,
  setJumpTargets,
  setPendingIntent,
  setUnread,
  toggleWaiting,
  WAIT_KEY,
  type Bucket,
} from "./goals";
import {
  GoalStamper,
  OldThreadsTabs,
  IconButton,
  ignorePressesAfterDrop,
  InlineRename,
  Row,
  StatusIcon,
  fontSizes,
  statusWord,
  Tooltip,
  useModifierHeld,
  useNow,
} from "./parts";

const NO_TASKS: readonly WorkspaceRef[] = [];

/** A task of a goal with its sub-tasks (the workspaces its agent created), nested. */
type TaskNode = { reference: WorkspaceRef; children: readonly TaskNode[] };
const NO_TASK_NODES: readonly TaskNode[] = [];
/** How far each level of sub-tasks moves right: its arrow sits under the parent's status icon. */
const SUBTASK_STEP = 20;

type Toggle = (key: string) => void;

/** Tasks that joined their goal first come first. */
const byJoined = (a: PluginWorkspaceSnapshot, b: PluginWorkspaceSnapshot) => byGoalStart(b, a);

type LayoutValues = {
  expanded: string[];
  collapsed: string[];
  goalSort: GoalSort;
  goalOrder: string[];
  taskOrder: string[];
  hiddenStatuses: string[];
  showMachines: boolean;
};
const EMPTY_LAYOUT: LayoutValues = {
  expanded: [],
  collapsed: [],
  goalSort: "name",
  goalOrder: [],
  taskOrder: [],
  hiddenStatuses: [],
  showMachines: true,
};

/** Rows are dragged with a mouse: on a touch screen a vertical drag scrolls the sidebar. */
const CAN_DRAG = Platform.OS === "web";
/** How far the pointer moves on a row before the press becomes a drag. */
const DRAG_SLOP = 5;
/** The point of a dragged item that decides where it lands: about the middle of its first row. */
const GRAB_POINT = 15;
/** The most goals, and tasks, a dragged order keeps, so ones archived long ago fall off its end. */
const MAX_GOAL_ORDER = 200;
const MAX_TASK_ORDER = 2000;

/** A thread's status for the filter: its wait-for-tomorrow mark first, else its state's group. */
type ThreadStatus = Bucket | "tomorrow";
const THREAD_STATUSES: readonly { value: ThreadStatus; title: string; indicator?: WorkspaceIndicator }[] = [
  { value: "needs", title: "Needs you", indicator: "needs_input" },
  { value: "review", title: "To review", indicator: "attention" },
  { value: "running", title: "Running", indicator: "running" },
  { value: "idle", title: "Idle", indicator: "done" },
  { value: "tomorrow", title: "Waiting for tomorrow" },
];
const statusOf = (item: PluginWorkspaceSnapshot, now: number): ThreadStatus =>
  isWaiting(item.metadata[WAIT_KEY], now) ? "tomorrow" : bucketOf(indicatorOf(item));

/** Takes the unread mark off a thread being opened. If it fails the mark stays, and the next opening tries again. */
const markRead = (paseo: ReturnType<typeof usePaseo>, reference: WorkspaceRef) =>
  void setUnread(paseo, reference, false).catch(() => {});

const GOAL_SORTS: readonly { value: GoalSort; title: string }[] = [
  { value: "name", title: "Name" },
  { value: "recent", title: "Recent activity" },
  { value: "created", title: "Newest first" },
  ...(CAN_DRAG ? [{ value: "custom" as const, title: "Custom order" }] : []),
];

// Toggles apply at once on screen and are saved together shortly after, so quick taps do not
// race each other's save revision.
function useLayout() {
  const settings = useSettings(layoutSettings);
  const latest = useRef(settings);
  latest.current = settings;
  const [local, setLocal] = useState<LayoutValues | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<LayoutValues | null>(null);
  const persist = useCallback(() => {
    timer.current = null;
    const next = pending.current;
    const state = latest.current;
    if (!next || state.status !== "ready") return;
    pending.current = null;
    void state.save(next, state.revision);
  }, []);
  useEffect(
    () => () => {
      // Save a toggle made just before the sidebar closes.
      if (timer.current) clearTimeout(timer.current);
      persist();
    },
    [persist],
  );
  const values = local ?? (settings.status === "ready" ? settings.values : EMPTY_LAYOUT);
  const valuesRef = useRef(values);
  valuesRef.current = values;
  const change = useCallback((update: (current: LayoutValues) => LayoutValues) => {
    // Until the saved layout has loaded, a change would overwrite it.
    if (latest.current.status !== "ready") return;
    const next = update(valuesRef.current);
    valuesRef.current = next;
    pending.current = next;
    setLocal(next);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(persist, 400);
  }, [persist]);
  const flip = useCallback(
    (field: "expanded" | "collapsed" | "hiddenStatuses", key: string) =>
      change((current) => {
        const list = current[field];
        return { ...current, [field]: list.includes(key) ? list.filter((item) => item !== key) : [...list, key] };
      }),
    [change],
  );
  const setGoalSort = useCallback((goalSort: GoalSort) => change((current) => ({ ...current, goalSort })), [change]);
  /** Keeps goals in the order given, and switches to that order. Goals not on screen keep their place after them. */
  const setGoalOrder = useCallback(
    (keys: readonly string[]) =>
      change((current) => ({
        ...current,
        goalSort: "custom",
        goalOrder: reordered(current.goalOrder, keys, MAX_GOAL_ORDER),
      })),
    [change],
  );
  /**
   * Keeps the tasks of one list (a goal's tasks, or a task's sub-tasks) in the order given. The
   * order replaces the list's saved one, so tasks archived since drop out of it.
   */
  const setTaskOrder = useCallback(
    (listKey: string, keys: readonly string[]) =>
      change((current) => {
        const others = current.taskOrder.filter((entry) => !entry.startsWith(taskOrderKey(listKey, "")));
        const placed = keys.map((key) => taskOrderKey(listKey, key));
        return { ...current, taskOrder: reordered(others, placed, MAX_TASK_ORDER) };
      }),
    [change],
  );
  const flipMachines = useCallback(
    () => change((current) => ({ ...current, showMachines: !current.showMachines })),
    [change],
  );
  return { values, flip, flipMachines, setGoalSort, setGoalOrder, setTaskOrder };
}

/**
 * A saved order with the items just dragged into place. Only items that share a list are compared,
 * so the dragged ones lead and every other item keeps its rank.
 */
function reordered(saved: readonly string[], keys: readonly string[], limit: number): string[] {
  const moved = new Set(keys);
  const kept = saved.filter((key) => !moved.has(key));
  return [...keys, ...kept.slice(0, Math.max(0, limit - keys.length))];
}

/**
 * The whole order of a list after an item was dragged among the rows the filter shows: the item
 * goes right after the row above it, or first when there is none, and the hidden ones stay put.
 */
function withDragged(all: readonly string[], shown: readonly string[], dragged: string): string[] {
  const order = all.filter((key) => key !== dragged);
  const above = shown[shown.indexOf(dragged) - 1];
  order.splice(above === undefined ? 0 : order.indexOf(above) + 1, 0, dragged);
  return order;
}

/** The pointer history React Native's responder events carry, which its public types leave out. */
type TouchHistory = {
  mostRecentTimeStamp: number;
  indexOfSingleActiveTouch: number;
  touchBank: readonly ({ startTimeStamp: number } | undefined)[];
};
const touchHistoryOf = (event: GestureResponderEvent) =>
  (event as unknown as { touchHistory: TouchHistory }).touchHistory;

/** A task's place in the saved task order: by the list it was dragged in, the goal's or its parent task's key. */
const taskOrderKey = (listKey: string, taskKey: string) => `${listKey}>${taskKey}`;

/** The sidebar's scroll offset, so that a dragged row stays under the pointer while the list scrolls. */
type DragScroll = { y: number; onScroll: (() => void) | null };

type Reorder = { key: string; from: number; to: number };

/**
 * Where an item dragged by `dy` would land, as its index among the other items: after each item
 * whose middle its first row has passed.
 */
function dropIndex(keys: readonly string[], heights: ReadonlyMap<string, number>, key: string, dy: number) {
  const heightOf = (item: string) => heights.get(item) ?? 0;
  let top = 0;
  let point = 0;
  const middles: number[] = [];
  for (const item of keys) {
    if (item === key) point = top + dy + Math.min(GRAB_POINT, heightOf(item) / 2);
    else middles.push(top + heightOf(item) / 2);
    top += heightOf(item);
  }
  return middles.filter((middle) => middle < point).length;
}

/** Where the line that shows a dragged item's landing place sits: above the item it goes before. */
function dropLineTop(keys: readonly string[], heights: ReadonlyMap<string, number>, drag: Reorder) {
  const others = keys.filter((item) => item !== drag.key);
  let top = 0;
  for (const item of keys) {
    if (item === others[drag.to]) return top;
    top += heights.get(item) ?? 0;
  }
  return top;
}

/** What another list needs to know of a list to drop an item into it: where it is and its rows. */
type ListHandle = {
  container(): View | null;
  keys(): readonly string[];
  heights: ReadonlyMap<string, number>;
};
/** Adds a list under a key; the function it returns removes it. */
type RegisterList = (key: string, handle: ListHandle) => () => void;

/**
 * Lets a dragged item leave its list for another one. The list asks it on every move whether the
 * pointer has left the list's own area; while it has, the list shows no landing place of its own,
 * and on release the transfer takes the drop: into another list that takes the item, or nowhere.
 */
type DragTransfer = {
  start(key: string): void;
  /** Whether the pointer, at `pointerX`, `pointerY` in the window, is away from the item's own list. */
  move(key: string, pointerX: number, pointerY: number): boolean;
  /** Takes the drop while the pointer is away from the item's own list; false leaves it to the list. */
  drop(key: string): boolean;
  end(): void;
};

/** The height of the rows before the one at `index`: where an item dropped at `index` lands. */
function topOfIndex(keys: readonly string[], heights: ReadonlyMap<string, number>, index: number) {
  return keys.slice(0, index).reduce((top, key) => top + (heights.get(key) ?? 0), 0);
}

/**
 * A list whose items the user drags by their first row to another place. The item follows the
 * pointer, a line shows where it will land, and dropping it hands the new order and the item to
 * `onDrop`.
 * Scrolling the sidebar during a drag keeps the item under the pointer. With `transfer`, an item
 * can also be dropped into another list.
 */
function SortableList<Item>({
  theme,
  items,
  keyOf,
  scroll,
  onDrop,
  renderItem,
  registryKey,
  register,
  transfer,
  incoming,
  liftKey,
  highlightKey,
}: {
  theme: PluginTheme;
  items: readonly Item[];
  keyOf(item: Item): string;
  scroll: DragScroll;
  onDrop(keys: readonly string[], dragged: string): void;
  /** Spread `dragHandlers` on the row that starts a drag; they are undefined where rows cannot be dragged. */
  renderItem(item: Item, dragHandlers: GestureResponderHandlers | undefined): ReactNode;
  /** Makes the list known under this key, so that items dragged from other lists can land in it. */
  registryKey?: string;
  register?: RegisterList;
  transfer?: DragTransfer;
  /** Where an item dragged from another list would land, as an index among this list's items. */
  incoming?: number | null;
  /** An item drawn above the others, as one of its rows is dragged out over them. */
  liftKey?: string | null;
  /** An item outlined as the place a dragged item from another list will go. */
  highlightKey?: string | null;
}) {
  const keys = items.map(keyOf);
  const [drag, setDrag] = useState<Reorder | null>(null);
  const container = useRef<View>(null);
  const latest = useRef({ keys, onDrop, transfer });
  latest.current = { keys, onDrop, transfer };
  // The list, not the row, takes over a drag: React Native asks only the pointer's ancestors, so
  // a row the pointer has already left could not start one. A row only notes that it was pressed.
  // Made once, so what it runs reads the latest list through refs.
  const [dragger] = useState(() => {
    const heights = new Map<string, number>();
    const offset = new Animated.Value(0);
    const rows = new Map<string, GestureResponderHandlers>();
    // The row pressed and when its press started: a row pressed in an earlier press is no row.
    let pressed: { key: string; at: number } | null = null;
    // How far the pointer had moved when the drag began; the drag's own moves count from there.
    let claimDy = 0;
    // Where the pointer was when the drag began, in the window.
    let claimX = 0;
    let claimY = 0;
    let session:
      | (Reorder & { startScroll: number; pointerDy: number; pointerX: number; pointerY: number })
      | null = null;
    const follow = () => {
      if (!session) return;
      const dy = session.pointerDy + scroll.y - session.startScroll;
      offset.setValue(dy);
      // Away from this list's own area, this list shows no landing place.
      const away = latest.current.transfer?.move(session.key, session.pointerX, session.pointerY) ?? false;
      const to = away ? session.from : dropIndex(latest.current.keys, heights, session.key, dy);
      if (to === session.to) return;
      session.to = to;
      setDrag({ key: session.key, from: session.from, to });
    };
    const start = () => {
      const key = pressed?.key;
      const from = key === undefined ? -1 : latest.current.keys.indexOf(key);
      if (key === undefined || from < 0) return;
      session = {
        key,
        from,
        to: from,
        startScroll: scroll.y,
        pointerDy: claimDy,
        pointerX: claimX,
        pointerY: claimY,
      };
      scroll.onScroll = follow;
      latest.current.transfer?.start(key);
      setDrag({ key, from, to: from });
      follow();
    };
    const stop = () => {
      if (session) latest.current.transfer?.end();
      session = null;
      pressed = null;
      if (scroll.onScroll === follow) scroll.onScroll = null;
    };
    const finish = (drop: boolean) => {
      const current = session;
      const transferred = drop && current !== null && (latest.current.transfer?.drop(current.key) ?? false);
      stop();
      setDrag(null);
      ignorePressesAfterDrop();
      if (!drop || !current || transferred) return;
      // The list may have changed during the drag, so compare with it as it is now.
      const { keys } = latest.current;
      const order = keys.filter((key) => key !== current.key);
      order.splice(current.to, 0, current.key);
      if (order.length === keys.length && order.every((key, index) => key === keys[index])) return;
      latest.current.onDrop(order, current.key);
    };
    const list = PanResponder.create({
      // Each press starts with no row of this list pressed; the row pressed, if any, notes itself next.
      onStartShouldSetPanResponderCapture: () => {
        pressed = null;
        return false;
      },
      // A press opens the row; moving it up or down while pressed drags it instead.
      onMoveShouldSetPanResponderCapture: (event, gesture) => {
        const { touchBank, indexOfSingleActiveTouch } = touchHistoryOf(event);
        const wants =
          pressed !== null &&
          touchBank[indexOfSingleActiveTouch]?.startTimeStamp === pressed.at &&
          Math.abs(gesture.dy) > DRAG_SLOP &&
          Math.abs(gesture.dy) > Math.abs(gesture.dx);
        // The drag's gesture starts again from zero where it is granted.
        if (wants) {
          claimDy = gesture.dy;
          claimX = gesture.moveX;
          claimY = gesture.moveY;
        }
        return wants;
      },
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: start,
      onPanResponderMove: (_event, gesture) => {
        if (session) {
          session.pointerDy = claimDy + gesture.dy;
          session.pointerX = gesture.moveX;
          session.pointerY = gesture.moveY;
        }
        follow();
      },
      onPanResponderRelease: () => finish(true),
      onPanResponderTerminate: () => finish(false),
    });
    const rowHandlersFor = (key: string): GestureResponderHandlers => {
      let handlers = rows.get(key);
      if (!handlers) {
        handlers = {
          onStartShouldSetResponderCapture: (event) => {
            // A finger on a touch screen scrolls the sidebar instead.
            const touch = (event.nativeEvent as { type?: string }).type === "touchstart";
            pressed = touch ? null : { key, at: touchHistoryOf(event).mostRecentTimeStamp };
            return false;
          },
        };
        rows.set(key, handlers);
      }
      return handlers;
    };
    return { heights, offset, listHandlers: list.panHandlers, rowHandlersFor, stop };
  });
  useEffect(() => dragger.stop, [dragger]);
  useEffect(() => {
    if (!registryKey || !register) return;
    return register(registryKey, {
      container: () => container.current,
      keys: () => latest.current.keys,
      heights: dragger.heights,
    });
  }, [registryKey, register, dragger]);

  if (!CAN_DRAG) return <>{items.map((item, index) => <Fragment key={keys[index]}>{renderItem(item, undefined)}</Fragment>)}</>;
  const lineTop =
    drag && drag.to !== drag.from
      ? dropLineTop(keys, dragger.heights, drag)
      : incoming != null
        ? topOfIndex(keys, dragger.heights, incoming)
        : null;
  return (
    <View ref={container} {...dragger.listHandlers}>
      {items.map((item, index) => {
        const key = keys[index];
        return (
          <Animated.View
            key={key}
            onLayout={(event) => dragger.heights.set(key, event.nativeEvent.layout.height)}
            style={[
              liftKey === key ? { zIndex: 1 } : null,
              highlightKey === key
                ? { borderRadius: 6, outlineWidth: 1, outlineStyle: "solid", outlineColor: theme.colors.accent }
                : null,
              drag?.key === key
                ? {
                    zIndex: 1,
                    borderRadius: 6,
                    backgroundColor: theme.colors.surface2,
                    outlineWidth: 1,
                    outlineStyle: "solid",
                    outlineColor: theme.colors.border,
                    transform: [{ translateY: dragger.offset }],
                  }
                : null,
            ]}
          >
            {renderItem(item, dragger.rowHandlersFor(key))}
          </Animated.View>
        );
      })}
      {lineTop === null ? null : (
        <View
          style={{
            position: "absolute",
            zIndex: 2,
            left: 0,
            right: 0,
            top: lineTop - 1,
            height: 2,
            borderRadius: 1,
            backgroundColor: theme.colors.accent,
            pointerEvents: "none",
          }}
        />
      )}
    </View>
  );
}

/** Says that the open workspace is being archived, for a user who looks at the chat. */
function useArchivingToast(view: PluginSidebarViewProps) {
  const toast = useToast();
  const open = view.active.workspace;
  const archiving = useArchiving().has(open?.id ?? "");
  const name = useWorkspace(open ?? "", (item) => (isHome(item) ? goalName(item) : displayName(item)));
  useEffect(() => {
    if (archiving && name) toast.show(`Archiving "${name}"…`, { durationMs: 5000 });
  }, [archiving]);
}

/** A row's name while Paseo creates the workspace, or checks it before archiving it. */
function PendingName({
  theme,
  doing,
  name,
  lines,
}: {
  theme: PluginTheme;
  doing: "Archiving…" | "Creating…";
  name: string;
  lines: number;
}) {
  return (
    <Text
      numberOfLines={lines}
      style={{
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 0,
        color: theme.colors.foregroundMuted,
        fontSize: fontSizes(theme).body,
      }}
    >
      <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>{doing} </Text>
      {name}
    </Text>
  );
}

/** Rows of workspaces Paseo is creating, until it lists them. There is nothing to open yet. */
function CreatingRows({ theme, items, indent }: { theme: PluginTheme; items: readonly Creation[]; indent: number }) {
  return items.map((item) => (
    <View
      key={item.id}
      accessibilityLabel={`Creating ${item.name}`}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: 30,
        paddingLeft: indent,
        paddingRight: 8,
        paddingVertical: 4,
      }}
    >
      <Icon name={item.home ? "Target" : "CirclePlus"} size={item.home ? 16 : 12} color={theme.colors.foreground} />
      <PendingName theme={theme} doing="Creating…" name={item.name} lines={item.home ? 1 : 2} />
    </View>
  ));
}

/** How long after leaving a task its archive still takes the user to the goal's main chat. */
const RETURN_WINDOW_MS = 5_000;
/** How long to wait on a task that is gone for Paseo to move away from it on its own. */
const REDIRECT_DELAY_MS = 500;

/**
 * After the open task of a goal is archived, opens the goal's main chat instead of Paseo's empty
 * New workspace screen, so the user stays in the goal's flow. Paseo moves away from an archived
 * workspace first; this follows once the user is on no workspace, or on the archived one once it
 * is gone (an agent archived it). A task archived while the user works elsewhere moves nothing.
 */
function useReturnToGoalOnArchive(view: PluginSidebarViewProps, goals: readonly WorkspaceRef[]) {
  const { navigation, layout } = view;
  const open = view.active.workspace;
  const openGoalId = useWorkspace(open ?? "", (item) => {
    const goal = item.metadata[GOAL_KEY];
    return !isHome(item) && typeof goal === "string" ? goal : null;
  });
  const [watched, setWatched] = useState<{ task: WorkspaceRef; goalId: string } | null>(null);
  const leftAt = useRef<number | null>(null);
  // Null once the archived workspace has left the list.
  const taskState = useWorkspace(watched?.task ?? "", (item) => (item.archivingAt ? "archiving" : "open"));

  useEffect(() => {
    if (!open) {
      leftAt.current ??= Date.now();
      return;
    }
    leftAt.current = null;
    setWatched((current) =>
      openGoalId
        ? current?.task.key === open.key && current.goalId === openGoalId
          ? current
          : { task: open, goalId: openGoalId }
        : current?.task.key === open.key
          ? current
          : null,
    );
  }, [open?.key, openGoalId]);

  useEffect(() => {
    if (!watched || taskState === "open") return;
    const goToGoal = () => {
      setWatched(null);
      const goal = goals.find(
        (reference) => reference.hostId === watched.task.hostId && reference.id === watched.goalId,
      );
      if (!goal) return;
      navigation.openWorkspace(goal);
    };
    if (open?.key === watched.task.key) {
      // Still on the task: wait until it is gone, then give Paseo's own redirect a moment to land
      // first, so it does not replace the goal's main chat.
      if (taskState === "archiving") return;
      const timer = setTimeout(goToGoal, REDIRECT_DELAY_MS);
      return () => clearTimeout(timer);
    }
    if (!open && leftAt.current !== null && Date.now() - leftAt.current < RETURN_WINDOW_MS) goToGoal();
    else setWatched(null);
  }, [watched, taskState, open?.key, goals, navigation]);
}

/** The key the list of goals is known by to the lists of tasks, whose keys are their goals' keys. */
const GOALS_LIST = "goals";

/** Where a task dragged out of its goal would go: another goal, at an index among its tasks. */
type TransferTarget = { goalKey: string; index: number };

/**
 * Moves a task to another goal by dragging it there. When a task's drag starts, the sidebar, the
 * list of goals and each goal's task list are measured. While the pointer is over another goal of
 * the same host, that goal is outlined and a line in its tasks shows where the task will land;
 * dropping it there hands the move to `onMove`. Dropped anywhere else outside its own goal, or
 * outside the sidebar, the task stays where it was.
 */
function useTaskTransfer(
  scroll: DragScroll,
  viewport: { readonly current: View | null },
  goals: readonly WorkspaceRef[],
  onMove: (taskKey: string, fromGoal: string, target: TransferTarget) => void,
) {
  const [state, setState] = useState<{ from: string | null; target: TransferTarget | null }>({
    from: null,
    target: null,
  });
  const latest = useRef({ goals, onMove });
  latest.current = { goals, onMove };
  // Made once: the lists' drag code keeps the transfers it is given.
  const [controller] = useState(() => {
    const lists = new Map<string, ListHandle>();
    const transfers = new Map<string, DragTransfer>();
    // Where each list starts in the sidebar's content (its place in the window plus the scroll
    // offset), and the sidebar's box in the window, measured as the drag begins.
    let tops: Map<string, number> | null = null;
    let bounds: { x: number; y: number; width: number; height: number } | null = null;
    // Whether the pointer is away from the dragged task's own goal, and the goal it would join.
    let away = false;
    let target: TransferTarget | null = null;
    const setTarget = (next: TransferTarget | null) => {
      if (next?.goalKey === target?.goalKey && next?.index === target?.index) return;
      target = next;
      setState((current) => ({ ...current, target: next }));
    };
    const register: RegisterList = (key, handle) => {
      lists.set(key, handle);
      return () => {
        if (lists.get(key) === handle) lists.delete(key);
      };
    };
    const placeOf = (
      fromGoal: string,
      pointerX: number,
      pointerY: number,
    ): { away: boolean; target: TransferTarget | null } => {
      const goalList = lists.get(GOALS_LIST);
      const goalsTop = tops?.get(GOALS_LIST);
      // Until it is measured, the task stays in its own list.
      if (!tops || !bounds || !goalList || goalsTop === undefined) return { away: false, target: null };
      const inside =
        pointerX >= bounds.x &&
        pointerX < bounds.x + bounds.width &&
        pointerY >= bounds.y &&
        pointerY < bounds.y + bounds.height;
      if (!inside) return { away: true, target: null };
      const y = pointerY + scroll.y;
      let top = goalsTop;
      let hit: string | null = null;
      for (const key of goalList.keys()) {
        const height = goalList.heights.get(key) ?? 0;
        if (y >= top && y < top + height) hit = key;
        top += height;
      }
      if (hit === fromGoal) return { away: false, target: null };
      const { goals } = latest.current;
      const source = goals.find((goal) => goal.key === fromGoal);
      const goal = goals.find((item) => item.key === hit);
      // Goals and their tasks live on one host.
      if (!goal || !source || goal.hostId !== source.hostId) return { away: true, target: null };
      const list = lists.get(goal.key);
      const listTop = tops.get(goal.key);
      // Its tasks are folded, or it has none: the task joins at the end.
      if (!list || listTop === undefined) {
        return { away: true, target: { goalKey: goal.key, index: Number.MAX_SAFE_INTEGER } };
      }
      // After each task whose first row's middle the pointer has passed.
      let rowTop = listTop;
      let index = 0;
      for (const key of list.keys()) {
        const height = list.heights.get(key) ?? 0;
        if (rowTop + Math.min(GRAB_POINT, height / 2) < y) index += 1;
        rowTop += height;
      }
      return { away: true, target: { goalKey: goal.key, index } };
    };
    const forGoal = (goalKey: string): DragTransfer => {
      let transfer = transfers.get(goalKey);
      if (!transfer) {
        transfer = {
          start: () => {
            const measured = new Map<string, number>();
            tops = measured;
            bounds = null;
            viewport.current?.measureInWindow((x, y, width, height) => {
              if (tops === measured) bounds = { x, y, width, height };
            });
            for (const [key, list] of lists) {
              list.container()?.measureInWindow((_x, y) => measured.set(key, y + scroll.y));
            }
            away = false;
            target = null;
            setState({ from: goalKey, target: null });
          },
          move: (_key, pointerX, pointerY) => {
            const place = placeOf(goalKey, pointerX, pointerY);
            away = place.away;
            setTarget(place.target);
            return away;
          },
          drop: (key) => {
            if (!away) return false;
            if (target) latest.current.onMove(key, goalKey, target);
            return true;
          },
          end: () => {
            tops = null;
            bounds = null;
            away = false;
            target = null;
            setState({ from: null, target: null });
          },
        };
        transfers.set(goalKey, transfer);
      }
      return transfer;
    };
    return { register, forGoal };
  });
  return { ...controller, from: state.from, target: state.target };
}

/**
 * The width at the end of a thread's row that its time, ⋯ and ⌘ number share, so swapping them
 * never re-wraps the name. A row that changed height under the pointer would lose its hover, change
 * back and flicker. It fits "⌘4", the widest of them; anything wider reaches into the gap before it.
 */
function endSlotWidth(fontSize: number): number {
  return Math.ceil(fontSize * 2.25);
}

/** Which row's ⋯ menu is open, by workspace ref key: one at a time across the sidebar. */
const RowMenuContext = createContext<{ openKey: string | null; setOpenKey(key: string | null): void }>({
  openKey: null,
  setOpenKey: () => {},
});

function useRowMenu(key: string) {
  const { openKey, setOpenKey } = useContext(RowMenuContext);
  // On web a row's hover ends when the pointer enters the ⋯ inside it, so the ⋯ notes its own.
  const [overButton, setOverButton] = useState(false);
  const open = openKey === key;
  return {
    open,
    overButton,
    setOverButton,
    /** Whether to show the ⋯, given whether the pointer is on its row. */
    shown: (rowHovered: boolean) => rowHovered || overButton || open,
    toggle: () => setOpenKey(open ? null : key),
    close: () => setOpenKey(null),
  };
}

/** The names of the connected machines by host id, or null when there is only one. */
function useMachines(): ReadonlyMap<string, string> | null {
  const hosts = useHosts();
  return useMemo(() => {
    const online = hosts.filter((host) => host.status === "online");
    return online.length > 1 ? new Map(online.map((host) => [host.serverId, host.label])) : null;
  }, [hosts]);
}

/** The machine names to show under threads; null when they are hidden or there is one machine. */
const MachinesContext = createContext<ReadonlyMap<string, string> | null>(null);

/** The name of a machine, on a small line of its own. */
function MachineName({ theme, name }: { theme: PluginTheme; name: string | undefined }) {
  if (!name) return null;
  return (
    <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: fontSizes(theme).small }}>
      {name}
    </Text>
  );
}

export function GoalsSidebar(view: PluginSidebarViewProps) {
  const { theme } = view;
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const menus = useMemo(() => ({ openKey: openMenu, setOpenKey: setOpenMenu }), [openMenu]);
  const { values, flip, flipMachines, setGoalSort, setGoalOrder, setTaskOrder } = useLayout();
  const machines = useMachines();
  // Goals start expanded; the layout remembers the ones the user folded.
  const toggleGoal = useCallback<Toggle>((key) => flip("collapsed", `goal:${key}`), [flip]);
  const toggleSection = useCallback<Toggle>((key) => flip("collapsed", key), [flip]);
  const [chooser, setChooser] = useState<"project" | "sort" | "filter" | null>(null);
  const now = useNow();
  const scroll = useRef<DragScroll>({ y: 0, onScroll: null }).current;
  const viewport = useRef<View>(null);

  const sort = values.goalSort;
  const listed = useWorkspaces({
    where: (item) => isHome(item) && isVisible(item),
    // A custom order puts goals it does not hold yet first, newest first.
    orderBy: sort === "created" || sort === "custom" ? byGoalStart : byGoalName,
  });
  const goalIds = useMemo(
    () => new Set(listed.map((reference) => `${reference.hostId}/${reference.id}`)),
    [listed],
  );
  // Each goal with its tasks, the goal with the latest activity first: groups keep the order of
  // their first item.
  const activity = useWorkspaces({
    where: (item) => {
      if (sort !== "recent" || !isVisible(item)) return false;
      const goal = goalIdOf(item);
      return goal !== null && goalIds.has(`${item.hostId}/${goal}`);
    },
    orderBy: byRecent,
    groupBy: (item) => `${item.hostId}/${goalIdOf(item) ?? ""}`,
  });
  const goals = useMemo(() => {
    if (sort === "custom") {
      const rank = new Map(values.goalOrder.map((key, index) => [key, index]));
      return [...listed].sort((a, b) => (rank.get(a.key) ?? -1) - (rank.get(b.key) ?? -1));
    }
    if (sort !== "recent") return listed;
    const rank = new Map(activity.map((group, index) => [group.key, index]));
    const rankOf = (goal: WorkspaceRef) => rank.get(`${goal.hostId}/${goal.id}`) ?? rank.size;
    return [...listed].sort((a, b) => rankOf(a) - rankOf(b));
  }, [listed, activity, sort, values.goalOrder]);
  useReturnToGoalOnArchive(view, goals);
  useArchivingEnd(useWorkspaces({ where: isVisible }));
  useArchivingToast(view);
  const others = useWorkspaces({
    where: (item) => {
      if (!isVisible(item) || isHome(item)) return false;
      const goal = item.metadata[GOAL_KEY];
      return !(typeof goal === "string" && goalIds.has(`${item.hostId}/${goal}`));
    },
    orderBy: byName,
    groupBy: (item) => ({
      key: item.project?.key ?? "none",
      title: item.projectDisplayName ?? "Other",
    }),
  });

  const isGoalTask = (item: PluginWorkspaceSnapshot) => {
    if (!isVisible(item) || isHome(item)) return false;
    const goal = item.metadata[GOAL_KEY];
    return typeof goal === "string" && goalIds.has(`${item.hostId}/${goal}`);
  };
  // Tasks keep their place: the first to join the goal comes first, and a new task joins at the
  // end, until the user drags them into an order of their own.
  const tasksByGoal = useWorkspaces({
    where: isGoalTask,
    orderBy: byJoined,
    groupBy: (item) => `${item.hostId}/${String(item.metadata[GOAL_KEY])}`,
  });
  // The same tasks by the workspace whose agent created them, so that a workspace a task's agent
  // started (a sub-agent's) shows under that task.
  const tasksByParent = useWorkspaces({
    where: isGoalTask,
    orderBy: byJoined,
    groupBy: (item) => item.parentWorkspace?.key ?? "",
  });
  const taskRank = useMemo(
    () => new Map(values.taskOrder.map((key, index) => [key, index])),
    [values.taskOrder],
  );

  const goalsCollapsed = values.collapsed.includes("goals");
  const projectsCollapsed = values.collapsed.includes("projects");
  const isExpanded = (goal: WorkspaceRef) => !values.collapsed.includes(`goal:${goal.key}`);
  /**
   * Tasks of one list (a goal's tasks, or a task's sub-tasks) in the order the user dragged them
   * into; ones never placed in this list keep their joining order after them.
   */
  const inSavedOrder = (listKey: string, tasks: readonly WorkspaceRef[]) => {
    const rankOf = (task: WorkspaceRef) =>
      taskRank.get(taskOrderKey(listKey, task.key)) ?? Number.MAX_SAFE_INTEGER;
    return [...tasks].sort((a, b) => rankOf(a) - rankOf(b));
  };
  // Tasks dragged to another goal, by ref key, with that goal's "<host>/<id>", until the daemon
  // reports them there: they show in their new goal at once.
  const [moving, setMoving] = useState<ReadonlyMap<string, string>>(() => new Map());
  const [moveError, setMoveError] = useState<string | null>(null);
  const goalOfTask = new Map(
    tasksByGoal.flatMap((group) => group.items.map((task) => [task.key, group.key] as const)),
  );
  const allTasks = tasksByGoal.flatMap((group) => group.items);
  // Ref keys hold commas, so the settled ones travel as JSON.
  const settled = [...moving]
    .filter(([key, goal]) => goalOfTask.get(key) === goal || !goalOfTask.has(key))
    .map(([key]) => key);
  const settledKey = settled.length ? JSON.stringify(settled) : "";
  useEffect(() => {
    if (!settledKey) return;
    const settled = new Set(JSON.parse(settledKey) as string[]);
    setMoving((current) => new Map([...current].filter(([key]) => !settled.has(key))));
  }, [settledKey]);
  /** A goal's tasks as the sidebar lists them, each with its sub-tasks nested under it. */
  const taskTreeOf = (goal: WorkspaceRef): readonly TaskNode[] => {
    const groupKey = `${goal.hostId}/${goal.id}`;
    const tasks = allTasks.filter((task) => (moving.get(task.key) ?? goalOfTask.get(task.key)) === groupKey);
    if (!tasks.length) return NO_TASK_NODES;
    const inGoal = new Set(tasks.map((task) => task.key));
    const childrenOf = (key: string) =>
      (tasksByParent.find((group) => group.key === key)?.items ?? NO_TASKS).filter((child) =>
        inGoal.has(child.key),
      );
    const nested = new Set(tasks.flatMap((task) => childrenOf(task.key).map((child) => child.key)));
    const nodeOf = (reference: WorkspaceRef): TaskNode => ({
      reference,
      children: inSavedOrder(reference.key, childrenOf(reference.key)).map(nodeOf),
    });
    return inSavedOrder(goal.key, tasks.filter((task) => !nested.has(task.key))).map(nodeOf);
  };
  const taskTrees = new Map(goals.map((goal) => [goal.key, taskTreeOf(goal)]));
  const tasksOf = (goal: WorkspaceRef) => taskTrees.get(goal.key) ?? NO_TASK_NODES;
  const flatten = (nodes: readonly TaskNode[]): WorkspaceRef[] =>
    nodes.flatMap((node) => [node.reference, ...flatten(node.children)]);
  /** The keys of a goal's tasks or of a task's sub-tasks, hidden ones too, in their order. */
  const listOf = (listKey: string): string[] => {
    const childrenIn = (nodes: readonly TaskNode[]): readonly TaskNode[] | undefined => {
      for (const node of nodes) {
        const found = node.reference.key === listKey ? node.children : childrenIn(node.children);
        if (found) return found;
      }
      return undefined;
    };
    const nodes = taskTrees.get(listKey) ?? childrenIn([...taskTrees.values()].flat()) ?? NO_TASK_NODES;
    return nodes.map((node) => node.reference.key);
  };

  const paseo = usePaseo();
  const transfer = useTaskTransfer(scroll, viewport, goals, (taskKey, fromGoal, target) => {
    const source = goals.find((goal) => goal.key === fromGoal);
    const goal = goals.find((item) => item.key === target.goalKey);
    const node = source && tasksOf(source).find((item) => item.reference.key === taskKey);
    if (!source || !goal || !node) return;
    // The task takes its place in the goal's order, and leaves the old goal's.
    const sourceOrder = tasksOf(source).map((item) => item.reference.key);
    const targetOrder = tasksOf(goal).map((item) => item.reference.key);
    const shownOrder = shownTasksOf(goal).map((item) => item.reference.key);
    const last = target.index > shownOrder.length;
    shownOrder.splice(target.index, 0, taskKey);
    setTaskOrder(goal.key, last ? [...targetOrder, taskKey] : withDragged(targetOrder, shownOrder, taskKey));
    setTaskOrder(source.key, sourceOrder.filter((key) => key !== taskKey));
    // Its sub-tasks go with it, after it. Each joins a moment after the one before, so they keep
    // their order.
    const moved = [node.reference, ...flatten(node.children)];
    const goalKey = `${goal.hostId}/${goal.id}`;
    setMoveError(null);
    setMoving((current) => new Map([...current, ...moved.map((reference) => [reference.key, goalKey] as const)]));
    const joined = Date.now();
    void (async () => {
      let done = 0;
      try {
        for (const [index, reference] of moved.entries()) {
          await paseo.workspaces
            .ref(reference)
            .setMetadata(membership({ kind: "task", goalId: goal.id }, new Date(joined + index).toISOString()));
          done += 1;
        }
      } catch (error) {
        const keys = new Set(moved.map((reference) => reference.key));
        setMoving((current) => new Map([...current].filter(([key]) => !keys.has(key))));
        const reason = error instanceof Error ? error.message : String(error);
        if (done === 0) {
          // The task stayed: it keeps its old place.
          setTaskOrder(source.key, sourceOrder);
          setTaskOrder(goal.key, targetOrder);
          setMoveError(`Could not move the task to the other goal: ${reason}`);
        } else {
          const left = moved.length - done;
          setMoveError(
            `Moved the task, but ${left} of its sub-tasks stayed in the old goal: ${reason}. Drag them over to finish.`,
          );
        }
      }
    })();
  });

  // The status filter: threads with a status the user hid are left out, except the one open. Goals
  // always show, whatever the state of their main chat and tasks.
  const hiddenStatuses = values.hiddenStatuses;
  const filtered = hiddenStatuses.length > 0;
  const activeKey = view.active.workspace?.key;
  // Opening a thread marked as unread, by a press, a key or a link, marks it as read. One marked while
  // it is open keeps the mark until it is opened again.
  const openedKey = useRef(activeKey);
  const activeMarked = useWorkspace(view.active.workspace ?? "", isMarkedUnread) ?? false;
  useEffect(() => {
    if (openedKey.current === activeKey) return;
    openedKey.current = activeKey;
    if (activeMarked && view.active.workspace) markRead(paseo, view.active.workspace);
    // Only a change of the open thread counts, not a change of its mark.
  }, [activeKey]);
  const hiddenRefs = useWorkspaces({
    where: (item) => filtered && isVisible(item) && hiddenStatuses.includes(statusOf(item, now)),
  });
  const hiddenKeys = useMemo(() => new Set(hiddenRefs.map((reference) => reference.key)), [hiddenRefs]);
  const shows = (reference: WorkspaceRef) =>
    !filtered || !hiddenKeys.has(reference.key) || reference.key === activeKey;
  const shownNodes = (nodes: readonly TaskNode[]): TaskNode[] =>
    nodes.flatMap((node) => {
      const children = shownNodes(node.children);
      return shows(node.reference) || children.length ? [{ reference: node.reference, children }] : [];
    });
  const shownTrees = filtered
    ? new Map(goals.map((goal) => [goal.key, shownNodes(tasksOf(goal))]))
    : taskTrees;
  const shownTasksOf = (goal: WorkspaceRef) => shownTrees.get(goal.key) ?? NO_TASK_NODES;
  const shownOthers = filtered
    ? others
        .map((group) => ({ ...group, items: group.items.filter(shows) }))
        .filter((group) => group.items.length > 0)
    : others;

  // The rows as they appear: each goal, then its tasks when expanded, then the project folders'
  // workspaces. Cmd+1..9 go to the first nine threads among them, goals left out.
  const order: WorkspaceRef[] = [];
  const threads: WorkspaceRef[] = [];
  if (!goalsCollapsed)
    for (const goal of goals) {
      order.push(goal);
      if (!isExpanded(goal)) continue;
      const tasks = flatten(shownTasksOf(goal));
      order.push(...tasks);
      threads.push(...tasks);
    }
  if (!projectsCollapsed)
    for (const group of shownOthers) {
      if (values.collapsed.includes(group.key)) continue;
      order.push(...group.items);
      threads.push(...group.items);
    }
  const targets = threads.slice(0, JUMP_SLOTS);
  const targetKey = targets.map((reference) => reference.key).join(",");
  const numbers = useMemo(
    () => new Map(targets.map((reference, index) => [reference.key, index + 1])),
    // targetKey identifies the targets.
    [targetKey],
  );
  // Cmd+] and Cmd+[ step among the threads, leaving out goals and threads put off until tomorrow,
  // from the open row: the open workspace, or its goal while the goal is folded. From a row they
  // leave out, they go to the threads just below or above it.
  const waiting = useWorkspaces({ where: (item) => isVisible(item) && isWaiting(item.metadata[WAIT_KEY], now) });
  const waitingKeys = useMemo(() => new Set(waiting.map((reference) => reference.key)), [waiting]);
  const steps = threads.filter((reference) => !waitingKeys.has(reference.key));
  const openRow = order.findIndex(
    (reference) =>
      reference.key === activeKey ||
      (taskTrees.has(reference.key) && !isExpanded(reference) && containsTask(tasksOf(reference), activeKey)),
  );
  const stepKeys = new Set(steps.map((reference) => reference.key));
  const current =
    openRow < 0
      ? null
      : stepKeys.has(order[openRow].key)
        ? steps.indexOf(order[openRow])
        : order.slice(0, openRow).filter((reference) => stepKeys.has(reference.key)).length - 0.5;
  const stepsKey = steps.map((reference) => reference.key).join(",");
  const { navigation } = view;
  useEffect(() => {
    setJumpTargets(steps, (target) => navigation.openWorkspace(target), current, targets);
    // stepsKey and targetKey identify the rows.
  }, [stepsKey, targetKey, current, navigation]);
  useEffect(() => () => setJumpTargets([], null), []);
  useActionScope(JUMP_SCOPE);
  const held = useModifierHeld();

  // A new thread shows under its goal, also a folded one, and where no such goal is drawn right under
  // the section's title: the user who just sent it looks for it.
  const creating = useCreating();
  const creatingIn = (goal: WorkspaceRef) => creating.filter((item) => !item.home && item.goalId === goal.id);
  const creatingFree = creating.filter((item) => !item.home && !item.goalId);
  const creatingLoose = creating.filter(
    (item) => item.home || (item.goalId && (goalsCollapsed || !goals.some((goal) => goal.id === item.goalId))),
  );

  return (
    <RowMenuContext.Provider value={menus}>
    <MachinesContext.Provider value={values.showMachines ? machines : null}>
    <View ref={viewport} style={{ flex: 1 }}>
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ paddingHorizontal: 8, paddingBottom: 16 }}
      onScroll={
        CAN_DRAG
          ? (event: NativeSyntheticEvent<NativeScrollEvent>) => {
              scroll.y = event.nativeEvent.contentOffset.y;
              scroll.onScroll?.();
            }
          : undefined
      }
      scrollEventThrottle={CAN_DRAG ? 16 : undefined}
    >
      <GoalStamper />
      <OldThreadsTabs />
      <SectionHeader
        theme={theme}
        title="Goals"
        collapsed={goalsCollapsed}
        current={goalsCollapsed && goals.some((goal) => goal.key === activeKey || containsTask(tasksOf(goal), activeKey))}
        onToggle={() => toggleSection("goals")}
        actions={[
          {
            icon: filtered ? "FunnelX" : "Funnel",
            label: filtered ? "Filter threads by status (some statuses hidden)" : "Filter threads by status",
            active: filtered,
            onPress: () => setChooser((value) => (value === "filter" ? null : "filter")),
          },
          {
            icon: "ArrowUpDown",
            label: "Sort goals",
            onPress: () => setChooser((value) => (value === "sort" ? null : "sort")),
          },
          {
            icon: "Plus",
            label: "New goal",
            onPress: () => setChooser((value) => (value === "project" ? null : "project")),
          },
        ]}
      />
      {chooser === "filter" ? (
        <FilterChooser
          theme={theme}
          hidden={hiddenStatuses}
          onToggle={(status) => flip("hiddenStatuses", status)}
          machines={machines ? { shown: values.showMachines, onToggle: flipMachines } : undefined}
        />
      ) : null}
      {chooser === "sort" ? (
        <SortChooser
          theme={theme}
          value={sort}
          onChoose={(value) => {
            setChooser(null);
            // Until goals are dragged, the custom order starts as the order on screen.
            if (value === "custom" && !values.goalOrder.length) setGoalOrder(goals.map((goal) => goal.key));
            else setGoalSort(value);
          }}
        />
      ) : null}
      {chooser === "project" ? (
        <ProjectChooser
          view={view}
          machines={machines}
          onChoose={(project) => {
            setChooser(null);
            setPendingIntent({ kind: "new", hostId: project.hostId, projectId: project.id });
            view.navigation.openProject(project);
          }}
        />
      ) : null}
      {moveError ? (
        <Text
          accessibilityRole="button"
          accessibilityLabel={`${moveError}. Press to hide.`}
          onPress={() => setMoveError(null)}
          style={{ paddingHorizontal: 8, paddingVertical: 4, color: theme.colors.statusDanger, fontSize: fontSizes(theme).small }}
        >
          {moveError}
        </Text>
      ) : null}
      <CreatingRows theme={theme} items={creatingLoose} indent={28} />
      {goalsCollapsed ? null : goals.length ? (
        <SortableList
          theme={theme}
          items={goals}
          keyOf={(reference) => reference.key}
          scroll={scroll}
          onDrop={(keys) => setGoalOrder(keys)}
          registryKey={GOALS_LIST}
          register={transfer.register}
          liftKey={transfer.from}
          highlightKey={transfer.target?.goalKey ?? null}
          renderItem={(reference, dragHandlers) => (
            <GoalRow
              reference={reference}
              view={view}
              tasks={shownTasksOf(reference)}
              tasksHidden={filtered && tasksOf(reference).length > 0}
              creating={creatingIn(reference)}
              expanded={isExpanded(reference)}
              onToggle={toggleGoal}
              now={now}
              numbers={numbers}
              held={held}
              dragHandlers={dragHandlers}
              scroll={scroll}
              onTaskDrop={(listKey, keys, dragged) =>
                setTaskOrder(listKey, withDragged(listOf(listKey), keys, dragged))
              }
              transfer={transfer.forGoal(reference.key)}
              register={transfer.register}
              incoming={transfer.target?.goalKey === reference.key ? transfer.target.index : null}
            />
          )}
        />
      ) : (
        <Hint theme={theme}>
          No goals yet. Press + to start one, or run "Make this workspace a goal" from the Command
          Center.
        </Hint>
      )}

      <SectionHeader
        theme={theme}
        title="Projects"
        collapsed={projectsCollapsed}
        current={projectsCollapsed && others.some((group) => group.items.some((item) => item.key === activeKey))}
        onToggle={() => toggleSection("projects")}
      />
      <CreatingRows theme={theme} items={creatingFree} indent={22} />
      {projectsCollapsed
        ? null
        : shownOthers.map((group) => (
            <ProjectGroup
              key={group.key}
              title={group.title ?? "Other"}
              items={group.items}
              view={view}
              collapsed={values.collapsed.includes(group.key)}
              onToggle={() => toggleSection(group.key)}
              now={now}
              numbers={numbers}
              held={held}
            />
          ))}
    </ScrollView>
    </View>
    </MachinesContext.Provider>
    </RowMenuContext.Provider>
  );
}

function SectionHeader({
  theme,
  title,
  collapsed,
  current,
  onToggle,
  actions,
}: {
  theme: PluginTheme;
  title: string;
  collapsed: boolean;
  /** Folded, and holding the thread the user is in. */
  current?: boolean;
  onToggle(): void;
  /** Buttons at the right; an `active` one shows in the accent colour. */
  actions?: readonly { icon: string; label: string; active?: boolean; onPress(): void }[];
}) {
  const sizes = fontSizes(theme);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", marginTop: 14, marginBottom: 2 }}>
      {current ? <CurrentMarker theme={theme} /> : null}
      <Row
        theme={theme}
        onPress={onToggle}
        accessibilityLabel={`${collapsed ? "Expand" : "Collapse"} ${title}`}
        style={{ flex: 1, minHeight: 24, gap: 4 }}
      >
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.small }}>{title}</Text>
        <Icon
          name={collapsed ? "ChevronRight" : "ChevronDown"}
          size={12}
          color={theme.colors.foregroundMuted}
        />
      </Row>
      {actions?.map((action) => (
        <IconButton
          key={action.label}
          theme={theme}
          name={action.icon}
          accessibilityLabel={action.label}
          color={action.active ? theme.colors.accent : undefined}
          onPress={action.onPress}
        />
      ))}
    </View>
  );
}

function Hint({ theme, children }: { theme: PluginTheme; children: string }) {
  return (
    <Text
      style={{
        color: theme.colors.foregroundMuted,
        fontSize: fontSizes(theme).small,
        paddingHorizontal: 8,
        paddingVertical: 6,
      }}
    >
      {children}
    </Text>
  );
}

function ProjectChooser({
  view,
  machines,
  onChoose,
}: {
  view: PluginSidebarViewProps;
  /** Tells apart the same project on several machines. */
  machines: ReadonlyMap<string, string> | null;
  onChoose(project: ProjectRef): void;
}) {
  const projects = useProjects({ orderBy: "displayName" });
  return (
    <Choices theme={view.theme} title="Start the goal in which project?">
      {projects.map((reference) => (
        <ProjectChoice
          key={reference.key}
          reference={reference}
          view={view}
          machine={machines?.get(reference.hostId)}
          onChoose={onChoose}
        />
      ))}
    </Choices>
  );
}

function Choices({ theme, title, children }: { theme: PluginTheme; title?: string; children: ReactNode }) {
  return (
    <View
      style={{
        marginVertical: 4,
        paddingVertical: 4,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      {title ? <Hint theme={theme}>{title}</Hint> : null}
      {children}
    </View>
  );
}

function SortChooser({
  theme,
  value,
  onChoose,
}: {
  theme: PluginTheme;
  value: GoalSort;
  onChoose(value: GoalSort): void;
}) {
  return (
    <Choices theme={theme} title="Sort goals by">
      {GOAL_SORTS.map((option) => (
        <Row
          key={option.value}
          theme={theme}
          active={option.value === value}
          accessibilityLabel={`Sort goals by ${option.title.toLowerCase()}`}
          onPress={() => onChoose(option.value)}
        >
          <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fontSizes(theme).body }}>
            {option.title}
          </Text>
          {option.value === value ? <Icon name="Check" size={14} color={theme.colors.foreground} /> : null}
        </Row>
      ))}
      {CAN_DRAG ? <Hint theme={theme}>Drag a goal or a task to move it.</Hint> : null}
    </Choices>
  );
}

/** The statuses the sidebar shows threads with: every one is checked until the user hides some. */
function FilterChooser({
  theme,
  hidden,
  onToggle,
  machines,
}: {
  theme: PluginTheme;
  hidden: readonly string[];
  onToggle(status: ThreadStatus): void;
  /** Whether threads show their machine; left out while only one is connected. */
  machines?: { shown: boolean; onToggle(): void };
}) {
  const sizes = fontSizes(theme);
  return (
    <Choices theme={theme} title="Show threads">
      {THREAD_STATUSES.map((status) => {
        const shown = !hidden.includes(status.value);
        return (
          <Row
            key={status.value}
            theme={theme}
            accessibilityLabel={`${shown ? "Hide" : "Show"} threads: ${status.title}`}
            onPress={() => onToggle(status.value)}
          >
            {status.indicator ? (
              <StatusIcon indicator={status.indicator} theme={theme} size={12} />
            ) : (
              <Icon name="Sunrise" size={12} color={theme.colors.foreground} />
            )}
            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: sizes.body }}>
              {status.title}
            </Text>
            {shown ? <Icon name="Check" size={14} color={theme.colors.foreground} /> : null}
          </Row>
        );
      })}
      <Hint theme={theme}>The thread you have open always shows.</Hint>
      {machines ? (
        <Row
          theme={theme}
          accessibilityLabel={`${machines.shown ? "Hide" : "Show"} the machine under threads`}
          onPress={machines.onToggle}
        >
          <Icon name="Laptop" size={12} color={theme.colors.foreground} />
          <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: sizes.body }}>
            Machine name
          </Text>
          {machines.shown ? <Icon name="Check" size={14} color={theme.colors.foreground} /> : null}
        </Row>
      ) : null}
    </Choices>
  );
}

function ProjectChoice({
  reference,
  view,
  machine,
  onChoose,
}: {
  reference: ProjectRef;
  view: PluginSidebarViewProps;
  machine: string | undefined;
  onChoose(project: ProjectRef): void;
}) {
  const name = useProject(reference, (item) => item.displayName) ?? "Project";
  return (
    <Row theme={view.theme} onPress={() => onChoose(reference)} accessibilityLabel={`New goal in ${name}`}>
      <ProjectIcon project={reference} size={14} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: view.theme.colors.foreground, fontSize: fontSizes(view.theme).body }}>
          {name}
        </Text>
        <MachineName theme={view.theme} name={machine} />
      </View>
    </Row>
  );
}


function GoalRow({
  reference,
  view,
  tasks,
  tasksHidden,
  creating,
  expanded,
  onToggle,
  now,
  numbers,
  held,
  dragHandlers,
  scroll,
  onTaskDrop,
  transfer,
  register,
  incoming,
}: {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  tasks: readonly TaskNode[];
  /** The filter hid all of the goal's tasks. */
  tasksHidden: boolean;
  /** Tasks Paseo is creating. */
  creating: readonly Creation[];
  expanded: boolean;
  onToggle: Toggle;
  now: number;
  numbers: ReadonlyMap<string, number>;
  held: boolean;
  /** Dragging the goal's title row moves the goal. */
  dragHandlers: GestureResponderHandlers | undefined;
  scroll: DragScroll;
  onTaskDrop(listKey: string, keys: readonly string[], dragged: string): void;
  /** Lets the goal's tasks be dragged to another goal. */
  transfer: DragTransfer;
  register: RegisterList;
  /** Where a task dragged here from another goal would land among this goal's tasks. */
  incoming: number | null;
}) {
  const { theme } = view;
  const sizes = fontSizes(theme);
  const [renaming, setRenaming] = useState(false);
  const menu = useRowMenu(reference.key);
  const archiving = useArchiving().has(reference.id);
  const goal = useWorkspace(reference, (item) => ({
    name: goalName(item),
    project: item.project as ProjectRef | null,
    waitUntil: item.metadata[WAIT_KEY],
  }));
  const activeKey = view.active.workspace?.key;
  const active = activeKey === reference.key || (!expanded && containsTask(tasks, activeKey));

  if (!goal) return null;
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center" }} {...(renaming ? undefined : dragHandlers)}>
        {active ? <CurrentMarker theme={theme} /> : null}
        <IconButton
          theme={theme}
          name={expanded ? "ChevronDown" : "ChevronRight"}
          size={12}
          accessibilityLabel={`${expanded ? "Hide" : "Show"} tasks of ${goal.name}`}
          onPress={() => onToggle(reference.key)}
        />
        {renaming ? (
          <InlineRename
            theme={theme}
            initial={goal.name}
            fontSize={sizes.body}
            onCancel={() => setRenaming(false)}
            onSave={async (name) => {
              await renameGoal(reference, name);
              setRenaming(false);
            }}
          />
        ) : (
          <Row
            theme={theme}
            active={active}
            accessibilityLabel={`Open goal ${goal.name}. Long press to rename.`}
            onPress={() => {
              menu.close();
              view.navigation.openWorkspace(reference);
            }}
            onLongPress={() => setRenaming(true)}
            keepHover={menu.overButton}
            style={{ flex: 1, paddingLeft: 4 }}
          >
            {({ hovered }) => (
              <>
                {archiving ? (
                  <Icon name="Archive" size={16} color={theme.colors.foreground} />
                ) : isWaiting(goal.waitUntil, now) ? (
                  <Tooltip theme={theme} label="Tomorrow">
                    <Icon name="Sunrise" size={16} color={theme.colors.foreground} />
                  </Tooltip>
                ) : (
                  <Icon name="Target" size={16} color={theme.colors.foreground} />
                )}
                {archiving ? (
                  <PendingName theme={theme} doing="Archiving…" name={goal.name} lines={1} />
                ) : (
                  <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: sizes.body }}>
                    {goal.name}
                  </Text>
                )}
                {menu.shown(hovered) || view.layout.compact ? (
                  <MoreButton theme={theme} name={goal.name} menu={menu} />
                ) : null}
              </>
            )}
          </Row>
        )}
        {goal.project && !renaming ? (
          <IconButton
            theme={theme}
            name="Plus"
            size={12}
            accessibilityLabel={`New task in ${goal.name}`}
            onPress={() => {
              if (!goal.project) return;
              setPendingIntent({
                kind: "task",
                hostId: reference.hostId,
                projectId: goal.project.id,
                goalId: reference.id,
              });
              view.navigation.openProject(goal.project);
            }}
          />
        ) : null}
      </View>
      {menu.open && !renaming ? (
        <RowMenu
          view={view}
          reference={reference}
          kind="goal"
          waitUntil={goal.waitUntil}
          indent={26}
          onRename={() => setRenaming(true)}
          onClose={menu.close}
        />
      ) : null}
      {expanded ? (
        tasks.length ? (
          <TaskList
            listKey={reference.key}
            nodes={tasks}
            depth={0}
            view={view}
            now={now}
            numbers={numbers}
            held={held}
            scroll={scroll}
            onDrop={onTaskDrop}
            transfer={transfer}
            register={register}
            incoming={incoming}
          />
        ) : tasksHidden || creating.length ? null : (
          <View style={{ paddingLeft: 26 }}>
            <Hint theme={theme}>No tasks yet</Hint>
          </View>
        )
      ) : null}
      <CreatingRows theme={theme} items={creating} indent={26} />
    </View>
  );
}

function containsTask(nodes: readonly TaskNode[], key: string | undefined): boolean {
  return nodes.some((node) => node.reference.key === key || containsTask(node.children, key));
}

/** Tasks that share a goal or a parent task, each followed by its own sub-tasks. Dragging a task moves its sub-tasks with it. */
function TaskList({
  listKey,
  nodes,
  depth,
  view,
  now,
  numbers,
  held,
  scroll,
  onDrop,
  transfer,
  register,
  incoming,
}: {
  /** The goal's key for its tasks, the parent task's key for sub-tasks. */
  listKey: string;
  nodes: readonly TaskNode[];
  depth: number;
  view: PluginSidebarViewProps;
  now: number;
  numbers: ReadonlyMap<string, number>;
  held: boolean;
  scroll: DragScroll;
  onDrop(listKey: string, keys: readonly string[], dragged: string): void;
  /** A goal's own tasks (not sub-tasks) can be dragged to another goal, and take tasks from others. */
  transfer?: DragTransfer;
  register?: RegisterList;
  incoming?: number | null;
}) {
  return (
    <SortableList
      theme={view.theme}
      items={nodes}
      keyOf={(node) => node.reference.key}
      scroll={scroll}
      onDrop={(keys, dragged) => onDrop(listKey, keys, dragged)}
      registryKey={register ? listKey : undefined}
      register={register}
      transfer={transfer}
      incoming={incoming}
      renderItem={(node, dragHandlers) => (
        <>
          <WorkspaceRow
            reference={node.reference}
            view={view}
            now={now}
            indent={26 + Math.max(0, depth - 1) * SUBTASK_STEP}
            subtask={depth > 0}
            inGoal
            shortcut={held ? numbers.get(node.reference.key) : undefined}
            dragHandlers={dragHandlers}
          />
          {node.children.length ? (
            <TaskList
              listKey={node.reference.key}
              nodes={node.children}
              depth={depth + 1}
              view={view}
              now={now}
              numbers={numbers}
              held={held}
              scroll={scroll}
              onDrop={onDrop}
            />
          ) : null}
        </>
      )}
    />
  );
}

/**
 * A short accent bar in the margin left of the row of the thread the user is in. The selected
 * row's fill alone can match the sidebar's background in light themes.
 */
function CurrentMarker({ theme }: { theme: PluginTheme }) {
  return (
    <View
      style={{
        position: "absolute",
        left: -6,
        top: 8,
        bottom: 8,
        width: 3,
        borderRadius: 2,
        backgroundColor: theme.colors.accent,
        pointerEvents: "none",
      }}
    />
  );
}

function ProjectGroup({
  title,
  items,
  view,
  collapsed,
  onToggle,
  now,
  numbers,
  held,
}: {
  title: string;
  items: readonly WorkspaceRef[];
  view: PluginSidebarViewProps;
  collapsed: boolean;
  onToggle(): void;
  now: number;
  numbers: ReadonlyMap<string, number>;
  held: boolean;
}) {
  const { theme } = view;
  const project = useWorkspace(items[0] ?? "", (item) => item.project);
  const activeKey = view.active.workspace?.key;
  const current = collapsed && items.some((item) => item.key === activeKey);
  return (
    <View>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {current ? <CurrentMarker theme={theme} /> : null}
        <Row
          theme={theme}
          onPress={onToggle}
          accessibilityLabel={`${collapsed ? "Expand" : "Collapse"} ${title}`}
          style={{ flex: 1, paddingLeft: 2 }}
        >
          <Icon
            name={collapsed ? "ChevronRight" : "ChevronDown"}
            size={12}
            color={theme.colors.foregroundMuted}
          />
          {project ? <ProjectIcon project={project} size={14} /> : null}
          <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fontSizes(theme).body }}>
            {title}
          </Text>
        </Row>
        {project ? (
          <IconButton
            theme={theme}
            name="Plus"
            size={12}
            accessibilityLabel={`New workspace in ${title}`}
            onPress={() => {
              setPendingIntent(null);
              view.navigation.openProject(project);
            }}
          />
        ) : null}
      </View>
      {collapsed
        ? null
        : items.map((reference) => (
            <WorkspaceRow
              key={reference.key}
              reference={reference}
              view={view}
              now={now}
              indent={22}
              shortcut={held ? numbers.get(reference.key) : undefined}
            />
          ))}
    </View>
  );
}

function WorkspaceRow({
  reference,
  view,
  now,
  indent,
  subtask,
  inGoal,
  shortcut,
  dragHandlers,
}: {
  reference: WorkspaceRef;
  view: PluginSidebarViewProps;
  now: number;
  indent: number;
  /** A workspace a task's agent created: an arrow from its parent task's row leads to it. */
  subtask?: boolean;
  /** A task of a goal; a workspace in no goal can be added to one from its menu. */
  inGoal?: boolean;
  /** The Cmd+number of this row, while Cmd is held. */
  shortcut?: number;
  /** Dragging the row moves it among its list's rows. */
  dragHandlers?: GestureResponderHandlers;
}) {
  const { theme } = view;
  const sizes = fontSizes(theme);
  const paseo = usePaseo();
  const menu = useRowMenu(reference.key);
  const archiving = useArchiving().has(reference.id);
  const [renaming, setRenaming] = useState(false);
  const machine = useContext(MachinesContext)?.get(reference.hostId);
  const workspace = useWorkspace(reference, (item) => ({
    name: displayName(item),
    indicator: indicatorOf(item),
    markedUnread: isMarkedUnread(item),
    time: activityTime(item),
    waitUntil: item.metadata[WAIT_KEY],
  }));
  if (!workspace) return null;
  const bucket = bucketOf(workspace.indicator);
  const attention = bucket === "needs" || bucket === "review";
  // A thread put off until tomorrow shows a sunrise in place of its state icon; the tooltip has both.
  const waiting = isWaiting(workspace.waitUntil, now);
  const state = statusWord(workspace.indicator);
  const current = view.active.workspace?.key === reference.key;
  return (
    <View>
      {renaming ? (
        <View style={{ flexDirection: "row", paddingLeft: indent, paddingVertical: 2 }}>
          <InlineRename
            theme={theme}
            initial={workspace.name}
            fontSize={sizes.body}
            label="Name"
            onCancel={() => setRenaming(false)}
            onSave={async (name) => {
              await paseo.workspaces.ref(reference).setTitle(name.trim() || null);
              setRenaming(false);
            }}
          />
        </View>
      ) : (
        <View {...dragHandlers}>
          <Row
            theme={theme}
            active={current}
            accessibilityLabel={`Open ${subtask ? "sub-task " : ""}${workspace.name}`}
            onPress={() => {
              menu.close();
              if (workspace.markedUnread) markRead(paseo, reference);
              view.navigation.openWorkspace(reference);
            }}
            keepHover={menu.overButton}
            style={{ paddingLeft: indent }}
          >
            {({ hovered }) => {
              // The ⋯ takes the time's place while the pointer is on the row; phones show both.
              const time = (
                <Text style={{ flexShrink: 0, color: theme.colors.foregroundMuted, fontSize: sizes.small }}>
                  {relativeTime(workspace.time, now)}
                </Text>
              );
              return (
                <>
                  {current ? <CurrentMarker theme={theme} /> : null}
                  {subtask ? (
                    <Icon name="CornerDownRight" size={12} color={theme.colors.foregroundMuted} />
                  ) : null}
                  <Tooltip
                    theme={theme}
                    label={archiving ? "Archiving" : !waiting ? state : bucket === "idle" ? "Tomorrow" : `Tomorrow · ${state}`}
                  >
                    {archiving ? (
                      <Icon name="Archive" size={12} color={theme.colors.foreground} />
                    ) : waiting ? (
                      <Icon name="Sunrise" size={12} color={theme.colors.foreground} />
                    ) : (
                      <StatusIcon indicator={workspace.indicator} theme={theme} size={12} />
                    )}
                  </Tooltip>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    {archiving ? (
                      <PendingName theme={theme} doing="Archiving…" name={workspace.name} lines={2} />
                    ) : (
                      <Text
                        numberOfLines={2}
                        style={{
                          color: theme.colors.foreground,
                          fontSize: sizes.body,
                          fontWeight: attention ? "600" : "400",
                        }}
                      >
                        {workspace.name}
                      </Text>
                    )}
                    <MachineName theme={theme} name={machine} />
                  </View>
                  {view.layout.compact && !shortcut ? (
                    <>
                      {time}
                      <MoreButton theme={theme} name={workspace.name} menu={menu} />
                    </>
                  ) : (
                    <View
                      style={{
                        flexDirection: "row",
                        justifyContent: "flex-end",
                        flexShrink: 0,
                        width: endSlotWidth(sizes.small),
                      }}
                    >
                      {shortcut ? (
                        <Shortcut action={jumpActionId(shortcut)} />
                      ) : menu.shown(hovered) ? (
                        <MoreButton theme={theme} name={workspace.name} menu={menu} />
                      ) : (
                        time
                      )}
                    </View>
                  )}
                </>
              );
            }}
          </Row>
        </View>
      )}
      {menu.open && !renaming ? (
        <RowMenu
          view={view}
          reference={reference}
          kind={inGoal ? "task" : "free"}
          waitUntil={workspace.waitUntil}
          indent={indent}
          onRename={() => setRenaming(true)}
          onClose={menu.close}
        />
      ) : null}
    </View>
  );
}

function MoreButton({
  theme,
  name,
  menu,
}: {
  theme: PluginTheme;
  name: string;
  menu: ReturnType<typeof useRowMenu>;
}) {
  // Unmounting while hovered sends no hover end, so the row would keep its hover fill.
  const { setOverButton } = menu;
  useEffect(() => () => setOverButton(false), [setOverButton]);
  return (
    <IconButton
      theme={theme}
      name="Ellipsis"
      padding={2}
      accessibilityLabel={`More actions for ${name}`}
      onPress={menu.toggle}
      onHoverChange={setOverButton}
    />
  );
}

/**
 * The ⋯ menu under a sidebar row: rename it, add it to a goal (a workspace in no goal), put it off
 * until tomorrow, or archive it. Archive takes a second press: archiving a worktree can lose work
 * not yet committed, and archiving a goal's main chat moves its tasks to Projects. When Paseo or
 * another plugin has a reason not to archive, the menu shows it and takes one more press.
 */
function RowMenu({
  view,
  reference,
  kind,
  waitUntil,
  indent,
  onRename,
  onClose,
}: {
  view: PluginSidebarViewProps;
  reference: WorkspaceRef;
  /** A goal's main chat, a task of a goal, or a workspace in no goal. */
  kind: "goal" | "task" | "free";
  waitUntil: unknown;
  indent: number;
  onRename(): void;
  onClose(): void;
}) {
  const { theme } = view;
  const paseo = usePaseo();
  const [choosingGoal, setChoosingGoal] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Paseo's reasons not to archive, once it has given them. */
  const [warnings, setWarnings] = useState<readonly string[]>([]);
  const archive = async () => {
    const workspace = paseo.workspaces.ref(reference);
    let result = await workspace.archive({ force: warnings.length > 0 });
    if (result.warnings?.length) {
      // The second press already agreed to archive a goal; anything else is news to the user.
      const others = result.warnings.filter((warning) => warning.code !== GOAL_ARCHIVE_WARNING);
      if (others.length) {
        setWarnings(others.map((warning) => warning.message));
        return false;
      }
      result = await workspace.archive({ force: true });
    }
    if (result.error) throw new Error(result.error);
  };
  /** Closes the menu when the work is done, unless it returns false. */
  const run = (work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    work().then(
      (done) => {
        if (done !== false) return onClose();
        setBusy(false);
      },
      (reason: unknown) => {
        setError(reason instanceof Error ? reason.message : String(reason));
        setBusy(false);
      },
    );
  };
  const waiting = isWaiting(waitUntil, Date.now());
  // Only an idle thread can be marked: any other state shows in place of the mark, and a goal's row
  // shows no state at all.
  const idle = useWorkspace(reference, (item) => bucketOf(item.indicator) === "idle");
  const markedUnread = useWorkspace(reference, isMarkedUnread) ?? false;
  return (
    <View style={{ paddingLeft: indent, paddingRight: 4 }}>
      <Choices theme={theme} title={choosingGoal ? "Add to which goal?" : undefined}>
        {choosingGoal ? (
          <GoalChoices
            theme={theme}
            hostId={reference.hostId}
            onChoose={(goal) =>
              run(() => paseo.workspaces.ref(reference).setMetadata(membership({ kind: "task", goalId: goal.id })))
            }
          />
        ) : (
          <>
            <MenuItem
              theme={theme}
              icon="Pencil"
              label={kind === "goal" ? "Rename goal" : "Rename"}
              onPress={() => {
                onClose();
                onRename();
              }}
            />
            {kind === "free" ? (
              <MenuItem theme={theme} icon="Target" label="Add to goal" onPress={() => setChoosingGoal(true)} />
            ) : null}
            <MenuItem
              theme={theme}
              icon="Sunrise"
              label={waiting ? "Stop waiting" : "Wait for tomorrow"}
              onPress={() => run(() => toggleWaiting(paseo, reference, waitUntil))}
            />
            {idle && kind !== "goal" ? (
              <MenuItem
                theme={theme}
                icon={markedUnread ? "MailOpen" : "Mail"}
                label={markedUnread ? "Mark as read" : "Mark as unread"}
                onPress={() => run(() => setUnread(paseo, reference, !markedUnread))}
              />
            ) : null}
            <MenuItem
              theme={theme}
              icon="Archive"
              danger={confirming}
              label={
                !confirming
                  ? "Archive"
                  : warnings.length
                    ? "Archive anyway"
                    : kind === "goal"
                      ? "Press again to archive; its tasks move to Projects"
                      : "Press again to archive"
              }
              onPress={() => {
                if (!confirming) return setConfirming(true);
                run(archive);
              }}
            />
          </>
        )}
        {[...warnings, ...(error ? [error] : [])].map((text) => (
          <Text
            key={text}
            style={{ color: theme.colors.statusDanger, fontSize: fontSizes(theme).small, paddingHorizontal: 8 }}
          >
            {text}
          </Text>
        ))}
      </Choices>
    </View>
  );
}

function MenuItem({
  theme,
  icon,
  label,
  danger,
  onPress,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  danger?: boolean;
  onPress(): void;
}) {
  const color = danger ? theme.colors.statusDanger : theme.colors.foreground;
  return (
    <Row theme={theme} accessibilityLabel={label} onPress={onPress}>
      <Icon name={icon} size={14} color={danger ? color : theme.colors.foregroundMuted} />
      <Text numberOfLines={2} style={{ flex: 1, color, fontSize: fontSizes(theme).body }}>
        {label}
      </Text>
    </Row>
  );
}

/** The goals of one host, to add a workspace to. */
function GoalChoices({
  theme,
  hostId,
  onChoose,
}: {
  theme: PluginTheme;
  hostId: string;
  onChoose(goal: WorkspaceRef): void;
}) {
  const goals = useWorkspaces({
    hosts: [hostId],
    where: (item) => isHome(item) && isVisible(item),
    orderBy: byGoalName,
  });
  if (!goals.length) return <Hint theme={theme}>No goals yet</Hint>;
  return (
    <>
      {goals.map((goal) => (
        <GoalChoice key={goal.key} theme={theme} reference={goal} onChoose={onChoose} />
      ))}
    </>
  );
}

function GoalChoice({
  theme,
  reference,
  onChoose,
}: {
  theme: PluginTheme;
  reference: WorkspaceRef;
  onChoose(goal: WorkspaceRef): void;
}) {
  const name = useWorkspace(reference, goalName) ?? "Goal";
  return (
    <Row theme={theme} accessibilityLabel={`Add to goal ${name}`} onPress={() => onChoose(reference)}>
      <Icon name="Target" size={14} color={theme.colors.foregroundMuted} />
      <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fontSizes(theme).body }}>
        {name}
      </Text>
    </Row>
  );
}
