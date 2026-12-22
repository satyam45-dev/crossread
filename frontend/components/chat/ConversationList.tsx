"use client";

// Chat sidebar, ChatGPT-style: new chat and search on top, Pinned then
// Recents (the API already orders them), a ⋯ menu per chat with Pin, Rename
// and Delete, and the signed-in account at the foot.

import { useRef, useState } from "react";
import { Menu } from "@base-ui/react/menu";
import { Ellipsis, Pencil, Pin, PinOff, Plus, Search, Trash2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { AccountMenu } from "@/components/nav/AccountMenu";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import type { Conversation } from "@/lib/types";
import { cn } from "@/lib/utils";

interface Props {
  // null while the first load is in flight.
  conversations: Conversation[] | null;
  activeId: string | null;
  onSelect: (id: string) => void;
  onNew: () => void;
  // Rejects with the API's reason; the edit stays open to retry.
  onRename: (id: string, title: string) => Promise<void>;
  onPin: (id: string, pinned: boolean) => void;
  onDelete: (id: string) => void;
}

export function ConversationList({
  conversations,
  activeId,
  onSelect,
  onNew,
  onRename,
  onPin,
  onDelete,
}: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);

  const q = query.trim().toLowerCase();
  const shown = conversations?.filter((c) => (c.title ?? "Untitled").toLowerCase().includes(q)) ?? null;
  const pinned = shown?.filter((c) => c.pinned) ?? [];
  const recent = shown?.filter((c) => !c.pinned) ?? [];

  const row = (c: Conversation) =>
    c.id === editingId ? (
      <RenameField
        key={c.id}
        initial={c.title ?? ""}
        onDone={() => setEditingId(null)}
        onSave={(title) => onRename(c.id, title)}
      />
    ) : (
      <div key={c.id} className="group relative rounded-lg has-data-popup-open:bg-accent/60">
        <button
          onClick={() => onSelect(c.id)}
          aria-current={c.id === activeId ? "true" : undefined}
          className={cn(
            "flex w-full items-center rounded-lg py-2 pl-3 pr-9 text-left transition-colors",
            c.id === activeId ? "bg-accent" : "hover:bg-accent/60",
          )}
          title={c.title ?? "Untitled"}
        >
          <span className={cn("w-full truncate text-sm", c.id === activeId ? "text-foreground" : "text-foreground/85")}>
            {c.title ?? "Untitled"}
          </span>
        </button>
        <Menu.Root>
          <Menu.Trigger
            aria-label={`Options for “${c.title ?? "Untitled"}”`}
            className={cn(
              "absolute top-1/2 right-1.5 -translate-y-1/2 rounded-md p-1 text-muted-foreground transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100 data-popup-open:opacity-100",
              c.id === activeId ? "opacity-100" : "opacity-0 group-hover:opacity-100",
            )}
          >
            <Ellipsis className="size-4" />
          </Menu.Trigger>
          <Menu.Portal>
            <Menu.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
              <Menu.Popup className="min-w-40 rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden">
                <Menu.Item onClick={() => onPin(c.id, !c.pinned)} className={ITEM}>
                  {c.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                  {c.pinned ? "Unpin" : "Pin"}
                </Menu.Item>
                <Menu.Item onClick={() => setEditingId(c.id)} className={ITEM}>
                  <Pencil className="size-3.5" />
                  Rename
                </Menu.Item>
                <Menu.Separator className="my-1 h-px bg-border" />
                <Menu.Item onClick={() => setDeleting(c)} className={cn(ITEM, "text-destructive")}>
                  <Trash2 className="size-3.5" />
                  Delete
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 p-3">
        <Button variant="outline" className="w-full justify-start gap-2" onClick={onNew}>
          <Plus className="size-4" />
          New conversation
        </Button>
        <label className="flex h-8 items-center gap-2 rounded-lg border border-input bg-transparent px-2.5 text-sm focus-within:border-ring">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search conversations"
            aria-label="Search conversations"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground"
          />
        </label>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        <nav className="flex flex-col gap-0.5 p-2 pt-0" aria-label="Conversations">
          {shown === null ? (
            <>
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-full rounded-lg" />
              <Skeleton className="h-9 w-full rounded-lg" />
            </>
          ) : conversations?.length === 0 ? (
            <p className="px-3 py-3 text-sm leading-relaxed text-muted-foreground">
              No conversations yet. Ask something to start one.
            </p>
          ) : shown.length === 0 ? (
            <p className="px-3 py-3 text-sm leading-relaxed text-muted-foreground">
              No conversations match “{query.trim()}”.
            </p>
          ) : (
            <>
              {pinned.length > 0 && <SectionLabel>Pinned</SectionLabel>}
              {pinned.map(row)}
              {recent.length > 0 && <SectionLabel>Recents</SectionLabel>}
              {recent.map(row)}
            </>
          )}
        </nav>
      </ScrollArea>
      <AccountMenu />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete chat?"
        description={`This will delete “${deleting?.title ?? "Untitled"}” with its answers and traces. It can't be undone.`}
        confirmLabel="Delete"
        onConfirm={() => deleting && onDelete(deleting.id)}
      />
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <p className="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground first:pt-1">{children}</p>;
}

const ITEM = "flex cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 outline-none select-none data-highlighted:bg-accent";

// Inline title editor: Enter saves, Escape cancels, blur saves.
function RenameField({ initial, onSave, onDone }: { initial: string; onSave: (title: string) => Promise<void>; onDone: () => void }) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // Enter or Escape, then the blur as the field unmounts: only the first counts.
  const settled = useRef(false);

  const finish = () => {
    settled.current = true;
    onDone();
  };
  const save = async () => {
    if (settled.current) return;
    const title = value.trim();
    if (title === "" || title === initial) return finish();
    settled.current = true;
    setSaving(true);
    try {
      await onSave(title);
      onDone();
    } catch (err) {
      settled.current = false;
      setError(err instanceof Error ? err.message : "Couldn't rename");
      setSaving(false);
    }
  };

  return (
    <div className="rounded-lg bg-accent px-2 py-1.5">
      <input
        autoFocus
        value={value}
        maxLength={80}
        disabled={saving}
        aria-label="Conversation title"
        onChange={(e) => setValue(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => void save()}
        onKeyDown={(e) => {
          if (e.key === "Enter") void save();
          if (e.key === "Escape") finish();
        }}
        className="h-7 w-full rounded-md border border-ring bg-background px-2 text-sm outline-none"
      />
      {error && <p role="alert" className="mt-1 px-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}
