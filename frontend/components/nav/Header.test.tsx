import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Header } from "@/components/nav/Header";
import type { Me } from "@/lib/types";

vi.mock("next/navigation", () => ({
  usePathname: () => "/",
}));

vi.mock("@/lib/api", () => ({
  logout: vi.fn(),
}));

// no vitest globals, so testing-library cannot register its own cleanup
afterEach(cleanup);

const me: Me = {
  email: "someone@example.com",
  name: "Someone",
  avatar_url: "",
  has_llm_key: true,
};

function navLabels(): string[] {
  return screen
    .getAllByRole("link")
    .map((link) => link.textContent?.trim() ?? "")
    .filter(Boolean);
}

describe("Header navigation", () => {
  it("shows the main pages", () => {
    render(<Header me={me} />);
    const labels = navLabels();
    for (const label of ["Chat", "Actions", "Connections"]) {
      expect(labels).toContain(label);
    }
  });
});
