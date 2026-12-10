"use client";

import { SidebarTrigger } from "@/components/ui/sidebar";
import { HeaderNotifications } from "./HeaderNotifications";

export function Header() {
  return (
    <header className="sticky top-0 z-50 flex justify-between items-center w-full gap-4 px-4 sm:px-6 h-16 bg-background border-b border-sidebar-border">
      <SidebarTrigger className="h-8 w-8 shrink-0 rounded-md hover:bg-primary/10 hover:text-primary text-foreground transition-all cursor-pointer" />
      <div className="flex-1" />
      <HeaderNotifications />
    </header>
  );
}
