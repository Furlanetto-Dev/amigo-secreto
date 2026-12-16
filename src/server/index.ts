import { createApp } from "@/server/app";
import { loadConfig } from "@/server/config";
import { createDbClient } from "@/server/db/client";

const config = loadConfig();
const { db, sqlClient } = createDbClient(config.databaseUrl);
const app = createApp({ db, config });

const server = Bun.serve({
  port: config.port,
  fetch: app.fetch,
});

console.log(`Hype Secreto API rodando em http://0.0.0.0:${server.port} (${config.nodeEnv})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    server.stop();
    await sqlClient.end({ timeout: 5 });
    process.exit(0);
  });
}
