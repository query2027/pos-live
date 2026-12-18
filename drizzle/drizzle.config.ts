try {
  process.loadEnvFile(".dev.vars");
} catch {}

export default {
  dialect: "postgresql",
  schema: "./server/db/schema.ts",
  out: "./drizzle",
  migrations: { prefix: "timestamp" },
  dbCredentials: { url: process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "" },
  strict: true,
  verbose: true,
};
