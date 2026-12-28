"use client";

import { useState } from "react";

import { sourceLabel } from "@/components/actions/actionCopy";
import { Button } from "@/components/ui/button";
import { ApiRequestError, gmailConnectUrl, putConnectionWrites } from "@/lib/api";
import type { ConnectionsInfo, SourceName } from "@/lib/types";

const SOURCES: SourceName[] = ["jira", "notion", "gmail"];

// Under an answer that says changes are switched off: turn them on right there,
// then ask again. The real setting decides, so a source that is on gets no button.
export function AllowChanges({
  answer,
  connections,
  onChange,
  onAskAgain,
}: {
  answer: string;
  connections: ConnectionsInfo | null | undefined;
  onChange: (info: ConnectionsInfo) => void;
  onAskAgain?: () => void;
}) {
  const [turnedOn, setTurnedOn] = useState<SourceName | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (turnedOn) {
    return (
      <div role="status" className="mt-4 flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        Changes are on for {sourceLabel(turnedOn)}. Each one still waits for your approval.
        {onAskAgain && <Button size="sm" onClick={onAskAgain}>Ask again</Button>}
      </div>
    );
  }
  if (!answer.includes("Allow changes") || connections?.mode !== "user") return null;
  const off = SOURCES.filter((s) => connections.sources[s].status === "connected" && !connections.sources[s].writes_enabled);
  const named = off.filter((s) => answer.toLowerCase().includes(s));
  const offer = named.length > 0 ? named : off;
  if (offer.length === 0) return null;

  const allow = async (source: SourceName) => {
    // Sending mail needs Google's own consent screen.
    if (source === "gmail") return window.location.assign(gmailConnectUrl(true));
    setBusy(true);
    setError(null);
    try {
      onChange(await putConnectionWrites(source, true));
      setTurnedOn(source);
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : `could not allow changes for ${sourceLabel(source)}`);
    }
    setBusy(false);
  };

  return (
    <div className="mt-4">
      <div className="flex flex-wrap gap-2">
        {offer.map((s) => (
          <Button key={s} size="sm" disabled={busy} onClick={() => void allow(s)}>
            Allow changes in {sourceLabel(s)}
          </Button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted-foreground">Crossread can then propose changes. Nothing happens until you approve each one.</p>
      {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    </div>
  );
}
