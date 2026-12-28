import { ChevronRight } from "lucide-react";

// Pieces of an opened trace step. Everything here is data the run stored; it is
// rendered as text, since much of it was written by other people.

export function Chevron() {
  return <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" aria-hidden="true" />;
}

// The fence that marks a tool result as untrusted for the model, noise to a reader.
export function withoutFence(text: string): string {
  return text.replace(/^\s*<tool_result\b[^>]*>\n?/, "").replace(/\n?<\/tool_result>\s*$/, "");
}

export function TextBlock({ label, text }: { label: string; text: string }) {
  if (!text.trim()) return null;
  return (
    <div>
      <p className="text-[11px] font-medium text-foreground">{label}</p>
      <pre tabIndex={0} className="mt-1 max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/50 p-2.5 font-mono text-[11px] leading-relaxed text-muted-foreground">
        {text}
      </pre>
    </div>
  );
}

export function Fields({ label, value }: { label: string; value: unknown }) {
  const rows =
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.entries(value).filter(([, v]) => v !== null && v !== undefined && v !== "")
      : [];
  if (rows.length === 0) return null;
  return (
    <div>
      <p className="text-[11px] font-medium text-foreground">{label}</p>
      <dl className="mt-1 space-y-1 text-[11px] leading-relaxed">
        {rows.map(([k, v]) => (
          <div key={k} className="flex gap-2">
            <dt className="w-24 shrink-0 break-words text-muted-foreground/70">{k.replaceAll("_", " ")}</dt>
            <dd className="min-w-0 flex-1 whitespace-pre-wrap break-words text-muted-foreground">
              {typeof v === "string" && v.startsWith("https://") ? <SafeLink href={v}>{v}</SafeLink> : typeof v === "string" ? v : JSON.stringify(v)}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function SafeLink({ href, children }: { href: string; children: React.ReactNode }) {
  if (!href.startsWith("https://")) return <>{children}</>;
  return (
    <a href={href} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">
      {children}
    </a>
  );
}
