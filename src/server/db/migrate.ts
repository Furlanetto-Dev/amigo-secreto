import { resolve } from "node:path";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { createDbClient } from "@/server/db/client";
import { eventState } from "@/server/db/schema";

export async function runMigrations(databaseUrl: string): Promise<void> {
  const { db, sqlClient } = createDbClient(databaseUrl);
  try {
    await migrate(db, { migrationsFolder: resolve(process.cwd(), "drizzle") });
    await db
      .insert(eventState)
      .values({ id: 1, phase: "open" })
      .onConflictDoNothing({ target: eventState.id });
  } finally {
    await sqlClient.end({ timeout: 5 });
  }
}

if (import.meta.main) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL não definida.");
    process.exit(1);
  }
  await runMigrations(url);
  console.log("Migrations aplicadas com sucesso.");
}
