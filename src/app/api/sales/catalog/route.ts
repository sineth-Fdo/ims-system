import { withApi, parseQuery } from "@/lib/api/handler";
import { posCatalogQuery } from "@/lib/validations/sales";
import { browseSaleProducts } from "@/services/sale.service";

/**
 * GET /api/sales/catalog?q=&categoryId=&brandId=&makeId=&modelId=&year=&inStock=true&sort=popular&page=1
 * → one page of the till's product grid ({ rows, total, page, pageSize }).
 */
export const GET = withApi({ permission: "sales.create" }, async ({ req, ctx }) => browseSaleProducts(ctx.user, parseQuery(req, posCatalogQuery)));
