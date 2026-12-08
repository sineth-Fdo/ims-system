"use client";

import Image from "next/image";
import Link from "next/link";
import { LinkPending } from "@/components/shared/link-pending";
import { usePathname } from "next/navigation";
import { WrenchIcon } from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSkeleton,
  SidebarRail,
} from "@/components/ui/sidebar";
import { publicImageUrl } from "@/lib/storage/constants";
import { NAV_GROUPS } from "./nav-config";

/**
 * Sidebar shell. Rendered once as a skeleton (static shell, instant) and again with the
 * user's permissions once the session has been read on the server.
 */
export function AppSidebar({ shopName, logoPath, permissions }: { shopName?: string; logoPath?: string | null; permissions?: string[] }) {
  const loading = permissions === undefined;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild>
              <Link href="/dashboard">
                {logoPath ? (
                  <Image src={publicImageUrl(logoPath)} alt="" width={32} height={32} className="size-8 rounded-lg border bg-white object-contain" />
                ) : (
                  <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                    <WrenchIcon className="size-4" />
                  </div>
                )}
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">{shopName ?? "Spare Parts"}</span>
                  <span className="truncate text-xs text-muted-foreground">Inventory & POS</span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        {loading ? (
          <SidebarGroup>
            <SidebarMenu>
              {Array.from({ length: 5 }, (_, i) => (
                <SidebarMenuItem key={i}>
                  <SidebarMenuSkeleton showIcon width={`${55 + ((i * 17) % 35)}%`} />
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroup>
        ) : (
          <NavGroups permissions={permissions} />
        )}
      </SidebarContent>
      <SidebarRail />
    </Sidebar>
  );
}

/**
 * The menu itself. It reads the URL (to highlight the current page), so it is rendered only in
 * the loaded sidebar, which streams in inside <Suspense>. The skeleton in the static shell never
 * reads the URL: with Cache Components, URL data on dynamic routes ("/products/[id]") is only
 * known at request time.
 */
function NavGroups({ permissions }: { permissions: string[] }) {
  const pathname = usePathname();
  const allowed = new Set(permissions);

  // The most specific matching item is active (e.g. /users/roles, not /users).
  const activeHref = NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href))
    .filter((href) => pathname === href || pathname.startsWith(`${href}/`))
    .sort((a, b) => b.length - a.length)[0];

  return NAV_GROUPS.map((group) => {
    const items = group.items.filter(
      (item) => (!item.permission || allowed.has(item.permission)) && (!item.anyPermission || item.anyPermission.some((p) => allowed.has(p))),
    );
    if (!items.length) return null;
    return (
      <SidebarGroup key={group.label}>
        <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
        <SidebarGroupContent>
          <SidebarMenu>
            {items.map((item) => (
              <SidebarMenuItem key={item.href}>
                <SidebarMenuButton asChild isActive={item.href === activeHref} tooltip={item.title}>
                  <Link href={item.href}>
                    <item.icon />
                    <span>{item.title}</span>
                    <LinkPending className="ml-auto text-muted-foreground group-data-[collapsible=icon]:hidden" />
                  </Link>
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroupContent>
      </SidebarGroup>
    );
  });
}
