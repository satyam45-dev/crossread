"use client";

// Bring-your-own-key form. The key is validated live, stored encrypted, and
// only provider and last4 ever come back.

import { Suspense, useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { useAuthContext } from "@/components/nav/AppShell";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, KeyRound } from "lucide-react";

import { Page } from "@/components/nav/Page";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ApiRequestError,
  deleteLLMKey,
  getLLMKey,
  putLLMKey,
} from "@/lib/api";
import type { LLMKeyInfo } from "@/lib/types";

const PROVIDERS = [
  { value: "openai", label: "OpenAI" },
  { value: "gemini", label: "Gemini (coming soon)", disabled: true },
];

// KeyRequiredBanner explains a redirect here from 409 llm_key_required.
function KeyRequiredBanner() {
  const params = useSearchParams();
  if (params.get("reason") !== "llm_key_required") return null;
  return (
    <p className="mb-6 rounded-xl border border-primary/25 bg-primary/5 px-4 py-3 text-sm">
      Chat needs an LLM API key on file — add yours below. It funds only your
      own conversations.
    </p>
  );
}

export default function SettingsPage() {
  const { refresh: refreshAuth, me } = useAuthContext();

  // undefined = still loading; null = no key on file.
  const [stored, setStored] = useState<LLMKeyInfo | null | undefined>(
    undefined,
  );
  const [provider, setProvider] = useState("openai");
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getLLMKey().then(
      (info) => setStored(info),
      (err: unknown) => {
        if (err instanceof ApiRequestError && err.status === 404) {
          setStored(null);
          return;
        }
        setStored(null);
        setError(
          err instanceof ApiRequestError
            ? err.message
            : "failed to load key state",
        );
      },
    );
  }, []);

  const save = useCallback(async () => {
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const info = await putLLMKey(provider, key.trim());
      setStored(info);
      setKey("");
      setSaved(true);
      refreshAuth(); // has_llm_key just changed; the chat gate reads it.
    } catch (err) {
      // A 422 carries the provider's reason.
      setError(
        err instanceof ApiRequestError ? err.message : "failed to save key",
      );
    } finally {
      setSaving(false);
    }
  }, [key, provider, refreshAuth]);

  const remove = useCallback(async () => {
    setError(null);
    setSaved(false);
    try {
      await deleteLLMKey();
      setStored(null);
      refreshAuth();
    } catch (err) {
      setError(
        err instanceof ApiRequestError ? err.message : "failed to delete key",
      );
    }
  }, [refreshAuth]);

  return (
    <Page width="max-w-4xl" title="Settings" description="The key that pays for your questions, and the account it belongs to.">
      <Suspense>
        <KeyRequiredBanner />
      </Suspense>

      <div className="space-y-10">
        <Section
          title="LLM API key"
          description="Your key makes the model calls for your questions. It is validated live, stored encrypted, and never shown again, only its last four characters."
        >
          {stored === undefined ? (
            <p className="rounded-xl bg-muted/60 px-4 py-3 text-sm text-muted-foreground">Loading…</p>
          ) : stored ? (
            <div className="flex items-center gap-3 rounded-xl border border-border bg-background px-4 py-3">
              <KeyRound className="size-4 text-muted-foreground" />
              <p className="text-sm">
                <span className="font-medium">{stored.provider === "openai" ? "OpenAI" : stored.provider}</span> key on file{" "}
                <span className="font-mono text-muted-foreground">····{stored.last4}</span>
              </p>
              <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className="size-1.5 rounded-full bg-emerald-500" />
                Chat is on
              </span>
              <DeleteKeyButton onConfirm={remove} />
            </div>
          ) : (
            <p className="flex items-center gap-2 rounded-xl border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
              <span className="size-1.5 rounded-full bg-amber-500" />
              No key on file — chat is disabled until you add one.
            </p>
          )}

          <form
            className="mt-5 grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="flex flex-col gap-1.5 text-sm">
              <span id="provider-label">Provider</span>
              <Select.Root
                items={PROVIDERS}
                value={provider}
                onValueChange={(v) => v && setProvider(v)}
              >
                <Select.Trigger
                  aria-labelledby="provider-label"
                  className="flex h-10 items-center justify-between rounded-lg border border-input bg-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <Select.Value />
                  <Select.Icon>
                    <ChevronDown className="size-4 text-muted-foreground" />
                  </Select.Icon>
                </Select.Trigger>
                <Select.Portal>
                  <Select.Positioner sideOffset={4} alignItemWithTrigger={false} className="z-50">
                    <Select.Popup className="min-w-(--anchor-width) rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden">
                      {PROVIDERS.map((p) => (
                        <Select.Item
                          key={p.value}
                          value={p.value}
                          disabled={p.disabled}
                          className="flex cursor-default items-center justify-between gap-3 rounded-md px-2.5 py-1.5 outline-none select-none data-disabled:text-muted-foreground data-disabled:opacity-60 data-highlighted:bg-accent"
                        >
                          <Select.ItemText>{p.label}</Select.ItemText>
                          <Select.ItemIndicator>
                            <Check className="size-3.5" />
                          </Select.ItemIndicator>
                        </Select.Item>
                      ))}
                    </Select.Popup>
                  </Select.Positioner>
                </Select.Portal>
              </Select.Root>
            </div>
            <label className="flex flex-col gap-1.5 text-sm">
              API key
              <Input
                type="password"
                autoComplete="off"
                placeholder="sk-…"
                value={key}
                onChange={(e) => setKey(e.target.value)}
                className="font-mono"
              />
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <Button type="submit" disabled={saving || key.trim() === ""}>
                {saving ? "Validating…" : stored ? "Validate & replace" : "Validate & save"}
              </Button>
              {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
              {saved && <p className="text-sm text-muted-foreground">Key validated and saved.</p>}
            </div>
          </form>
        </Section>

        {me && (
          <Section title="Account" description="Signed in with this address. Signing out ends the session on this device.">
            <div className="flex items-center gap-3 rounded-xl border border-border bg-background px-4 py-3">
              <span className="flex size-8 items-center justify-center rounded-full bg-accent text-sm font-medium uppercase">
                {(me.name || me.email).slice(0, 1)}
              </span>
              <div className="min-w-0">
                {me.name && <p className="truncate text-sm font-medium">{me.name}</p>}
                <p className="truncate text-sm text-muted-foreground">{me.email}</p>
              </div>
            </div>
          </Section>
        )}
      </div>
    </Page>
  );
}

// Deleting the key turns chat off, so it asks first.
function DeleteKeyButton({ onConfirm }: { onConfirm: () => void }) {
  return (
    <AlertDialog.Root>
      <AlertDialog.Trigger render={<Button variant="destructive" size="sm" />}>Delete</AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-border bg-card p-5 shadow-lg outline-hidden">
          <AlertDialog.Title className="text-[15px] font-medium">Delete your API key?</AlertDialog.Title>
          <AlertDialog.Description className="mt-1.5 text-sm leading-relaxed text-muted-foreground">
            Chat stops working until you add a key again. The stored key is erased and can&apos;t be recovered.
          </AlertDialog.Description>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialog.Close className={buttonVariants({ variant: "outline", size: "sm" })}>Cancel</AlertDialog.Close>
            <AlertDialog.Close className={buttonVariants({ variant: "destructive", size: "sm" })} onClick={onConfirm}>
              Delete key
            </AlertDialog.Close>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

// A settings group: what it is on the left, the controls in a card on the right.
function Section({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <section className="sb-rise grid gap-4 md:grid-cols-[16rem_minmax(0,1fr)] md:gap-8" style={{ animationDelay: "300ms" }}>
      <div>
        <h2 className="text-[15px] font-medium tracking-normal">{title}</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="rounded-2xl border border-border bg-card p-5">{children}</div>
    </section>
  );
}
