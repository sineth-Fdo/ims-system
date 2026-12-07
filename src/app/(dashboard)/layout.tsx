import { Suspense } from "react";
import { Separator } from "@/components/ui/separator";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { Breadcrumbs } from "@/components/layout/breadcrumbs";
import { SessionSidebar, SessionUserMenu } from "@/components/layout/shell-parts";

/**
 * Dashboard frame: sidebar, header with breadcrumbs, user menu, content.
 * Nothing here awaits request data directly. With Cache Components, the frame is part of the
 * prerendered static shell, and user-specific pieces stream in behind Suspense boundaries.
 * Each page is wrapped by loading.tsx and checks auth and permissions itself.
 */
export default function DashboardLayout({ children }: LayoutProps<"/">) {
  return (
    <SidebarProvider>
      <Suspense fallback={<AppSidebar />}>
        <SessionSidebar />
      </Suspense>
      <SidebarInset>
        <header className="sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b bg-background/95 px-4 backdrop-blur">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-2 h-4" />
          {/* Breadcrumbs read the URL, which on dynamic routes is only known per request. */}
          <Suspense fallback={<Skeleton className="h-4 w-40" />}>
            <Breadcrumbs />
          </Suspense>
          <div className="ml-auto">
            <Suspense fallback={<Skeleton className="h-8 w-32" />}>
              <SessionUserMenu />
            </Suspense>
          </div>
        </header>
        <div className="flex-1 p-4 md:p-6">{children}</div>
      </SidebarInset>
    </SidebarProvider>
  );
}
