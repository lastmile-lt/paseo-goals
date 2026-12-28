import type { PluginTheme } from "@getpaseo/plugin";
import {
  openExternalUrl,
  usePaseo,
  useSettings,
  useWorkspace,
  useWorkspaces,
  type PluginWorkspacePanelProps,
  type ProjectRef,
  type WorkspaceRef,
} from "@getpaseo/plugin/client";
import { Icon, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import {
  activityTime,
  bucketOf,
  byGoalName,
  byRecent,
  displayName,
  goalIdOf,
  goalName,
  indicatorOf,
  isHome,
  joinGoal,
  leaveGoal,
  makeGoal,
  isTaskOf,
  isVisible,
  relativeTime,
  renameGoal,
  setPendingIntent,
  showThreads,
  type Bucket,
} from "./goals";
import {
  Dot,
  GoalStamper,
  IconButton,
  InlineRename,
  Row,
  StatusIcon,
  fontSizes,
  statusWord,
  useNow,
} from "./parts";
import { panelSettings } from "../shared/layout";
import {
  MAX_NOTE_LENGTH,
  NOTES_KEY,
  noteParts,
  isNoteOf,
  readNotes,
  toMetadata,
  withNote,
  withoutNote,
  type GoalNote,
} from "../shared/notes";

const BUCKETS: { key: Bucket; title: string }[] = [
  { key: "needs", title: "Needs you" },
  { key: "review", title: "To review" },
  { key: "running", title: "Running" },
  { key: "idle", title: "Idle" },
];

type Navigation = PluginWorkspacePanelProps["navigation"];

export type ThreadsParams = { rename?: number; choose?: number };
// Commands open the panel with rename or choose set to the time of the request; an old value
// restored with the tab must not reopen the editor or the picker.
const REQUEST_TTL_MS = 10_000;
const fresh = (time: number | undefined) => !!time && Date.now() - time < REQUEST_TTL_MS;

export function ThreadsPanel({
  workspaceId,
  theme,
  layout,
  navigation,
  tab,
  params,
  revision,
}: PluginWorkspacePanelProps<ThreadsParams>) {
  const current = useWorkspace(workspaceId, (item) => ({
    ref: item.ref,
    hostId: item.hostId,
    goalId: goalIdOf(item),
    name: displayName(item),
  }));
  const goal = useWorkspace(current?.goalId ?? workspaceId, (item) =>
    isHome(item) && isVisible(item)
      ? { ref: item.ref, name: goalName(item), project: item.project as ProjectRef | null }
      : null,
  );
  const { setTitle } = tab;
  useEffect(() => {
    setTitle(goal ? goal.name : null);
  }, [goal?.name, setTitle]);
  // Kept here so that a remount of the list (after Move, then Cancel) does not reopen the editor.
  const [renaming, setRenaming] = useState(false);
  const [choosing, setChoosing] = useState(false);
  useEffect(() => {
    if (fresh(params.rename)) setRenaming(true);
    if (fresh(params.choose)) setChoosing(true);
  }, [params.rename, params.choose, revision]);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.surface0 }}>
      <GoalStamper />
      {current && (choosing || !goal || !current.goalId) ? (
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: layout.compact ? 12 : 16 }}>
          <GoalPicker
            theme={theme}
            workspaceId={current.ref.id}
            hostId={current.hostId}
            currentGoalId={goal ? current.goalId : null}
            isGoalHome={!!goal && current.ref.key === goal.ref.key}
            canCancel={choosing && !!goal && !!current.goalId}
            onDone={() => setChoosing(false)}
          />
        </ScrollView>
      ) : current && goal && current.goalId ? (
        <GoalThreads
          theme={theme}
          compact={layout.compact}
          navigation={navigation}
          hostId={current.hostId}
          goalId={current.goalId}
          goal={goal}
          viewingGoal={current.ref.key === goal.ref.key}
          thread={{ id: current.ref.id, name: current.name, isGoal: current.ref.key === goal.ref.key }}
          renaming={renaming}
          setRenaming={setRenaming}
          onMove={() => setChoosing(true)}
        />
      ) : null}
    </View>
  );
}

function GoalThreads({
  theme,
  compact,
  navigation,
  hostId,
  goalId,
  goal,
  viewingGoal,
  thread,
  renaming,
  setRenaming,
  onMove,
}: {
  theme: PluginTheme;
  compact: boolean;
  navigation: Navigation;
  hostId: string;
  goalId: string;
  goal: { ref: WorkspaceRef; name: string; project: ProjectRef | null };
  viewingGoal: boolean;
  /** The thread the panel is open in; Context shows only the links saved in it. */
  thread: { id: string; name: string; isGoal: boolean };
  renaming: boolean;
  setRenaming(value: boolean): void;
  onMove(): void;
}) {
  const paseo = usePaseo();
  const folds = useFolds();
  const contextOpen = !folds.collapsed.includes("context");
  const threadsOpen = !folds.collapsed.includes("threads");
  const stored = useWorkspace(goal.ref, (item) => item.metadata[NOTES_KEY]);
  const notes = useMemo(() => readNotes(stored), [stored]);
  const shown = notes.filter((note) => isNoteOf(note, thread));
  const sizes = fontSizes(theme);
  const now = useNow();
  const [query, setQuery] = useState("");
  const [collapsed, setCollapsed] = useState<Bucket[]>([]);
  const needle = query.trim().toLowerCase();
  const groups = useWorkspaces({
    hosts: [hostId],
    where: (item) =>
      isTaskOf(item, hostId, goalId) &&
      (!needle ||
        displayName(item).toLowerCase().includes(needle) ||
        (item.branch ?? "").toLowerCase().includes(needle)),
    orderBy: byRecent,
    groupBy: (item) => bucketOf(indicatorOf(item)),
  });
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const open = (reference: WorkspaceRef) => {
    // Keep the list beside the thread: each workspace has its own Explorer.
    if (!compact) showThreads(reference.id);
    navigation?.openWorkspace({ workspaceId: reference.id, serverId: reference.hostId });
  };

  return (
    // Threads and Context split the height in half and each scrolls; a folded one gives its half to the other.
    <View style={{ flex: 1, padding: compact ? 12 : 16, gap: 4 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <Icon name="Target" size={18} color={theme.colors.foreground} />
        {renaming ? (
          <InlineRename
            theme={theme}
            initial={goal.name}
            fontSize={sizes.title}
            onCancel={() => setRenaming(false)}
            onSave={async (name) => {
              await renameGoal(paseo, goal.ref.id, name);
              setRenaming(false);
            }}
          />
        ) : (
          <>
            <Text
              numberOfLines={1}
              style={{ flex: 1, color: theme.colors.foreground, fontSize: sizes.title, fontWeight: "600" }}
            >
              {goal.name}
            </Text>
            <IconButton
              theme={theme}
              name="Pencil"
              accessibilityLabel={`Rename ${goal.name}`}
              onPress={() => setRenaming(true)}
            />
          </>
        )}
        {viewingGoal || renaming ? null : (
          <SmallButton theme={theme} icon="ArrowRightLeft" label="Move" onPress={onMove} />
        )}
        {goal.project && !renaming ? (
          <SmallButton
            theme={theme}
            icon="Plus"
            label="New task"
            onPress={() => {
              if (!goal.project) return;
              setPendingIntent({ kind: "task", hostId, projectId: goal.project.id, goalId });
              paseo.projects.ref(goal.project).open();
            }}
          />
        ) : null}
      </View>
      <SectionHeader
        theme={theme}
        title="Threads"
        count={total}
        open={threadsOpen}
        onToggle={() => folds.toggle("threads")}
      />
      {threadsOpen ? (
        <View style={{ flex: 1 }}>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 8,
              paddingHorizontal: 10,
              borderRadius: 8,
              backgroundColor: theme.colors.surface1,
              marginBottom: 8,
            }}
          >
            <Icon name="Search" size={14} color={theme.colors.foregroundMuted} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search threads"
              placeholderTextColor={theme.colors.foregroundMuted}
              accessibilityLabel="Search threads"
              style={{ flex: 1, paddingVertical: 8, color: theme.colors.foreground, fontSize: sizes.body }}
            />
          </View>
          <ScrollView style={{ flex: 1 }}>
            {viewingGoal ? null : (
              <View style={{ marginBottom: 4 }}>
                <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.body, paddingVertical: 4 }}>
                  Main chat
                </Text>
                <ThreadRow reference={goal.ref} theme={theme} now={now} onOpen={open} />
              </View>
            )}
            {total === 0 ? (
              <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.body, paddingVertical: 8 }}>
                {needle
                  ? "No threads match."
                  : "No threads yet. Ask the main chat to start work in a worktree, or press New task."}
              </Text>
            ) : null}
            {BUCKETS.map(({ key, title }) => {
              const items = groups.find((group) => group.key === key)?.items ?? [];
              if (!items.length) return null;
              const isCollapsed = collapsed.includes(key);
              return (
                <View key={key} style={{ marginTop: 6 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${isCollapsed ? "Show" : "Hide"} ${title}`}
                    onPress={() =>
                      setCollapsed((list) => (list.includes(key) ? list.filter((item) => item !== key) : [...list, key]))
                    }
                    style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 }}
                  >
                    <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.body }}>
                      {title} · {items.length}
                    </Text>
                    <Icon
                      name={isCollapsed ? "ChevronRight" : "ChevronDown"}
                      size={14}
                      color={theme.colors.foregroundMuted}
                    />
                  </Pressable>
                  {isCollapsed
                    ? null
                    : items.map((reference) => (
                        <ThreadRow key={reference.key} reference={reference} theme={theme} now={now} onOpen={open} />
                      ))}
                </View>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      <SectionHeader
        theme={theme}
        title="Context"
        count={shown.length}
        open={contextOpen}
        onToggle={() => folds.toggle("context")}
      />
      {contextOpen ? (
        <GoalContext theme={theme} goal={goal.ref} threadId={thread.id} notes={notes} shown={shown} now={now} />
      ) : null}
    </View>
  );
}

/** The panel's folded sections, kept on this device so every workspace's panel shows the same. */
function useFolds() {
  const settings = useSettings(panelSettings);
  const latest = useRef(settings);
  latest.current = settings;
  const [local, setLocal] = useState<string[] | null>(null);
  const collapsed = local ?? (settings.status === "ready" ? settings.values.collapsed : []);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string[] | null>(null);
  const persist = useCallback(() => {
    timer.current = null;
    const next = pending.current;
    const state = latest.current;
    if (!next || state.status !== "ready") return;
    pending.current = null;
    void state.save({ collapsed: next }, state.revision);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      persist();
    },
    [persist],
  );
  const toggle = (key: string) => {
    // Until the saved folds have loaded, a toggle would overwrite them.
    if (latest.current.status !== "ready") return;
    const next = collapsed.includes(key) ? collapsed.filter((item) => item !== key) : [...collapsed, key];
    pending.current = next;
    setLocal(next);
    // Quick taps are saved together, so they do not race each other's save revision.
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(persist, 400);
  };
  return { collapsed, toggle };
}

function SectionHeader({
  theme,
  title,
  count,
  open,
  onToggle,
}: {
  theme: PluginTheme;
  title: string;
  count: number;
  open: boolean;
  onToggle(): void;
}) {
  const sizes = fontSizes(theme);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityLabel={`${open ? "Hide" : "Show"} ${title}`}
      onPress={onToggle}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingVertical: 6, marginTop: 4 }}
    >
      <Icon name={open ? "ChevronDown" : "ChevronRight"} size={14} color={theme.colors.foreground} />
      <Text style={{ color: theme.colors.foreground, fontSize: sizes.body, fontWeight: "600" }}>{title}</Text>
      {count ? <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.small }}>{count}</Text> : null}
    </Pressable>
  );
}

/** A fact's text, with its links shown by their titles and opened in the browser. */
function NoteText({ theme, text, numberOfLines }: { theme: PluginTheme; text: string; numberOfLines?: number }) {
  return (
    <Text numberOfLines={numberOfLines} style={{ color: theme.colors.foreground, fontSize: fontSizes(theme).body }}>
      {noteParts(text).map((part, index) =>
        part.kind === "link" ? (
          <Text
            key={index}
            accessibilityRole="link"
            onPress={() => void openExternalUrl(part.url)}
            style={{ color: theme.colors.accent, textDecorationLine: "underline" }}
          >
            {part.text}
          </Text>
        ) : (
          <Text key={index}>{part.text}</Text>
        ),
      )}
    </Text>
  );
}

/** Narrowest a context card gets before the grid drops a column. */
const CARD_MIN_WIDTH = 220;
const CARD_GAP = 6;
/** Lines a card shows until it is opened. */
const CARD_LINES = 3;

/** One link as a small card: its first lines, who saved it and when. Pressing it shows all of it. */
function NoteCard({
  theme,
  note,
  now,
  width,
  onDelete,
}: {
  theme: PluginTheme;
  note: GoalNote;
  now: number;
  width: number | undefined;
  onDelete(): void;
}) {
  const sizes = fontSizes(theme);
  const [open, setOpen] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: open }}
      accessibilityHint={open ? "Shows fewer lines" : "Shows all of it"}
      onPress={() => setOpen((value) => !value)}
      style={({ pressed }) => ({
        width: width ?? "100%",
        justifyContent: "space-between",
        gap: 2,
        paddingTop: 6,
        paddingHorizontal: 8,
        borderRadius: 6,
        backgroundColor: pressed ? theme.colors.surface2 : theme.colors.surface1,
      })}
    >
      <NoteText theme={theme} text={note.text} numberOfLines={open ? undefined : CARD_LINES} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: sizes.small }}>
          {[note.source, relativeTime(Date.parse(note.at), now)].filter(Boolean).join(" · ")}
        </Text>
        <IconButton theme={theme} name="Trash2" size={12} accessibilityLabel="Remove from the goal context" onPress={onDelete} />
      </View>
    </Pressable>
  );
}

/**
 * Links to the key documents of this thread. Agents add them with save_goal_link; you can add and
 * remove them here. All of the goal's links stay in its context for its agents.
 */
function GoalContext({
  theme,
  goal,
  threadId,
  notes,
  shown,
  now,
}: {
  theme: PluginTheme;
  goal: WorkspaceRef;
  threadId: string;
  /** All of the goal's links, which a change saves. */
  notes: GoalNote[];
  /** The links saved in this thread. */
  shown: GoalNote[];
  now: number;
}) {
  const paseo = usePaseo();
  const sizes = fontSizes(theme);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = (next: GoalNote[]) => {
    setError(null);
    setSaving(true);
    return paseo.workspaces
      .ref(goal)
      .setMetadata(toMetadata(next))
      .then(
        () => true,
        (reason: unknown) => {
          setError(reason instanceof Error ? reason.message : String(reason));
          return false;
        },
      )
      .finally(() => setSaving(false));
  };
  const add = () => {
    const text = draft.trim();
    if (!text || saving) return;
    if (!noteParts(text).some((part) => part.kind === "link")) {
      setError("Paste the document's link (https://…), then a short line on what it is.");
      return;
    }
    void save(withNote(notes, text, "you", threadId)).then((saved) => {
      if (saved) setDraft("");
    });
  };
  // The grid adds a column for each CARD_MIN_WIDTH of panel width.
  const [width, setWidth] = useState(0);
  const columns = Math.max(1, Math.floor((width + CARD_GAP) / (CARD_MIN_WIDTH + CARD_GAP)));
  const cardWidth = width ? Math.floor((width - CARD_GAP * (columns - 1)) / columns) : undefined;
  return (
    <View style={{ flex: 1, gap: 6 }}>
      <ScrollView style={{ flex: 1 }}>
        {shown.length === 0 ? (
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.small, paddingVertical: 4 }}>
            No links from this thread yet. The design docs, Linear issues and PRs it saves show here.
          </Text>
        ) : null}
        <View
          onLayout={(event) => setWidth(Math.floor(event.nativeEvent.layout.width))}
          style={{ flexDirection: "row", flexWrap: "wrap", gap: CARD_GAP }}
        >
          {shown.map((note) => (
            <NoteCard
              key={note.id}
              theme={theme}
              note={note}
              now={now}
              width={cardWidth}
              onDelete={() => {
                if (!saving) void save(withoutNote(notes, note.id));
              }}
            />
          ))}
        </View>
      </ScrollView>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          value={draft}
          onChangeText={setDraft}
          onSubmitEditing={add}
          maxLength={MAX_NOTE_LENGTH}
          placeholder="Paste a link, then what it is"
          placeholderTextColor={theme.colors.foregroundMuted}
          accessibilityLabel="Add a link to the goal context"
          style={{
            flex: 1,
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderRadius: 6,
            backgroundColor: theme.colors.surface1,
            color: theme.colors.foreground,
            fontSize: sizes.body,
          }}
        />
        <SmallButton theme={theme} icon="Plus" label="Add" onPress={add} />
      </View>
      {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: sizes.small }}>{error}</Text> : null}
    </View>
  );
}

function ThreadRow({
  reference,
  theme,
  now,
  onOpen,
}: {
  reference: WorkspaceRef;
  theme: PluginTheme;
  now: number;
  onOpen(reference: WorkspaceRef): void;
}) {
  const sizes = fontSizes(theme);
  const thread = useWorkspace(reference, (item) => ({
    name: displayName(item),
    indicator: indicatorOf(item),
    // Paseo's label names its own state, so a thread marked as unread takes our word.
    label: indicatorOf(item) === item.indicator ? item.indicatorLabel : null,
    branch: item.branch,
    additions: item.diffStat?.additions ?? 0,
    deletions: item.diffStat?.deletions ?? 0,
    time: activityTime(item),
    goalId: goalIdOf(item),
  }));
  // A workspace that a task's agent created is a sub-task of that task.
  const parent = useWorkspace(
    reference,
    (item) => item.parentWorkspace,
    (left, right) => left?.key === right?.key,
  );
  const parentTask = useWorkspace(parent ?? "", (item) =>
    isHome(item) || !isVisible(item) ? null : { name: displayName(item), goalId: goalIdOf(item) },
  );
  if (!thread) return null;
  const parentName = parentTask && parentTask.goalId === thread.goalId ? parentTask.name : null;
  const details = [
    thread.label ?? statusWord(thread.indicator),
    thread.branch,
    thread.additions || thread.deletions ? `+${thread.additions} −${thread.deletions}` : null,
  ].filter(Boolean);
  const bucket = bucketOf(thread.indicator);
  const attention = bucket === "needs" || bucket === "review";
  return (
    <Row
      theme={theme}
      accessibilityLabel={`Open ${thread.name}`}
      onPress={() => onOpen(reference)}
      style={{ alignItems: "flex-start", paddingVertical: 8, gap: 10 }}
    >
      <View style={{ paddingTop: 2 }}>
        <StatusIcon indicator={thread.indicator} theme={theme} size={16} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text numberOfLines={2} style={{ color: theme.colors.foreground, fontSize: sizes.body, fontWeight: "500" }}>
          {thread.name}
        </Text>
        {parentName ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
            <Icon name="CornerDownRight" size={12} color={theme.colors.foregroundMuted} />
            <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foregroundMuted, fontSize: sizes.small }}>
              Sub-task of {parentName}
            </Text>
          </View>
        ) : null}
        {details.length ? (
          <Text numberOfLines={1} style={{ color: theme.colors.foregroundMuted, fontSize: sizes.small }}>
            {details.join(" · ")}
          </Text>
        ) : null}
      </View>
      <View style={{ alignItems: "flex-end", gap: 6, paddingTop: 2 }}>
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.small }}>
          {relativeTime(thread.time, now)}
        </Text>
        {attention ? <Dot color={theme.colors.accent} /> : null}
      </View>
    </Row>
  );
}

function SmallButton({
  theme,
  icon,
  label,
  onPress,
}: {
  theme: PluginTheme;
  icon: string;
  label: string;
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: pressed ? theme.colors.surface2 : undefined,
      })}
    >
      <Icon name={icon} size={12} color={theme.colors.foreground} />
      <Text style={{ color: theme.colors.foreground, fontSize: fontSizes(theme).small }}>{label}</Text>
    </Pressable>
  );
}

/** Add the workspace to a goal, move it to another goal, take it out, or make it a goal. */
function GoalPicker({
  theme,
  workspaceId,
  hostId,
  currentGoalId,
  isGoalHome,
  canCancel,
  onDone,
}: {
  theme: PluginTheme;
  workspaceId: string;
  hostId: string;
  currentGoalId: string | null;
  isGoalHome: boolean;
  canCancel: boolean;
  onDone(): void;
}) {
  const paseo = usePaseo();
  const sizes = fontSizes(theme);
  const [error, setError] = useState<string | null>(null);
  const goals = useWorkspaces({
    hosts: [hostId],
    where: (item) => isHome(item) && isVisible(item) && item.id !== workspaceId,
    orderBy: byGoalName,
  });
  const snapshot = useWorkspace(workspaceId, (item) => ({ id: item.id, metadata: item.metadata }));
  const run = (action: () => Promise<void>) => {
    setError(null);
    action()
      .then(() => onDone())
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  const inGoal = currentGoalId !== null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: sizes.title, fontWeight: "600" }}>
        {isGoalHome ? "Move this goal's main chat" : inGoal ? "Move to another goal" : "Not part of a goal"}
      </Text>
      {isGoalHome ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.body }}>
          Moving it makes it a task of the other goal; its own goal ends.
        </Text>
      ) : null}
      {isGoalHome ? null : (
        <Row
          theme={theme}
          accessibilityLabel="Make this workspace a goal"
          onPress={() => run(() => makeGoal(paseo, workspaceId))}
        >
          <Icon name="Target" size={14} color={theme.colors.accent} />
          <Text style={{ color: theme.colors.accent, fontSize: sizes.body }}>Make this workspace a goal</Text>
        </Row>
      )}
      {goals.length ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.small, marginTop: 6 }}>
          {inGoal ? "Move to" : "Add as a task to"}
        </Text>
      ) : null}
      {goals
        .filter((reference) => reference.id !== currentGoalId)
        .map((reference) => (
          <GoalChoice
            key={reference.key}
            reference={reference}
            theme={theme}
            onChoose={() => snapshot && run(() => joinGoal(paseo, snapshot, reference.id))}
          />
        ))}
      {inGoal ? (
        <Row
          theme={theme}
          accessibilityLabel="Remove from the goal"
          onPress={() => snapshot && run(() => leaveGoal(paseo, snapshot))}
        >
          <Icon name="CircleSlash" size={14} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.body }}>
            {isGoalHome ? "Stop being a goal" : "Remove from the goal"}
          </Text>
        </Row>
      ) : null}
      {canCancel ? (
        <Row theme={theme} accessibilityLabel="Cancel" onPress={onDone}>
          <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
          <Text style={{ color: theme.colors.foregroundMuted, fontSize: sizes.body }}>Cancel</Text>
        </Row>
      ) : null}
      {error ? <Text style={{ color: theme.colors.statusDanger, fontSize: sizes.small }}>{error}</Text> : null}
    </View>
  );
}

function GoalChoice({
  reference,
  theme,
  onChoose,
}: {
  reference: WorkspaceRef;
  theme: PluginTheme;
  onChoose(): void;
}) {
  const name = useWorkspace(reference, (item) => goalName(item));
  if (!name) return null;
  return (
    <Row theme={theme} accessibilityLabel={`Add to ${name}`} onPress={onChoose}>
      <Icon name="Target" size={14} color={theme.colors.foreground} />
      <Text numberOfLines={1} style={{ flex: 1, color: theme.colors.foreground, fontSize: fontSizes(theme).body }}>
        {name}
      </Text>
    </Row>
  );
}
