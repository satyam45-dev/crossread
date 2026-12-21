// Sidebar search, and the ⋯ menu: inline rename and confirmed delete.

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Conversation } from "@/lib/types";
import { ConversationList } from "./ConversationList";

afterEach(cleanup);

const conv = (id: string, title: string): Conversation =>
  ({ id, title, created_at: "2026-12-18T10:00:00Z", updated_at: "2026-12-18T10:00:00Z" }) as Conversation;

const list = [conv("a", "Offer email from Acme"), conv("b", "Jira sprint blockers"), conv("c", "Notion roadmap")];

function setup(onRename = vi.fn().mockResolvedValue(undefined)) {
  const onDelete = vi.fn();
  render(<ConversationList conversations={list} activeId="a" onSelect={vi.fn()} onNew={vi.fn()} onRename={onRename} onDelete={onDelete} />);
  return { user: userEvent.setup(), onRename, onDelete };
}

async function choose(user: ReturnType<typeof userEvent.setup>, title: string, item: "Rename" | "Delete") {
  await user.click(screen.getByRole("button", { name: `Options for “${title}”` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

const titles = () => screen.queryAllByRole("button", { name: /^(?!Options|New)/ }).map((b) => b.getAttribute("title"));

describe("ConversationList", () => {
  it("filters by title, case-insensitively, and says when nothing matches", async () => {
    const { user } = setup();
    await user.type(screen.getByRole("searchbox", { name: "Search conversations" }), "JIRA");
    expect(titles()).toEqual(["Jira sprint blockers"]);

    await user.clear(screen.getByRole("searchbox"));
    await user.type(screen.getByRole("searchbox"), "zzz");
    expect(titles()).toEqual([]);
    expect(screen.getByText("No conversations match “zzz”.")).toBeInTheDocument();
  });

  it("renames on Enter with the trimmed title", async () => {
    const { user, onRename } = setup();
    await choose(user, "Notion roadmap", "Rename");
    const field = screen.getByRole("textbox", { name: "Conversation title" });
    await user.clear(field);
    await user.type(field, "  Q1 roadmap  {Enter}");

    expect(onRename).toHaveBeenCalledTimes(1);
    expect(onRename).toHaveBeenCalledWith("c", "Q1 roadmap");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Conversation title" })).toBeNull());
  });

  it("cancels on Escape without saving", async () => {
    const { user, onRename } = setup();
    await choose(user, "Notion roadmap", "Rename");
    await user.type(screen.getByRole("textbox", { name: "Conversation title" }), "changed{Escape}");

    expect(screen.queryByRole("textbox", { name: "Conversation title" })).toBeNull();
    expect(onRename).not.toHaveBeenCalled();
  });

  it("keeps the field open with the reason when the rename fails", async () => {
    const { user } = setup(vi.fn().mockRejectedValue(new Error("title must be at most 80 characters")));
    await choose(user, "Notion roadmap", "Rename");
    await user.type(screen.getByRole("textbox", { name: "Conversation title" }), "x{Enter}");

    expect(await screen.findByRole("alert")).toHaveTextContent("title must be at most 80 characters");
    expect(screen.getByRole("textbox", { name: "Conversation title" })).toBeInTheDocument();
  });

  it("deletes only after the dialog is confirmed", async () => {
    const { user, onDelete } = setup();
    await choose(user, "Jira sprint blockers", "Delete");
    const dialog = await screen.findByRole("alertdialog", { name: "Delete chat?" });
    expect(dialog).toHaveTextContent("Jira sprint blockers");
    expect(onDelete).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledWith("b");
  });

  it("keeps the chat when the delete dialog is cancelled", async () => {
    const { user, onDelete } = setup();
    await choose(user, "Jira sprint blockers", "Delete");
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(onDelete).not.toHaveBeenCalled();
  });
});
