import {
  LayoutDashboard,
  ShoppingCart,
  ClipboardList,
  Package,
  BoxesIcon,
  BarChart3,
  Building2,
  Users2,
  CreditCard,
  MapPin,
  LayoutGrid,
  Sparkles,
  Settings,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { MANAGE_PATH, MODULES, PROBE_PATH } from "@/lib/portal/modules";
import { mayOpenProbe } from "@/lib/portal/roles";

export interface NavItem {
  /** The label above its section of the sidebar, as in CREOMS: the Dashboard sits under OVERVIEW. */
  group: string;
  /** The Module's name, as the Enterprise Portal seeds it. */
  name: string;
  href: string;
  icon: LucideIcon;
}

export interface SystemItem {
  fullName: string;
  desc: string;
  icon: LucideIcon;
  /** Where the entry opens; absent for POS, which is already open. */
  url?: string;
  active: boolean;
  /** The name the Portal knows this System by; the Enterprise Portal entry has none. */
  portalName?: string;
}

const ICONS: Record<(typeof MODULES)[number]["name"], LucideIcon> = {
  Dashboard: LayoutDashboard,
  "Sales Processing": ShoppingCart,
  "Order Management": ClipboardList,
  "Product Management": BoxesIcon,
  "Stock Management": Package,
  "Sales Reports": BarChart3,
  "Location Management": MapPin,
};

const GROUPS: Record<(typeof MODULES)[number]["name"], string> = {
  Dashboard: "Overview",
  "Sales Processing": "Sales",
  "Order Management": "Sales",
  "Product Management": "Catalog",
  "Stock Management": "Catalog",
  "Sales Reports": "Insights",
  // Under MANAGE with Settings, which follows it; there is no ADMIN group any more.
  "Location Management": "Manage",
};

/** The seven Modules in sidebar order. */
export const mainNavItems: NavItem[] = MODULES.map(({ name, path }) => ({
  group: GROUPS[name],
  name,
  href: path,
  icon: ICONS[name],
}));

/** The items for the Modules the Enterprise Portal allowed, in sidebar order. */
export const navItemsFor = (allowedModules: readonly string[]): NavItem[] =>
  mainNavItems.filter((item) => allowedModules.includes(item.name));

/** Probe (issue #39): opened by Role, not by a Module, so it isn't among the seven. */
export const probeNavItem: NavItem = { group: "Overview", name: "Probe", href: PROBE_PATH, icon: Sparkles };

/** Manage → Settings (issue #164): last, under MANAGE after Location Management. */
export const manageNavItem: NavItem = { group: "Manage", name: "Settings", href: MANAGE_PATH, icon: Settings };

/**
 * The sidebar for this Staff member: their Modules, with Probe under OVERVIEW right after the Dashboard when their
 * Role opens it, and Manage → Settings last, after Location Management, when `opensManage` (the General Manager or
 * an Admin, or a Manager with a grant).
 */
export function sidebarItemsFor(allowedModules: readonly string[], role: string | undefined, opensManage = false): NavItem[] {
  let items = navItemsFor(allowedModules);

  if (mayOpenProbe(role)) {
    const afterOverview = items.findIndex((item) => item.group !== "Overview");
    const at = afterOverview === -1 ? items.length : afterOverview;
    items = [...items.slice(0, at), probeNavItem, ...items.slice(at)];
  }

  return opensManage ? [...items, manageNavItem] : items;
}

// NEXT_PUBLIC_ values are inlined at build time, so each is read by its literal name.
export const systems: SystemItem[] = [
  {
    fullName: "Enterprise Portal",
    desc: "All systems hub & app launcher",
    icon: LayoutGrid,
    url: process.env.NEXT_PUBLIC_PORTAL_URL || "https://portal.brenraphaels.tech/",
    active: false,
  },
  {
    fullName: "Customer Relation and Ecommerce Ordering Management System",
    portalName: "CRMS",
    desc: "Customers, orders, tickets & feedback",
    icon: Building2,
    url: process.env.NEXT_PUBLIC_CRM_URL || "https://creoms.brenraphaels.tech",
    active: false,
  },
  {
    fullName: "Human Resource Management System",
    portalName: "HRMS",
    desc: "Staff directory & payroll",
    icon: Users2,
    url: process.env.NEXT_PUBLIC_HRM_URL || "https://hrms.brenraphaels.tech",
    active: false,
  },
  {
    fullName: "Point of Sale System",
    portalName: "POS",
    desc: "Retail & register checkout",
    icon: CreditCard,
    active: true,
  },
  {
    fullName: "Inventory Management System",
    portalName: "IMS",
    desc: "Inventory & stock management",
    icon: Package,
    url: process.env.NEXT_PUBLIC_IMS_URL || "https://ims.brenraphaels.tech",
    active: false,
  },
];

/** The items under their group label, groups in order of first appearance. */
export const groupNavItems = (items: readonly NavItem[]): { label: string; items: NavItem[] }[] =>
  items.reduce<{ label: string; items: NavItem[] }[]>((groups, item) => {
    const group = groups.find((g) => g.label === item.group);

    if (group) group.items.push(item);
    else groups.push({ label: item.group, items: [item] });

    return groups;
  }, []);

/** A bare host in an env var still has to open as an absolute address. */
export const absoluteUrl = (url: string) => (/^https?:\/\//.test(url) ? url : `https://${url}`);

/**
 * The switcher entries this person may open: the Enterprise Portal, the System already open,
 * and every System the Portal says an Admin granted them. When the Portal's answer is not known
 * (null) only those first two show, so nothing is offered that may be refused.
 */
export function visibleSystems<T extends { portalName?: string; active: boolean }>(
  all: readonly T[],
  allowed: readonly string[] | null,
): T[] {
  return all.filter(
    (sys) => !sys.portalName || sys.active || (allowed?.includes(sys.portalName) ?? false),
  );
}
