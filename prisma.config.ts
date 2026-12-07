import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts",
  },
  // process.env, not Prisma's env() helper: env() throws when the variable is missing, which
  // breaks `prisma generate` (run on every install, e.g. on Vercel) although generating needs no
  // database. Commands that do need one (migrate, db seed) still report a missing URL.
  datasource: {
    url: process.env.DIRECT_URL,
  },
});
