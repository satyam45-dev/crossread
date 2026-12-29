import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { PING_MS, useKeepAwake } from "./useKeepAwake";

let visibility: DocumentVisibilityState = "visible";
const fetchMock = vi.fn(() => Promise.resolve(new Response()));

beforeEach(() => {
  vi.useFakeTimers();
  visibility = "visible";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(document, "visibilityState", "get").mockImplementation(() => visibility);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("pings the health check on open and while visible, not while hidden or closed", () => {
  const { unmount } = renderHook(() => useKeepAwake());
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/healthz$/), { mode: "no-cors" });

  vi.advanceTimersByTime(PING_MS);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  visibility = "hidden";
  vi.advanceTimersByTime(PING_MS * 3);
  expect(fetchMock).toHaveBeenCalledTimes(2);

  visibility = "visible";
  document.dispatchEvent(new Event("visibilitychange"));
  expect(fetchMock).toHaveBeenCalledTimes(3);

  unmount();
  vi.advanceTimersByTime(PING_MS);
  expect(fetchMock).toHaveBeenCalledTimes(3);
});
