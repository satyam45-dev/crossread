import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { ActionLinks } from "@/components/chat/ActionLinks";
import type { AgentAction } from "@/lib/types";

const action = (id: string, status: string, url?: string) =>
  ({ id, status, source: "jira", action: "jira.add_comment", result: { summary: `did ${id}`, detail: { url } } }) as unknown as AgentAction;

test("only finished actions with a safe link are shown", () => {
  render(
    <ActionLinks
      actions={[
        action("a", "executed", "https://x.atlassian.net/browse/KAN-1?focusedCommentId=7"),
        action("b", "rejected", "https://x.atlassian.net/browse/KAN-2"),
        action("c", "executed", "javascript:alert(1)"),
        action("d", "executed"),
      ]}
    />,
  );
  const links = screen.getAllByRole("link");
  expect(links).toHaveLength(1);
  expect(links[0].getAttribute("href")).toBe("https://x.atlassian.net/browse/KAN-1?focusedCommentId=7");
  expect(links[0].textContent).toContain("did a");
  expect(links[0].textContent).toContain("Open in Jira");
});
