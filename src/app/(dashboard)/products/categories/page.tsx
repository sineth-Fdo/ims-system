import type { Metadata } from "next";
import { PageHeader } from "@/components/shared/page-header";
import { AccessDenied } from "@/components/shared/states";
import { CategoryManager } from "@/components/catalog/category-manager";
import { requirePageUser } from "@/lib/auth/session";
import { can } from "@/lib/permissions";
import { listCategories } from "@/services/category.service";

export const metadata: Metadata = { title: "Categories" };

export default async function CategoriesPage() {
  const user = await requirePageUser();
  if (!can(user, "products.view")) return <AccessDenied />;
  const categories = await listCategories(user);
  return (
    <>
      <PageHeader title="Categories" description="Group products into categories and subcategories." />
      <CategoryManager categories={categories} canManage={can(user, "products.manage")} />
    </>
  );
}
