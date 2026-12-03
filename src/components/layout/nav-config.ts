import { LayoutDashboardIcon, UsersIcon, ShieldCheckIcon, SettingsIcon, ScrollTextIcon, type LucideIcon } from "lucide-react";
import type { PermissionKey } from "@/lib/permissions/keys";

/**
 * Sidebar navigation. Each module adds its entry when it is actually built, so the menu
 * never links to unfinished pages. Items are hidden when the user lacks the permission;
 * the pages and APIs enforce the same permission on the server.
 */
export type NavItem = { title: string; href: string; icon: LucideIcon; permission?: PermissionKey };
export type NavGroup = { label: string; items: NavItem[] };

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Overview",
    items: [{ title: "Dashboard", href: "/dashboard", icon: LayoutDashboardIcon }],
  },
  {
    label: "Administration",
    items: [
      { title: "Users", href: "/users", icon: UsersIcon, permission: "users.view" },
      { title: "Roles & permissions", href: "/users/roles", icon: ShieldCheckIcon, permission: "users.view" },
      { title: "Settings", href: "/settings", icon: SettingsIcon, permission: "settings.view" },
      { title: "Audit log", href: "/audit-logs", icon: ScrollTextIcon, permission: "audit.view" },
    ],
  },
];

/** Labels for breadcrumb segments that aren't nav items. */
export const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Dashboard",
  users: "Users",
  roles: "Roles & permissions",
  settings: "Settings",
  "audit-logs": "Audit log",
  profile: "My profile",
};
