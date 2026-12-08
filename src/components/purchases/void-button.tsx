"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BanIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api/client";
import { ReasonDialog } from "./reason-dialog";

/** Void a supplier payment or an opening balance: asks for a reason, posts it, refreshes the page. */
export function VoidButton({
  url,
  label,
  title,
  description,
  done,
  size = "default",
}: {
  url: string;
  label: string;
  title: string;
  description: React.ReactNode;
  done: string;
  size?: "default" | "sm";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}>
        <BanIcon /> {label}
      </Button>
      <ReasonDialog
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={description}
        confirmLabel={label}
        onConfirm={async (reason) => {
          await api(url, { method: "POST", body: { reason } });
          toast.success(done);
          router.refresh();
        }}
      />
    </>
  );
}
