"use client";

// One tool call in the trace panel: name, compact arguments, running/done
// state, latency, evidence count. Opens to the full input and result.

import { Check, CircleAlert, Loader2 } from "lucide-react";

import { SOURCE_DOT } from "@/components/chat/MessageInput";
import { Chevron, Fields, SafeLink, TextBlock, withoutFence } from "@/components/trace/StepDetails";
import type { EventEvidence } from "@/lib/types";
import { cn } from "@/lib/utils";

export interface ToolCallView {
  toolCallId: string;
  tool: string;
  arguments: unknown;
  done: boolean;
  status: string; // "ok" | "error" once done
  error?: string;
  latencyMs?: number;
  evidenceCount?: number;
  cacheHit?: boolean;
  observation?: string;
  truncated?: boolean;
  evidence?: EventEvidence[];
}

// compactArgs renders tool arguments on one capped line.
function compactArgs(args: unknown): string {
  let text: string;
  try {
    // {"query":"Atlas","limit":5} reads better as: query Atlas, limit 5
    text =
      typeof args === "string"
        ? args
        : args && typeof args === "object" && !Array.isArray(args)
          ? Object.entries(args as Record<string, unknown>)
              .map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`)
              .join(", ")
          : JSON.stringify(args);
  } catch {
    return "…";
  }
  if (!text) return "";
  return text.length > 120 ? text.slice(0, 120) + "…" : text;
}

// jira_search_issues → jira; the knowledge-base tool has no prefix.
export function sourceOf(tool: string): string {
  const p = tool.split("_")[0];
  return p === "jira" || p === "notion" || p === "gmail" ? p : "knowledge_base";
}

export function ToolCallCard({ call, step, last = false }: { call: ToolCallView; step?: number; last?: boolean }) {
  const failed = call.done && call.status !== "ok";
  return (
    <div className="relative flex gap-3 pb-4">
      {!last && <span className="absolute bottom-0 left-[11px] top-7 w-px bg-border" aria-hidden="true" />}
      <span
        className={cn(
          "nums relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full border bg-card text-[11px]",
          failed ? "border-destructive/40 text-destructive" : call.done ? "border-border text-muted-foreground" : "border-primary/50 text-primary",
        )}
      >
        {!call.done ? <Loader2 className="size-3 animate-spin" /> : failed ? <CircleAlert className="size-3" /> : (step ?? <Check className="size-3" />)}
      </span>
      <details className="group min-w-0 flex-1 rounded-xl border border-border bg-card">
        <summary className="cursor-pointer list-none rounded-xl px-3 py-2.5 transition-colors hover:bg-accent/40 [&::-webkit-details-marker]:hidden">
        <div className="flex items-center gap-2">
          <span className={cn("size-1.5 shrink-0 rounded-full", SOURCE_DOT[sourceOf(call.tool)])} aria-hidden="true" />
          <span className="truncate font-mono text-[12px]">{call.tool}</span>
          {call.done && call.latencyMs !== undefined && (
            <span className="nums ml-auto shrink-0 text-[11px] text-muted-foreground">{formatLatency(call.latencyMs)}</span>
          )}
          <Chevron />
        </div>
        <p className="mt-1 line-clamp-2 group-open:hidden break-all font-mono text-[11px] leading-relaxed text-muted-foreground">{compactArgs(call.arguments)}</p>
        {call.done && (call.evidenceCount !== undefined || call.cacheHit) && !failed && (
          <p className="mt-1.5 flex gap-3 text-[11px] text-muted-foreground">
            {call.evidenceCount !== undefined && (
              <span className="nums">
                {call.evidenceCount} {call.evidenceCount === 1 ? "source" : "sources"} found
              </span>
            )}
            {call.cacheHit && <span>from cache</span>}
          </p>
        )}
        {failed && call.error && <p className="mt-1.5 text-[11px] text-destructive">{call.error}</p>}
        </summary>
        <div className="space-y-3 border-t border-border px-3 py-3">
          <Fields label="Input" value={call.arguments} />
          {call.observation && (
            <TextBlock label={call.truncated ? "Returned (shortened)" : "Returned"} text={withoutFence(call.observation)} />
          )}
          {!!call.evidence?.length && (
            <div>
              <p className="text-[11px] font-medium text-foreground">Sources</p>
              <ul className="mt-1 space-y-1 text-[11px] text-muted-foreground">
                {call.evidence.map((e, i) => (
                  <li key={i} className="break-words">
                    <SafeLink href={e.url}>{e.title || e.external_id}</SafeLink>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!call.done && <p className="text-[11px] text-muted-foreground">Still running</p>}
        </div>
      </details>
    </div>
  );
}

export function formatLatency(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}
