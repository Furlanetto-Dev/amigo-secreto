import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/server/db/schema";

export function createDbClient(databaseUrl: string) {
  const sqlClient = postgres(databaseUrl, {
    max: 10,
    idle_timeout: 20,
    connect_timeout: 10,
  });
  const db = drizzle(sqlClient, { schema });
  return { db, sqlClient };
}

export type AppDb = ReturnType<typeof createDbClient>["db"];
