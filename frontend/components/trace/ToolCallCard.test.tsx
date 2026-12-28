import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { ToolCallCard } from "@/components/trace/ToolCallCard";

test("an opened step shows its full input, what came back, and safe source links", () => {
  render(
    <ToolCallCard
      call={{
        toolCallId: "1",
        tool: "jira_add_comment",
        arguments: { key: "KAN-1", body: "x".repeat(300) },
        done: true,
        status: "ok",
        observation: '<tool_result tool="jira_add_comment" trust="untrusted">\n<b>posted</b>\n</tool_result>',
        evidence: [
          { source: "jira", external_id: "KAN-1", title: "The issue", url: "https://x.atlassian.net/browse/KAN-1", snippet: "" },
          { source: "jira", external_id: "KAN-2", title: "Bad", url: "javascript:alert(1)", snippet: "" },
        ],
      }}
    />,
  );
  screen.getByText("x".repeat(300)); // not cut short like the one-line preview
  screen.getByText("<b>posted</b>"); // as text, without the fence
  expect(screen.getAllByRole("link", { hidden: true }).map((a) => a.textContent)).toEqual(["The issue"]);
});
