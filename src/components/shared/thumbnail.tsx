import Image from "next/image";
import { ImageIcon } from "lucide-react";
import { publicImageUrl } from "@/lib/storage/constants";
import { cn } from "@/lib/utils";

/** Square product thumbnail, or a placeholder when the product has no image. */
export function Thumbnail({ path, alt, size = 40, className }: { path?: string | null; alt: string; size?: number; className?: string }) {
  return (
    <div
      className={cn("flex shrink-0 items-center justify-center overflow-hidden rounded-md border bg-muted", className)}
      style={{ width: size, height: size }}
    >
      {path ? (
        <Image src={publicImageUrl(path)} alt={alt} width={size} height={size} className="size-full object-cover" />
      ) : (
        <ImageIcon className="size-1/2 text-muted-foreground" aria-hidden />
      )}
    </div>
  );
}
