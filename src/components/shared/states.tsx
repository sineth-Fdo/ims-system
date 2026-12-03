import { ShieldXIcon, InboxIcon } from "lucide-react";
import type { LucideIcon } from "lucide-react";

export function EmptyState({
  title,
  description,
  icon: Icon = InboxIcon,
  action,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-12 text-center">
      <Icon className="mb-3 size-10 text-muted-foreground" aria-hidden />
      <p className="font-medium">{title}</p>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

/** Shown when the user is signed in but lacks the permission for a page. */
export function AccessDenied({ message }: { message?: string }) {
  return (
    <EmptyState
      icon={ShieldXIcon}
      title="Access denied"
      description={message ?? "You don't have permission to view this page. Ask the shop owner if you need access."}
    />
  );
}
