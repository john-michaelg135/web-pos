"use client";

import React, { useState } from "react";
import { BrandLockup } from "@/components/brand/BrandLockup";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ChevronsUpDown, Check, Lock, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { absoluteUrl, groupNavItems, sidebarItemsFor } from "./SidebarNav";
import { useVisibleSystems } from "./use-visible-systems";
import { leaveForSystem } from "@/lib/loading-bar/store";
import { SidebarProfileFooter } from "./SidebarProfileFooter";
import { useAuth } from "@/context/AuthContext";
import { MODULES } from "@/lib/portal/modules";
import { useNavClick, useNavigationPending } from "./NavigationPending";
import { useManageAccess } from "@/lib/manage";

export function Sidebar() {
  const pathname = usePathname();
  const { can, user, restricted } = useAuth();
  const { open, openMobile, setOpenMobile, toggleSidebar, isMobile } =
    useSidebar();
  const [mounted, setMounted] = useState(false);
  const visibleSystems = useVisibleSystems();
  // Issue #164: the General Manager always; a Manager only once api-pos says they hold a grant.
  const manage = useManageAccess();

  React.useEffect(() => {
    setMounted(true);
  }, []);

  const isOpen = isMobile ? openMobile : open;

  const navClick = useNavClick();
  const { pendingHref } = useNavigationPending();
  // Highlight the tab being opened right away, before its page has arrived.
  const activePath = pendingHref ?? pathname;

  const handleNavClick = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };

  if (mounted && !isOpen) {
    return null;
  }

  // Granted at the Portal but outside the Role: the tab shows with a lock and opens "no permission".
  const visibleNavItems = sidebarItemsFor(
    MODULES.map((m) => m.name).filter((name) => can(name) || restricted.includes(name)),
    user?.role,
    manage.subtabs.length > 0,
  );

  return (
    <>
      {isMobile && (
        <div
          onClick={toggleSidebar}
          className="fixed inset-0 bg-background/80 backdrop-blur-sm z-[55] animate-in fade-in duration-200"
        />
      )}
      <aside className="fixed left-0 top-0 h-full w-[18.5rem] flex flex-col sidebar-purple z-[60] transition-all duration-300 shadow-xl md:shadow-none animate-in slide-in-from-left duration-300 print:hidden">
        <SidebarHeader className="h-24 justify-center py-0 pl-3.5 pr-2.5 border-b border-sidebar-border">
          <div className="flex items-center justify-between gap-2">
            <div className="flex-1 min-w-0">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <div className="flex items-center p-1 rounded-xl hover:bg-sidebar-accent cursor-pointer transition-colors group gap-[11px]">
                    <BrandLockup system="POS" tone="Dark" short className="min-w-0 flex-1" />
                    <ChevronsUpDown className="w-4 h-4 text-[#cdb8e6] shrink-0 group-hover:text-white transition-colors" />
                  </div>
                </DropdownMenuTrigger>
                {/* The switcher copies CREOMS's (fjdvm/epic-crms components/layout/sidebar-enterprise-header.tsx). */}
                <DropdownMenuContent
                  className="sidebar-purple w-80 border border-white/20 z-[99999] p-3 space-y-1 shadow-2xl rounded-2xl"
                  align="start"
                  side="bottom"
                  sideOffset={6}
                >
                  <DropdownMenuLabel className="text-[13px] font-semibold text-[#cdb8e6] px-2 pt-1 pb-2">
                Select enterprise module
              </DropdownMenuLabel>
                  {visibleSystems.map((sys) => {
                    const SysIcon = sys.icon;
                    return (
                      <DropdownMenuItem
                        key={sys.fullName}
                        onSelect={() => {
                          if (sys.active || !sys.url) return;
                          const url = absoluteUrl(sys.url);
                          leaveForSystem(url);
                        }}
                        className={`cursor-pointer flex items-center justify-between p-2.5 rounded-xl transition-all gap-3 ${
                      sys.active
                        ? "bg-white text-[#2a0f3f] shadow-sm focus:bg-white focus:text-[#2a0f3f]"
                        : "text-white focus:bg-white/10 focus:text-white"
                    }`}
                      >
                        <div className="flex items-center gap-3 overflow-hidden min-w-0 flex-1">
                          <div
                            className={`size-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                          sys.active ? "bg-[#5b2a86] text-white" : "bg-white/10 text-white"
                        }`}
                          >
                            <SysIcon className="size-[18px] shrink-0 text-current" />
                          </div>
                          <div className="flex flex-col min-w-0 overflow-hidden flex-1 justify-center gap-0.5">
                            <span
                              className={"font-semibold text-[13px] whitespace-normal break-words leading-snug"}
                            >
                              {sys.fullName}
                            </span>
                            <span className={`text-xs whitespace-normal break-words leading-tight ${sys.active ? "text-[#6b5a7d]" : "text-[#cdb8e6]"}`}>
                              {sys.desc}
                            </span>
                          </div>
                        </div>
                        {sys.active && (
                          <div className="size-6 rounded-full bg-[#5b2a86] text-white flex items-center justify-center shrink-0 ml-2">
                            <Check className="w-3 h-3 stroke-[3]" />
                          </div>
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            {isMobile && (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setOpenMobile(false)}
                className="text-[#cdb8e6] hover:text-white h-8 w-8 rounded-lg shrink-0 cursor-pointer"
                title="Close Sidebar"
              >
                <X className="w-5 h-5" />
                <span className="sr-only">Close Sidebar</span>
              </Button>
            )}
          </div>
        </SidebarHeader>

        {/*
          Pixel values measured from CREOMS (fjdvm/epic-crms components/layout/sidebar.tsx). Its primitives use the
          named tokens p-sm/gap-sm/gap-xs, which Tailwind v4 sorts after numeric overrides, so they win: the nav group
          keeps 8px padding (CREOMS's p-0 loses), and the footer 8px (its p-3 loses). The list still scrolls by wheel,
          touch and keyboard, but draws no scrollbar, as in CREOMS.
        */}
        <SidebarContent className="px-3 py-4 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <SidebarGroup className="p-2">
            <SidebarGroupContent>
              {/* 4px between items and 8px between icon and label: what CREOMS renders, where its gap-xs/gap-sm win over gap-0.5/gap-3. */}
              <SidebarMenu className="gap-1">
                {groupNavItems(visibleNavItems).map((group, index) => (
                  <React.Fragment key={group.label || "top"}>
                    {group.label && (
                      <li
                        aria-hidden
                        className={`pb-1.5 pl-2.5 text-[13px] font-medium text-[#cdb8e6]/80 list-none ${
                          index === 0 ? "pt-1" : "pt-[18px]"
                        }`}
                      >
                        {group.label}
                      </li>
                    )}
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      const isActive =
                        item.href === "/"
                          ? activePath === "/"
                          : activePath === item.href || activePath?.startsWith(item.href + "/");
                      return (
                        <SidebarMenuItem key={item.name}>
                          <SidebarMenuButton
                            asChild
                            isActive={isActive}
                            className="h-auto w-full flex items-center gap-2 px-3 py-[10px] rounded-xl text-[15px] font-medium text-sidebar-foreground transition-colors data-[active=true]:bg-white data-[active=true]:font-semibold data-[active=true]:text-[#2a0f3f] data-[active=true]:shadow-sm data-[active=true]:hover:bg-white data-[active=true]:hover:text-[#2a0f3f]"
                          >
                            <Link
                              href={item.href}
                              onClick={(e) => {
                                navClick(item.href)(e);
                                handleNavClick();
                              }}
                              prefetch={false}
                            >
                              <Icon className="size-[18px] shrink-0" />
                              <span>{item.name}</span>
                              {restricted.includes(item.name) && (
                                <Lock
                                  aria-label="No permission"
                                  className="ml-auto size-3.5 shrink-0 opacity-70"
                                />
                              )}
                            </Link>
                          </SidebarMenuButton>
                        </SidebarMenuItem>
                      );
                    })}
                  </React.Fragment>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="p-2">
          <SidebarProfileFooter />
        </SidebarFooter>

        <SidebarRail />
      </aside>
    </>
  );
}
