import { ArrowUpRight } from "lucide-react";

import { sourceLabel } from "@/components/actions/actionCopy";
import type { AgentAction } from "@/lib/types";

// What an answer's approved actions did, each with a link to the result.
export function ActionLinks({ actions }: { actions: AgentAction[] }) {
  const done = actions.flatMap((a) => {
    const url = a.result?.detail?.url;
    return a.status === "executed" && typeof url === "string" && url.startsWith("https://")
      ? [{ id: a.id, url, source: sourceLabel(a.source), summary: a.result!.summary }]
      : [];
  });
  if (done.length === 0) return null;

  return (
    <ul aria-label="Completed actions" className="mt-4 space-y-2">
      {done.map((a) => (
        <li key={a.id}>
          <a
            href={a.url}
            target="_blank"
            rel="noreferrer"
            className="group flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm transition-colors hover:border-foreground/20"
          >
            <span className="min-w-0 flex-1 break-words first-letter:uppercase">{a.summary}</span>
            <span className="flex shrink-0 items-center gap-1 text-muted-foreground group-hover:text-foreground">
              Open in {a.source}
              <ArrowUpRight className="size-4" />
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
