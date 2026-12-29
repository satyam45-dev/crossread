import { describe, expect, it } from "vitest";

import { humanizeDate } from "./humanize";

describe("humanizeDate", () => {
  it("renders a recent timestamp relatively", () => {
    const fiveMinAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    expect(humanizeDate(fiveMinAgo)).toBe("5m ago");
  });

  it("renders the near-now and empty cases safely", () => {
    expect(humanizeDate(new Date().toISOString())).toBe("just now");
    expect(humanizeDate(null)).toBe("");
    expect(humanizeDate("not-a-date")).toBe("");
  });
});
