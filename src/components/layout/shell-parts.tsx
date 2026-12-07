import { connection } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { getSetting } from "@/services/settings.service";
import { getShopLogoPath } from "@/services/shop-logo.service";
import { AppSidebar } from "./app-sidebar";
import { UserMenu } from "./user-menu";

/**
 * Session-dependent parts of the dashboard shell. Each is rendered inside <Suspense> by the
 * layout, so the static frame appears instantly and these stream in after the session is read.
 * Signed-out users are redirected by the page itself (requirePageUser), so these render nothing.
 */
export async function SessionSidebar() {
  // Wait for a real request. Without this, the settings queries below start while `next build`
  // prerenders the page (before the session read stops it), so the build hits the database.
  await connection();
  const [user, shop, logoPath] = await Promise.all([getCurrentUser(), getSetting("shop.profile"), getShopLogoPath()]);
  return <AppSidebar shopName={shop.name} logoPath={logoPath} permissions={user ? [...user.permissions] : []} />;
}

export async function SessionUserMenu() {
  const user = await getCurrentUser();
  if (!user) return null;
  return <UserMenu fullName={user.fullName} email={user.email} roleName={user.roleName} />;
}
