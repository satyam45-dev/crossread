"use client";

// Sidebar list of conversations: create, search, rename, select,
// newest-updated first (the API already orders them).

import { useRef, useState } from "react";
import { Pencil, Plus, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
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
}

export function ConversationList({
  conversations,
  activeId,
  onSelect,
  onNew,
  onRename,
}: Props) {
  const [query, setQuery] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);

  const q = query.trim().toLowerCase();
  const shown = conversations?.filter((c) => (c.title ?? "Untitled").toLowerCase().includes(q)) ?? null;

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
      <p className="px-5 pb-1 pt-1 text-xs text-muted-foreground">Recent</p>
      <ScrollArea className="min-h-0 flex-1">
        <nav className="flex flex-col gap-0.5 p-2 pt-1" aria-label="Conversations">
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
            shown.map((c) =>
              c.id === editingId ? (
                <RenameField
                  key={c.id}
                  initial={c.title ?? ""}
                  onDone={() => setEditingId(null)}
                  onSave={(title) => onRename(c.id, title)}
                />
              ) : (
                <div key={c.id} className="group relative">
                  <button
                    onClick={() => onSelect(c.id)}
                    aria-current={c.id === activeId ? "true" : undefined}
                    className={cn(
                      "flex w-full flex-col gap-0.5 rounded-lg py-2 pl-3 pr-9 text-left transition-colors",
                      c.id === activeId ? "bg-accent" : "hover:bg-accent/60",
                    )}
                    title={c.title ?? "Untitled"}
                  >
                    <span className={cn("w-full truncate text-sm", c.id === activeId ? "text-foreground" : "text-foreground/85")}>
                      {c.title ?? "Untitled"}
                    </span>
                    <span className="nums text-xs text-muted-foreground">{ago(c.updated_at)}</span>
                  </button>
                  <button
                    onClick={() => setEditingId(c.id)}
                    aria-label={`Rename “${c.title ?? "Untitled"}”`}
                    className={cn(
                      "absolute top-1.5 right-1.5 rounded-md p-1.5 text-muted-foreground transition-opacity hover:bg-background/60 hover:text-foreground focus-visible:opacity-100",
                      c.id === activeId ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                    )}
                  >
                    <Pencil className="size-3.5" />
                  </button>
                </div>
              ),
            )
          )}
        </nav>
      </ScrollArea>
    </div>
  );
}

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

// "4 min ago", "yesterday", "3 Dec": enough to tell conversations apart.
function ago(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "";
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  if (h < 48) return "yesterday";
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}
