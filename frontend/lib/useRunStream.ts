"use client";

// useRunStream subscribes to a run's SSE stream and accumulates its events.
//
// A paused run closes the stream; call reopen() after a decision. It stays paused
// until every action it waits on is decided. A fresh
// EventSource can't send Last-Event-ID, so it replays from the start and
// seenRef (kept across reopens) dedupes by seq.

import { useCallback, useEffect, useRef, useState } from "react";

import { runEventsUrl } from "./api";
import type {
  ActionDecidedPayload,
  AnswerPayload,
  PausedAction,
  RunEvent,
  RunEventType,
  RunFailedPayload,
  RunPausedPayload,
} from "./types";

const eventTypes: RunEventType[] = [
  "run_started",
  "llm_call",
  "tool_call_started",
  "tool_call_finished",
  "citations",
  "answer",
  "run_finished",
  "run_failed",
  "action_proposed",
  "run_paused",
  "action_decided",
  "action_executed",
  "action_failed",
  "run_resumed",
];

// How long a stream with undecided actions stays open for events still on their
// way: a replay continuing past the pause, or the outcome of one just approved.
const PAUSED_LINGER_MS = 5000;

export interface RunStream {
  // In seq order.
  events: RunEvent[];
  answer: string | null;
  error: string | null;
  // paused: stream closed, waiting on a person. terminal: run finished or failed.
  status: "connecting" | "streaming" | "paused" | "terminal";
  // Actions a paused run waits on; empty unless paused.
  waiting: PausedAction[];
  // reopen starts a fresh stream after a decision; replays are deduped.
  reopen: () => void;
}

const initial: Omit<RunStream, "reopen"> = {
  events: [],
  answer: null,
  error: null,
  status: "connecting",
  waiting: [],
};

export function useRunStream(
  runId: string | null,
  // Called once on run_finished/run_failed, from the event callback.
  onTerminal?: (runId: string) => void,
): RunStream {
  // Keyed by run and reset during render when it changes, not in an effect.
  const [state, setState] = useState<{
    key: string | null;
    stream: Omit<RunStream, "reopen">;
  }>({ key: runId, stream: initial });
  if (state.key !== runId) {
    setState({ key: runId, stream: initial });
  }

  // Bumped by reopen(); a counter so consecutive reopens each take effect.
  const [generation, setGeneration] = useState(0);
  const reopen = useCallback(() => setGeneration((n) => n + 1), []);

  // Seen seqs, reset only when the run changes (never on reopen) so replays don't duplicate.
  // waiting is the undecided actions, kept here for the same reason.
  const seenRef = useRef<{ runId: string | null; seqs: Set<number>; waiting: PausedAction[] }>({ runId, seqs: new Set(), waiting: [] });
  // Latest onTerminal, kept out of the effect deps so re-renders don't resubscribe.
  const onTerminalRef = useRef(onTerminal);
  useEffect(() => {
    onTerminalRef.current = onTerminal;
  }, [onTerminal]);

  useEffect(() => {
    if (!runId) return;
    if (seenRef.current.runId !== runId) seenRef.current = { runId, seqs: new Set(), waiting: [] };
    const run = seenRef.current;
    const seen = run.seqs;
    let linger: ReturnType<typeof setTimeout> | undefined;

    const source = new EventSource(runEventsUrl(runId), { withCredentials: true });

    const onEvent = (type: RunEventType) => (e: MessageEvent<string>) => {
      const seq = Number(e.lastEventId);
      if (!Number.isFinite(seq) || seen.has(seq)) return;
      seen.add(seq);

      let payload: RunEvent["payload"];
      try {
        payload = JSON.parse(e.data) as RunEvent["payload"];
      } catch {
        return; // A payload that does not parse cannot be rendered.
      }
      const event: RunEvent = { seq, type, payload };
      const terminal = type === "run_finished" || type === "run_failed";
      if (type === "run_paused") {
        run.waiting = (payload as RunPausedPayload).waiting ?? [];
      } else if (type === "action_decided") {
        const decided = (payload as ActionDecidedPayload).action_id;
        run.waiting = run.waiting.filter((a) => a.action_id !== decided);
      } else if (terminal || type === "run_resumed") {
        run.waiting = [];
      }
      const waiting = run.waiting;
      const paused = waiting.length > 0;
      // The backend closes on both; close our side too, or EventSource reconnects.
      clearTimeout(linger);
      if (terminal) source.close();
      else if (paused) linger = setTimeout(() => source.close(), PAUSED_LINGER_MS);

      setState((prev) => {
        // A late event from a stream the UI has already moved away from.
        if (prev.key !== runId) return prev;
        let status = prev.stream.status;
        if (terminal) status = "terminal";
        else if (paused) status = "paused";
        else if (status !== "terminal") status = "streaming";
        return {
          key: prev.key,
          stream: {
            events: insertBySeq(prev.stream.events, event),
            answer:
              type === "answer"
                ? (payload as AnswerPayload).answer
                : prev.stream.answer,
            error:
              type === "run_failed"
                ? (payload as RunFailedPayload).error
                : prev.stream.error,
            status,
            waiting,
          },
        };
      });
      if (terminal) onTerminalRef.current?.(runId);
    };

    for (const type of eventTypes) {
      source.addEventListener(type, onEvent(type));
    }
    source.onopen = () => {
      setState((prev) =>
        prev.key === runId && prev.stream.status === "connecting"
          ? { key: prev.key, stream: { ...prev.stream, status: "streaming" } }
          : prev,
      );
    };
    // No onerror close: EventSource auto-reconnects with Last-Event-ID.

    return () => {
      clearTimeout(linger);
      source.close();
    };
  }, [runId, generation]);

  const stream = state.key === runId ? state.stream : initial;
  return { ...stream, reopen };
}

// insertBySeq appends an event, keeping seq order across reconnect replays.
function insertBySeq(events: RunEvent[], event: RunEvent): RunEvent[] {
  const next = [...events, event];
  next.sort((a, b) => a.seq - b.seq);
  return next;
}
