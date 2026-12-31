import type { PluginTheme, WorkspaceIndicator } from "@getpaseo/plugin";
import {
  usePaseo,
  useWorkspace,
  useWorkspaceLayout,
  useWorkspaces,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, TextInput } from "@getpaseo/plugin/client/ui";
import { useEffect, useState, type ReactNode } from "react";
import {
  Pressable,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { subscribeModifierHeld } from "./web";
import { GOAL_KEY, SINCE_KEY, goalIdOf, isHome, isVisible, membership } from "./goals";

export function fontSizes(theme: PluginTheme) {
  return {
    small: theme.fontSize?.sm ?? 12,
    body: theme.fontSize?.base ?? 13,
    title: theme.fontSize?.lg ?? 15,
  };
}

// On web the mouseup that drops a dragged row is followed by a click on that row, which would
// also press it: open it, or fold it when dragged by its chevron.
let pressesIgnored = false;

/** Ignores presses until the current pointer event is handled, so dropping a dragged row presses nothing. */
export function ignorePressesAfterDrop(): void {
  pressesIgnored = true;
  setTimeout(() => {
    pressesIgnored = false;
  }, 0);
}

/** A pressable row that shows the hover and selected fills Paseo's sidebar uses. */
export function Row({
  theme,
  active,
  onPress,
  onLongPress,
  accessibilityLabel,
  style,
  keepHover,
  children,
}: {
  theme: PluginTheme;
  active?: boolean;
  /**
   * Keeps the hover fill while the pointer is on a button inside the row: on web the row's own
   * hover ends when the pointer enters one.
   */
  keepHover?: boolean;
  onPress(): void;
  onLongPress?(): void;
  accessibilityLabel: string;
  style?: StyleProp<ViewStyle>;
  /** Content, or a function of whether the pointer is over the row. */
  children: ReactNode | ((state: { hovered: boolean }) => ReactNode);
}) {
  const [hovered, setHovered] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={() => {
        if (!pressesIgnored) onPress();
      }}
      onLongPress={onLongPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
          minHeight: 30,
          paddingHorizontal: 8,
          paddingVertical: 4,
          borderRadius: 6,
          backgroundColor:
            active || pressed
              ? theme.colors.surface2
              : hovered || keepHover
                ? theme.colors.surface1
                : undefined,
        },
        style,
      ]}
    >
      {typeof children === "function" ? children({ hovered }) : children}
    </Pressable>
  );
}

/** A small icon button inside a row, such as a chevron or a plus. */
export function IconButton({
  theme,
  name,
  accessibilityLabel,
  onPress,
  size = 14,
  padding = 6,
  color,
  onHoverChange,
}: {
  theme: PluginTheme;
  name: string;
  accessibilityLabel: string;
  onPress(): void;
  size?: number;
  /** Space around the icon; smaller inside a row, so the row keeps its height. */
  padding?: number;
  /** The icon's colour; muted by default. */
  color?: string;
  onHoverChange?(hovered: boolean): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onHoverIn={onHoverChange && (() => onHoverChange(true))}
      onHoverOut={onHoverChange && (() => onHoverChange(false))}
      hitSlop={8}
      onPress={() => {
        if (!pressesIgnored) onPress();
      }}
      style={({ pressed }) => ({
        padding,
        borderRadius: 4,
        backgroundColor: pressed ? theme.colors.surface2 : undefined,
      })}
    >
      <Icon name={name} size={size} color={color ?? theme.colors.foregroundMuted} />
    </Pressable>
  );
}

export function statusLook(indicator: WorkspaceIndicator, theme: PluginTheme) {
  switch (indicator) {
    case "needs_input":
      return { icon: "CircleDot", color: theme.colors.statusWarning };
    case "failed":
      return { icon: "CircleAlert", color: theme.colors.statusDanger };
    case "attention":
      return { icon: "CircleCheck", color: theme.colors.accent };
    case "running":
      return { icon: "CirclePlay", color: theme.colors.statusSuccess };
    case "waiting":
      return { icon: "Clock", color: theme.colors.statusSuccess };
    default:
      return { icon: "Circle", color: theme.colors.foregroundMuted };
  }
}

/** The state in words, for the tooltip of its icon. */
export function statusWord(indicator: WorkspaceIndicator): string {
  switch (indicator) {
    case "needs_input":
      return "Needs input";
    case "failed":
      return "Failed";
    case "running":
      return "Running";
    case "waiting":
      return "Waiting";
    case "attention":
      return "Unread";
    default:
      return "Idle";
  }
}

/** A still icon for every state, running included. */
export function StatusIcon({
  indicator,
  theme,
  size = 14,
}: {
  indicator: WorkspaceIndicator;
  theme: PluginTheme;
  size?: number;
}) {
  const look = statusLook(indicator, theme);
  return <Icon name={look.icon} size={size} color={look.color} />;
}

/**
 * Shows a label above an icon while the pointer is on it. Above, because the rows below a list row
 * are drawn over it. The padding widens the small icon's hover area without moving anything.
 */
export function Tooltip({ theme, label, children }: { theme: PluginTheme; label: string; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  return (
    <View
      onPointerEnter={() => setShown(true)}
      onPointerLeave={() => setShown(false)}
      style={{ padding: 6, margin: -6, zIndex: 1 }}
    >
      {children}
      {shown ? (
        // Wider than the icon, so the label keeps to one line.
        <View style={{ position: "absolute", bottom: "100%", left: 0, width: 200, alignItems: "flex-start", pointerEvents: "none" }}>
          <Text
            numberOfLines={1}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 4,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: theme.colors.border,
              backgroundColor: theme.colors.surface0,
              color: theme.colors.foreground,
              fontSize: fontSizes(theme).small,
            }}
          >
            {label}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** True while Cmd (Ctrl off macOS) has been held for a moment, to show the row shortcuts. */
export function useModifierHeld(): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = subscribeModifierHeld((down) => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (down) timer = setTimeout(() => setHeld(true), 250);
      else setHeld(false);
    });
    return () => {
      if (timer) clearTimeout(timer);
      stop();
    };
  }, []);
  return held;
}

/** An inline name editor: Enter or the check saves, Escape or the cross cancels. */
export function InlineRename({
  theme,
  initial,
  fontSize,
  onSave,
  onCancel,
  label = "Goal name",
}: {
  theme: PluginTheme;
  initial: string;
  fontSize: number;
  /** What is being named, for the field's label and placeholder. */
  label?: string;
  onSave(name: string): Promise<void>;
  onCancel(): void;
}) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = () => {
    if (saving) return;
    setSaving(true);
    setError(null);
    onSave(value).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : String(reason));
      setSaving(false);
    });
  };
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 2 }}>
        <TextInput
          value={value}
          onChangeText={setValue}
          autoFocus
          selectTextOnFocus
          editable={!saving}
          returnKeyType="done"
          onSubmitEditing={submit}
          onKeyPress={(event) => {
            if (event.nativeEvent.key === "Escape") onCancel();
          }}
          accessibilityLabel={label}
          placeholder={label}
          placeholderTextColor={theme.colors.foregroundMuted}
          style={{
            flex: 1,
            minWidth: 0,
            color: theme.colors.foreground,
            fontSize,
            paddingVertical: 4,
            paddingHorizontal: 6,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: theme.colors.accent,
            backgroundColor: theme.colors.surface0,
          }}
        />
        <IconButton theme={theme} name="Check" accessibilityLabel="Save the name" onPress={submit} />
        <IconButton theme={theme} name="X" accessibilityLabel="Cancel renaming" onPress={onCancel} />
      </View>
      {error ? (
        <Text style={{ color: theme.colors.statusDanger, fontSize: 11 }}>{error}</Text>
      ) : null}
    </View>
  );
}

/** Re-renders every minute so relative times stay current. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Closes the Threads tabs that earlier versions opened in the Explorer: Paseo keeps them, but
 * without their panel they only say that it is unavailable. An Explorer that was showing one was
 * opened for it, so it is hidden too.
 */
export function OldThreadsTabs() {
  const workspaces = useWorkspaces({ where: isVisible });
  return (
    <>
      {workspaces.map((reference) => (
        <OldThreadsTab key={reference.key} workspaceId={reference.id} />
      ))}
    </>
  );
}

function OldThreadsTab({ workspaceId }: { workspaceId: string }) {
  const layout = useWorkspaceLayout(workspaceId);
  useEffect(() => {
    const { panes, tabs } = layout.get();
    for (const tab of tabs.filter((item) => item.panelId === "goals/threads")) {
      const pane = panes.find((item) => item.id === tab.paneId);
      layout.close(tab.id);
      if (pane?.kind === "explorer" && pane.activeTabId === tab.id) layout.explorer.hide();
    }
  }, [layout]);
  return null;
}

// Workspaces an agent creates (for example through Paseo's create_workspace tool) record the
// workspace that created them. One created from a goal's workspace after that workspace joined the
// goal joins it too. Older children stay out, so making a busy workspace a goal pulls nothing in.
// It runs while the Goals sidebar is on screen.
const stamped = new Set<string>();

export function GoalStamper() {
  const unassigned = useWorkspaces({
    where: (item) =>
      item.parentWorkspace !== null &&
      item.createdAt !== null &&
      !isHome(item) &&
      item.metadata[GOAL_KEY] === undefined &&
      isVisible(item),
  });
  return (
    <>
      {unassigned.map((reference) => (
        <Stamp key={reference.key} reference={reference} />
      ))}
    </>
  );
}

function Stamp({ reference }: { reference: WorkspaceRef }) {
  const child = useWorkspace(reference, (item) => ({
    parent: item.parentWorkspace,
    createdAt: item.createdAt,
  }));
  return child?.parent && child.createdAt ? (
    <StampFrom reference={reference} parent={child.parent} createdAt={child.createdAt} />
  ) : null;
}

function StampFrom({
  reference,
  parent,
  createdAt,
}: {
  reference: WorkspaceRef;
  parent: WorkspaceRef;
  createdAt: string;
}) {
  const paseo = usePaseo();
  const source = useWorkspace(parent, (item) => {
    const since = item.metadata[SINCE_KEY];
    return { goalId: goalIdOf(item), since: typeof since === "string" ? since : null };
  });
  const goalId = source?.goalId ?? null;
  const since = source?.since ?? null;
  // Only into a goal that still exists: its main workspace may have stopped being a goal.
  // A plain id would name a workspace on the plugin's own host.
  const goalAlive =
    useWorkspaces({
      hosts: [reference.hostId],
      where: (item) => item.id === goalId && isHome(item) && isVisible(item),
    }).length > 0;
  useEffect(() => {
    if (!goalId || !goalAlive || !since || Date.parse(createdAt) < Date.parse(since)) return;
    if (stamped.has(reference.key)) return;
    stamped.add(reference.key);
    paseo.workspaces
      .ref(reference)
      .setMetadata(membership({ kind: "task", goalId }, createdAt))
      .catch((error: unknown) => {
        stamped.delete(reference.key);
        console.error("[goals] could not add a task to its goal", error);
      });
  }, [createdAt, goalAlive, goalId, paseo, reference, since]);
  return null;
}
