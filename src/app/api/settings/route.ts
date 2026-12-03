import { withApi } from "@/lib/api/handler";
import { getAllSettings } from "@/services/settings.service";

export const GET = withApi({ permission: "settings.view" }, async () => getAllSettings());
