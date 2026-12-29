"use client";

// The free server sleeps after about 15 idle minutes. While a chat is on screen,
// ping it so the next question is not a cold start. Hidden tabs let it sleep and
// wake it again when the reader comes back.

import { useEffect } from "react";

import { API_URL } from "./api";

export const PING_MS = 10 * 60_000;

export function useKeepAwake(): void {
  useEffect(() => {
    const ping = () => {
      if (document.visibilityState !== "visible") return;
      fetch(`${API_URL}/healthz`, { mode: "no-cors" }).catch(() => {});
    };
    ping();
    const timer = setInterval(ping, PING_MS);
    document.addEventListener("visibilitychange", ping);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
    };
  }, []);
}
