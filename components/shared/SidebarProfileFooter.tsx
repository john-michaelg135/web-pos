"use client";

import React, { useState } from "react";
import { Loader2, LogOut } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";
import { clearRevisits } from "@/lib/revisit-cache";

const LOGOUT_PATH = "/api/portal/logout";

export function SidebarProfileFooter() {
  const { user } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);

  if (!user) return null;

  const { name, username, email, role } = user;
  const initials = name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();

  return (
    // One compact card on the purple sidebar: who is signed in, and Log out beside them (owner's design, 2026-12-12).
    <div className="flex w-full items-center gap-3 rounded-2xl bg-white/10 p-3">
      <Avatar className="size-11 shrink-0">
        <AvatarFallback className="bg-[#cdb8e6] text-[#2a0f3f] text-sm font-semibold">
          {initials}
        </AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-semibold leading-tight text-white" title={email || undefined}>
          {name}
        </p>
        <p className="truncate text-xs leading-tight text-[#e5d8f3]">
          <span>{role}</span> · <span>{username}</span>
        </p>
      </div>

      {/* The dialog's button submits this form; disabling a button in its own onClick would cancel the submission. */}
      <form id="logout-form" action={LOGOUT_PATH} method="post" onSubmit={() => { clearRevisits(); setLoggingOut(true); }} />
      <Dialog>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="Log out"
            title="Log out"
            className="size-10 shrink-0 rounded-xl border border-white/25 text-white hover:bg-white/10 hover:text-white"
          >
            <LogOut aria-hidden className="size-[18px]" />
          </Button>
        </DialogTrigger>
        <DialogContent
          onEscapeKeyDown={(event) => loggingOut && event.preventDefault()}
          onInteractOutside={(event) => loggingOut && event.preventDefault()}
          className="max-w-110 gap-0 overflow-hidden p-0"
        >
          <DialogHeader className="shrink-0 px-6 py-4">
            <DialogTitle>Log out?</DialogTitle>
            <DialogDescription>
              You will be signed out of the Enterprise Portal and every system you opened.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="px-6 py-3">
            <DialogClose asChild>
              <Button type="button" variant="outline" disabled={loggingOut}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" form="logout-form" disabled={loggingOut}>
              {loggingOut && <Loader2 aria-hidden className="size-4 animate-spin" />}
              {loggingOut ? "Signing out…" : "Log out"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
