import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { AllowChanges } from "@/components/chat/AllowChanges";
import { putConnectionWrites } from "@/lib/api";
import type { ConnectionsInfo } from "@/lib/types";

vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), putConnectionWrites: vi.fn() }));
afterEach(cleanup);

const info = (jira: boolean) =>
  ({
    mode: "user",
    sources: {
      jira: { status: "connected", writes_enabled: jira },
      notion: { status: "connected", writes_enabled: false },
      gmail: { status: "absent", writes_enabled: false },
    },
  }) as unknown as ConnectionsInfo;
const OFF = 'Changes are switched off for Jira. Use "Allow changes" on the Connections page.';

it("turns changes on for the source the answer names, then offers to ask again", async () => {
  const on = info(true);
  vi.mocked(putConnectionWrites).mockResolvedValue(on);
  const onChange = vi.fn();
  const onAskAgain = vi.fn();
  render(<AllowChanges answer={OFF} connections={info(false)} onChange={onChange} onAskAgain={onAskAgain} />);
  expect(screen.getAllByRole("button")).toHaveLength(1);
  fireEvent.click(screen.getByRole("button", { name: "Allow changes in Jira" }));
  fireEvent.click(await screen.findByRole("button", { name: "Ask again" }));
  expect(putConnectionWrites).toHaveBeenCalledWith("jira", true);
  expect(onChange).toHaveBeenCalledWith(on);
  expect(onAskAgain).toHaveBeenCalledOnce();
});

it("shows nothing under an ordinary answer", () => {
  render(<AllowChanges answer="Three issues are blocked." connections={info(false)} onChange={() => {}} />);
  expect(screen.queryByRole("button")).toBeNull();
});
