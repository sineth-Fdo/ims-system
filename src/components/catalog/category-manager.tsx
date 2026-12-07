"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CornerDownRightIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SelectField, SwitchField, TextareaField, TextField } from "@/components/forms/fields";
import { useApiForm } from "@/components/forms/use-api-form";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState } from "@/components/shared/states";
import { ActiveBadge } from "@/components/shared/status-badge";
import { api, errorMessage } from "@/lib/api/client";
import { NONE } from "@/lib/catalog/constants";
import { categoryInputSchema } from "@/lib/validations/catalog";

export type CategoryView = {
  id: string;
  parentId: string | null;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  productCount: number;
};

function CategoryDialog({
  category,
  defaultParentId,
  roots,
  hasChildren,
  open,
  onOpenChange,
}: {
  category: CategoryView | null;
  defaultParentId: string | null;
  roots: CategoryView[];
  hasChildren: boolean;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const router = useRouter();
  const values = () => ({
    name: category?.name ?? "",
    parentId: category ? (category.parentId ?? NONE) : (defaultParentId ?? NONE),
    description: category?.description ?? "",
    sortOrder: category?.sortOrder ?? 0,
    isActive: category?.isActive ?? true,
  });
  const { form, submit } = useApiForm(categoryInputSchema, values());

  useEffect(() => {
    if (open) form.reset(values());
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset only when opening
  }, [open, category, defaultParentId]);

  const onSubmit = submit(async (body) => {
    await api(category ? `/api/categories/${category.id}` : "/api/categories", { method: category ? "PATCH" : "POST", body });
    toast.success(category ? "Category updated." : "Category added.");
    onOpenChange(false);
    router.refresh();
  });

  const parentOptions = [
    { value: NONE, label: "None (top-level category)" },
    ...roots.filter((r) => r.id !== category?.id).map((r) => ({ value: r.id, label: r.isActive ? r.name : `${r.name} (inactive)` })),
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{category ? "Edit category" : "Add category"}</DialogTitle>
          <DialogDescription>Categories have two levels, for example Engine › Filters.</DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate>
          <FieldGroup>
            <TextField control={form.control} name="name" label="Name" autoFocus />
            <SelectField
              control={form.control}
              name="parentId"
              label="Belongs to"
              options={parentOptions}
              disabled={hasChildren}
              description={hasChildren ? "This category has subcategories, so it stays at the top level." : undefined}
            />
            <TextareaField control={form.control} name="description" label="Description (optional)" rows={2} />
            <TextField control={form.control} name="sortOrder" label="Sort order" type="number" description="Lower numbers are listed first." />
            <SwitchField control={form.control} name="isActive" label="Active" description="Inactive categories can't be chosen for products." />
          </FieldGroup>
          <DialogFooter className="mt-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={form.formState.isSubmitting}>
              {form.formState.isSubmitting && <Spinner />}
              {category ? "Save changes" : "Add category"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function CategoryManager({ categories, canManage }: { categories: CategoryView[]; canManage: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<{ category: CategoryView | null; parentId: string | null } | null>(null);
  const [deleting, setDeleting] = useState<CategoryView | null>(null);
  const roots = categories.filter((c) => !c.parentId);
  const childrenOf = (id: string) => categories.filter((c) => c.parentId === id);

  async function remove() {
    if (!deleting) return;
    try {
      await api(`/api/categories/${deleting.id}`, { method: "DELETE" });
      toast.success(`"${deleting.name}" deleted.`);
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  const row = (c: CategoryView, depth: 0 | 1) => (
    <TableRow key={c.id} className={c.isActive ? undefined : "text-muted-foreground"}>
      <TableCell>
        <div className="flex items-center gap-2" style={{ paddingLeft: depth * 24 }}>
          {depth === 1 && <CornerDownRightIcon className="size-4 text-muted-foreground" aria-hidden />}
          <span className={depth === 0 ? "font-medium" : undefined}>{c.name}</span>
        </div>
        {c.description && <div className="text-xs text-muted-foreground" style={{ paddingLeft: depth * 24 + (depth ? 24 : 0) }}>{c.description}</div>}
      </TableCell>
      <TableCell className="text-right tabular-nums">{c.productCount}</TableCell>
      <TableCell>
        <ActiveBadge active={c.isActive} />
      </TableCell>
      {canManage && (
        <TableCell>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${c.name}`}>
                <MoreHorizontalIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={() => setEditing({ category: c, parentId: c.parentId })}>
                <PencilIcon /> Edit
              </DropdownMenuItem>
              {depth === 0 && (
                <DropdownMenuItem onSelect={() => setEditing({ category: null, parentId: c.id })}>
                  <PlusIcon /> Add subcategory
                </DropdownMenuItem>
              )}
              <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(c)}>
                <Trash2Icon /> Delete
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </TableCell>
      )}
    </TableRow>
  );

  return (
    <>
      {canManage && (
        <div className="mb-4 flex justify-end">
          <Button onClick={() => setEditing({ category: null, parentId: null })}>
            <PlusIcon /> Add category
          </Button>
        </div>
      )}
      {categories.length === 0 ? (
        <EmptyState title="No categories yet" description="Add categories such as Engine, Brakes or Electrical to group your products." />
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Category</TableHead>
                <TableHead className="text-right">Products</TableHead>
                <TableHead>Status</TableHead>
                {canManage && <TableHead className="w-12"><span className="sr-only">Actions</span></TableHead>}
              </TableRow>
            </TableHeader>
            <TableBody>{roots.flatMap((root) => [row(root, 0), ...childrenOf(root.id).map((child) => row(child, 1))])}</TableBody>
          </Table>
        </div>
      )}

      <CategoryDialog
        open={editing !== null}
        onOpenChange={(o) => !o && setEditing(null)}
        category={editing?.category ?? null}
        defaultParentId={editing?.parentId ?? null}
        roots={roots}
        hasChildren={!!editing?.category && childrenOf(editing.category.id).length > 0}
      />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete "${deleting?.name}"?`}
        description="Only categories with no products and no subcategories can be deleted. Otherwise, deactivate the category instead."
        confirmLabel="Delete"
        destructive
        onConfirm={remove}
      />
    </>
  );
}
