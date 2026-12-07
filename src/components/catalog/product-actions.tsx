"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArchiveIcon, ArchiveRestoreIcon, PencilIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { api, errorMessage } from "@/lib/api/client";

export function ProductActions({ product }: { product: { id: string; name: string; archived: boolean } }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  async function toggleArchive() {
    try {
      await api(`/api/products/${product.id}/archive`, { method: "POST", body: { archived: !product.archived } });
      toast.success(product.archived ? "Product restored." : "Product archived.");
      router.refresh();
    } catch (error) {
      toast.error(errorMessage(error));
      throw error;
    }
  }

  return (
    <>
      {!product.archived && (
        <Button variant="outline" asChild>
          <Link href={`/products/${product.id}/edit`}>
            <PencilIcon /> Edit
          </Link>
        </Button>
      )}
      <Button variant={product.archived ? "default" : "outline"} onClick={() => setConfirming(true)}>
        {product.archived ? <ArchiveRestoreIcon /> : <ArchiveIcon />}
        {product.archived ? "Restore" : "Archive"}
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={product.archived ? `Restore ${product.name}?` : `Archive ${product.name}?`}
        description={
          product.archived
            ? "It will appear in product lists again and can be edited, sold and purchased."
            : "It will be hidden from product lists and can't be sold or purchased. Its history is kept, and you can restore it at any time."
        }
        confirmLabel={product.archived ? "Restore" : "Archive"}
        destructive={!product.archived}
        onConfirm={toggleArchive}
      />
    </>
  );
}
