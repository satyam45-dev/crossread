"use client";

// The signed-in account at the foot of the chat sidebar, ChatGPT-style:
// avatar, name and email; clicking opens Settings and Log out.

import Link from "next/link";
import { Menu } from "@base-ui/react/menu";
import { ChevronsUpDown, LogOut, Settings } from "lucide-react";

import { useAuthContext } from "@/components/nav/AppShell";
import { logout } from "@/lib/api";
import type { Me } from "@/lib/types";

// signOut ends the session, then hard-navigates so no client state survives it.
export async function signOut() {
  try {
    await logout();
  } finally {
    window.location.assign("/login");
  }
}

export function Avatar({ me, className = "size-7" }: { me: Me; className?: string }) {
  return me.avatar_url ? (
    // next/image would need a remotePatterns allowlist for no gain on a small avatar.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={me.avatar_url} alt="" className={`${className} rounded-full`} referrerPolicy="no-referrer" />
  ) : (
    <span className={`${className} flex shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium uppercase`}>
      {(me.name || me.email).slice(0, 1)}
    </span>
  );
}

const ITEM = "flex cursor-default items-center gap-2 rounded-md px-2.5 py-1.5 outline-none select-none data-highlighted:bg-accent";

export function AccountMenu() {
  const { me } = useAuthContext();
  if (!me) return null;
  return (
    <div className="border-t border-border p-2">
      <Menu.Root>
        <Menu.Trigger
          aria-label="Account"
          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left transition-colors hover:bg-accent/60 data-popup-open:bg-accent/60"
        >
          <Avatar me={me} className="size-8" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{me.name || me.email}</span>
            {me.name && <span className="block truncate text-xs text-muted-foreground">{me.email}</span>}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </Menu.Trigger>
        <Menu.Portal>
          <Menu.Positioner side="top" align="start" sideOffset={6} className="z-50">
            <Menu.Popup className="w-(--anchor-width) rounded-lg bg-popover p-1 text-sm text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden">
              <Menu.Item render={<Link href="/settings" />} className={ITEM}>
                <Settings className="size-3.5" />
                Settings
              </Menu.Item>
              <Menu.Item onClick={() => void signOut()} className={ITEM}>
                <LogOut className="size-3.5" />
                Log out
              </Menu.Item>
            </Menu.Popup>
          </Menu.Positioner>
        </Menu.Portal>
      </Menu.Root>
    </div>
  );
}
