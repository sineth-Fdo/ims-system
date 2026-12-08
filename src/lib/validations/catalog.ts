import { z } from "zod";
import { PartNumberType, ProductStatus } from "@/generated/prisma/enums";
import { UNIT_VALUES } from "@/lib/catalog/constants";
import { normalizePartNumber } from "@/lib/catalog/normalize";
import { STORED_TYPES, MAX_STORED_BYTES, IMAGE_MAX_DIMENSION } from "@/lib/storage/constants";
import {
  activeStatusFilter,
  isWholeNumber,
  money,
  optionalMoney,
  optionalRef,
  optionalText,
  paginationQuery,
  quantity,
  requiredText,
  uuid,
} from "./common";

// ── Categories & brands ──────────────────────────────────────────────────────

export const categoryInputSchema = z.object({
  name: requiredText(80, "Name").refine((v) => !v.includes("/"), "Use a dash instead of /"),
  parentId: optionalRef,
  description: optionalText(300),
  sortOrder: z.number().int().min(0).max(10000).default(0),
  isActive: z.boolean().default(true),
});
export type CategoryInput = z.infer<typeof categoryInputSchema>;

export const brandInputSchema = z.object({
  name: requiredText(80, "Name"),
  isActive: z.boolean().default(true),
});
export type BrandInput = z.infer<typeof brandInputSchema>;

export const brandListQuery = paginationQuery.extend({ status: activeStatusFilter });
export type BrandListQuery = z.infer<typeof brandListQuery>;

// ── Products ────────────────────────────────────────────────────────────────

/** Upper-case letters, digits and . _ / - ; must start with a letter or digit. */
export const SKU_PATTERN = /^[A-Z0-9][A-Z0-9._/-]{0,39}$/;

const partNumberText = (label: string) =>
  requiredText(60, label).refine((v) => normalizePartNumber(v).length > 0, `${label} must contain letters or digits`);

export const productInputSchema = z
  .object({
    /** Blank = generate one (P-000123). */
    sku: z
      .string()
      .trim()
      .toUpperCase()
      .nullish()
      .transform((v) => (v ? v : null))
      .pipe(z.string().regex(SKU_PATTERN, "Use letters, digits and . _ / - (max 40)").nullable()),
    name: requiredText(200, "Name"),
    description: optionalText(2000),
    categoryId: optionalRef,
    brandId: optionalRef,
    manufacturerPartNumber: z
      .string()
      .trim()
      .nullish()
      .transform((v) => (v ? v : null))
      .pipe(partNumberText("Part number").nullable()),
    unit: z.enum(UNIT_VALUES, { message: "Choose a unit" }),
    allowFractionalQty: z.boolean().default(false),
    sellingPrice: money,
    /** Ignored on the server for users who can't see costs. */
    purchasePrice: optionalMoney,
    reorderLevel: quantity,
    status: z.enum(ProductStatus).default("ACTIVE"),
    /** Sales tax rate; none = the default rate (used only while tax is switched on). */
    taxRateId: optionalRef,
    /** Set after the user has seen and accepted the "same part number, other brand" warning. */
    confirmDuplicatePartNumber: z.boolean().default(false),
  })
  .superRefine((v, ctx) => {
    if (!v.allowFractionalQty && !isWholeNumber(v.reorderLevel)) {
      ctx.addIssue({ code: "custom", path: ["reorderLevel"], message: "This product is sold in whole units" });
    }
  });
export type ProductInput = z.infer<typeof productInputSchema>;
export type ProductFormValues = z.input<typeof productInputSchema>;

export const PRODUCT_SORTS = ["name", "sku", "price_asc", "price_desc", "updated"] as const;

export const productListQuery = paginationQuery.extend({
  categoryId: uuid.optional().catch(undefined),
  brandId: uuid.optional().catch(undefined),
  status: z.enum(["active", "inactive", "archived", "all"]).optional().catch(undefined),
  sort: z.enum(PRODUCT_SORTS).optional().catch(undefined),
});
export type ProductListQuery = z.infer<typeof productListQuery>;

export const archiveInputSchema = z.object({ archived: z.boolean() });

export const partNumberInputSchema = z.object({
  partNumber: partNumberText("Part number"),
  type: z.enum(PartNumberType),
  source: optionalText(60),
});
export type PartNumberInput = z.infer<typeof partNumberInputSchema>;

// ── Images ──────────────────────────────────────────────────────────────────

export const imageUploadRequestSchema = z.object({
  contentType: z.enum(STORED_TYPES, { message: "Only WebP or JPEG images can be stored" }),
});

export const imageConfirmSchema = z.object({
  imageId: uuid,
  contentType: z.enum(STORED_TYPES),
  width: z.number().int().min(1).max(IMAGE_MAX_DIMENSION),
  height: z.number().int().min(1).max(IMAGE_MAX_DIMENSION),
  altText: optionalText(200),
});
export type ImageConfirmInput = z.infer<typeof imageConfirmSchema>;

export const imageOrderSchema = z.object({
  imageIds: z.array(uuid).min(1).max(50),
});

export const MAX_STORED_IMAGE_BYTES = MAX_STORED_BYTES;
