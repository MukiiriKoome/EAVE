import { memo, useEffect, useMemo, useRef, useState } from "react";
import type { ConversationThreadSummary } from "@shared/types";
import {
  Edit,
  EyeOff,
  PanelLeft,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
  X,
} from "../components/icons";
import { Button, Dialog, FOCUS_RING, Input, Tooltip } from "../components/ui";

interface Props {
  open: boolean;
  onCloseMobile: () => void;
  onToggleCollapse: () => void;
  threads: ConversationThreadSummary[];
  activeThreadId: string | null;
  temporaryChat: boolean;
  busy?: boolean;
  onNewChat: () => void;
  onSelectThread: (threadId: string) => void;
  onRenameThread: (threadId: string, newTitle: string) => Promise<void> | void;
  onTogglePinThread: (threadId: string, pinned: boolean) => Promise<void> | void;
  onDeleteThread: (threadId: string) => Promise<void> | void;
}

type BucketKey = "Pinned" | "Today" | "Yesterday" | "Previous 7 days" | "Older";

function getTimeBucket(ts: number, now: number): Exclude<BucketKey, "Pinned"> {
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const todayMs = startOfToday.getTime();
  const yesterdayMs = todayMs - 86_400_000;
  const weekMs = todayMs - 7 * 86_400_000;

  if (ts >= todayMs) return "Today";
  if (ts >= yesterdayMs) return "Yesterday";
  if (ts >= weekMs) return "Previous 7 days";
  return "Older";
}

export const ConversationSidebar = memo(function ConversationSidebar({
  open,
  onCloseMobile,
  onToggleCollapse,
  threads,
  activeThreadId,
  temporaryChat,
  busy = false,
  onNewChat,
  onSelectThread,
  onRenameThread,
  onTogglePinThread,
  onDeleteThread,
}: Props): JSX.Element | null {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [pendingDelete, setPendingDelete] = useState<ConversationThreadSummary | null>(null);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== "undefined" ? window.matchMedia("(min-width: 900px)").matches : true,
  );
  const editInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const mq = window.matchMedia("(min-width: 900px)");
    setIsDesktop(mq.matches);
    const onChange = (e: MediaQueryListEvent): void => setIsDesktop(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    if (editingId) {
      editInputRef.current?.focus();
      editInputRef.current?.select();
    }
  }, [editingId]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.preview.toLowerCase().includes(q),
    );
  }, [threads, query]);

  const grouped = useMemo(() => {
    const now = Date.now();
    const order: BucketKey[] = ["Pinned", "Today", "Yesterday", "Previous 7 days", "Older"];
    const buckets = new Map<BucketKey, ConversationThreadSummary[]>();
    for (const k of order) buckets.set(k, []);

    for (const t of filtered) {
      if (t.pinned) {
        buckets.get("Pinned")!.push(t);
      } else {
        buckets.get(getTimeBucket(t.updatedAt, now))!.push(t);
      }
    }
    return order
      .map((label) => ({ label, items: buckets.get(label)! }))
      .filter((g) => g.items.length > 0);
  }, [filtered]);

  const commitRename = async (): Promise<void> => {
    if (!editingId) return;
    const id = editingId;
    const clean = editDraft.trim();
    setEditingId(null);
    if (!clean) return;
    await onRenameThread(id, clean);
  };

  if (!open) return null;

  const sidebarBody = (
    <aside
      aria-label="Conversation history"
      data-testid="conversation-sidebar"
      className="flex h-full w-[256px] shrink-0 flex-col border-r border-line-subtle bg-bg-surface"
    >
      {/* Top actions row */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 pb-2 pt-3">
        <Button
          variant="primary"
          size="sm"
          className="flex-1 justify-center gap-1.5"
          disabled={busy}
          onClick={() => {
            onNewChat();
            onCloseMobile();
          }}
        >
          <Plus size={14} strokeWidth={1.9} />
          <span>New chat</span>
        </Button>
        <Tooltip label="Hide sidebar">
          <button
            type="button"
            aria-label="Hide conversation sidebar"
            onClick={onToggleCollapse}
            className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-muted transition-colors hover:bg-bg-hover hover:text-ink-primary ${FOCUS_RING}`}
          >
            <PanelLeft size={15} />
          </button>
        </Tooltip>
      </div>

      {/* Search threads */}
      <div className="shrink-0 px-3 pb-2.5">
        <div className="relative flex items-center">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 text-ink-muted"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label="Search conversations"
            placeholder="Search chats…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={`h-8 w-full rounded-lg border border-line-subtle bg-bg-app pl-8 pr-7 font-caption1 text-ink-primary placeholder:text-ink-muted focus:border-accent-border focus:outline-none ${FOCUS_RING}`}
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute right-2 rounded p-0.5 text-ink-muted hover:text-ink-primary"
            >
              <X size={12} />
            </button>
          )}
        </div>
      </div>

      {/* Thread list */}
      <nav
        aria-label="Saved conversations"
        className="scroll-panel min-h-0 flex-1 space-y-4 overflow-y-auto px-2 pb-3"
      >
        {temporaryChat && (
          <div
            data-testid="sidebar-temporary-indicator"
            className="rounded-xl border border-dashed border-state-warning-border bg-state-warning-soft px-2.5 py-2"
          >
            <div className="flex items-center gap-1.5 font-caption1 font-medium text-state-warning">
              <EyeOff size={13} className="shrink-0" aria-hidden="true" />
              <span>Temporary chat active</span>
            </div>
            <p className="mt-0.5 font-caption2 text-ink-secondary">
              Not saved to sidebar history.
            </p>
            <button
              type="button"
              disabled={busy}
              onClick={onNewChat}
              className={`mt-1.5 inline-flex items-center rounded-md px-1.5 py-0.5 font-caption2 font-medium text-ink-primary transition-colors hover:bg-bg-hover disabled:opacity-50 ${FOCUS_RING}`}
            >
              Start saved chat
            </button>
          </div>
        )}
        {grouped.length === 0 ? (
          <div className="px-2 py-6 text-center font-caption1 text-ink-muted">
            {query.trim()
              ? `No chats matching "${query.trim()}".`
              : "Your saved conversations will appear here."}
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.label} className="space-y-0.5">
              <div className="px-2 pb-1 font-caption2 font-medium text-ink-muted">
                {group.label}
              </div>
              {group.items.map((thread) => {
                const isActive = !temporaryChat && thread.id === activeThreadId;
                const isEditing = editingId === thread.id;

                return (
                  <div
                    key={thread.id}
                    data-testid={`conversation-thread-${thread.id}`}
                    className={`group relative flex items-center gap-1 rounded-lg px-2 py-1.5 transition-colors ${
                      isActive
                        ? "bg-accent-tint text-ink-primary"
                        : "text-ink-secondary hover:bg-bg-hover hover:text-ink-primary"
                    }`}
                  >
                    {isEditing ? (
                      <Input
                        ref={editInputRef}
                        aria-label="Rename conversation"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        onBlur={() => void commitRename()}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void commitRename();
                          } else if (e.key === "Escape") {
                            setEditingId(null);
                          }
                        }}
                        className="h-7 flex-1 px-2 text-[12.5px]"
                      />
                    ) : (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            onSelectThread(thread.id);
                            onCloseMobile();
                          }}
                          title={thread.title}
                          className={`min-w-0 flex-1 truncate text-left font-caption1 ${
                            isActive ? "font-medium text-ink-primary" : ""
                          } ${FOCUS_RING} rounded`}
                        >
                          {thread.title}
                        </button>
                        <div
                          className={`flex shrink-0 items-center gap-0.5 transition-opacity ${
                            isActive
                              ? "opacity-100"
                              : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"
                          }`}
                        >
                          <button
                            type="button"
                            aria-label={
                              thread.pinned
                                ? `Unpin ${thread.title}`
                                : `Pin ${thread.title}`
                            }
                            title={thread.pinned ? "Unpin chat" : "Pin chat"}
                            onClick={(e) => {
                              e.stopPropagation();
                              void onTogglePinThread(thread.id, !thread.pinned);
                            }}
                            className={`rounded p-1 transition-colors hover:bg-bg-elevated ${
                              thread.pinned ? "text-accent-text" : "text-ink-muted hover:text-ink-primary"
                            }`}
                          >
                            {thread.pinned ? <PinOff size={12} /> : <Pin size={12} />}
                          </button>
                          <button
                            type="button"
                            aria-label={`Rename ${thread.title}`}
                            title="Rename chat"
                            onClick={(e) => {
                              e.stopPropagation();
                              setEditingId(thread.id);
                              setEditDraft(thread.title);
                            }}
                            className="rounded p-1 text-ink-muted transition-colors hover:bg-bg-elevated hover:text-ink-primary"
                          >
                            <Edit size={12} />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${thread.title}`}
                            title="Delete chat"
                            onClick={(e) => {
                              e.stopPropagation();
                              setPendingDelete(thread);
                            }}
                            className="rounded p-1 text-ink-muted transition-colors hover:bg-bg-elevated hover:text-state-error"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </nav>

      {/* Delete confirmation */}
      <Dialog
        open={pendingDelete !== null}
        onClose={() => setPendingDelete(null)}
        title="Delete conversation?"
        description={`"${pendingDelete?.title || "This conversation"}" will be permanently removed from your local chat history. Your Career profile and Interview history stay untouched.`}
        footer={
          <>
            <Button
              data-dialog-safe="true"
              variant="ghost"
              size="sm"
              onClick={() => setPendingDelete(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                if (!pendingDelete) return;
                const targetId = pendingDelete.id;
                setPendingDelete(null);
                void onDeleteThread(targetId);
              }}
            >
              Delete chat
            </Button>
          </>
        }
      />
    </aside>
  );

  if (isDesktop) {
    return <div className="flex h-full shrink-0">{sidebarBody}</div>;
  }

  return (
    <div className="fixed inset-x-0 bottom-0 top-12 z-40 flex">
      <div
        className="fixed inset-x-0 bottom-0 top-12 bg-black/50"
        aria-hidden="true"
        onClick={onCloseMobile}
      />
      <div className="relative z-10 flex h-full bg-bg-app shadow-popover">
        {sidebarBody}
      </div>
    </div>
  );
});
