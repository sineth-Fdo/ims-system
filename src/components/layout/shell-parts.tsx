import { getCurrentUser } from "@/lib/auth/session";
import { getSetting } from "@/services/settings.service";
import { AppSidebar } from "./app-sidebar";
import { UserMenu } from "./user-menu";

/**
 * Session-dependent parts of the dashboard shell. Each is rendered inside <Suspense> by the
 * layout, so the static frame appears instantly and these stream in after the session is read.
 * Signed-out users are redirected by the page itself (requirePageUser), so these render nothing.
 */
export async function SessionSidebar() {
  const [user, shop] = await Promise.all([getCurrentUser(), getSetting("shop.profile")]);
  return <AppSidebar shopName={shop.name} permissions={user ? [...user.permissions] : []} />;
}

export async function SessionUserMenu() {
  const user = await getCurrentUser();
  if (!user) return null;
  return <UserMenu fullName={user.fullName} email={user.email} roleName={user.roleName} />;
}
