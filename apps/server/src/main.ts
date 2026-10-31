import { openDatabase } from "@buddy/database";
import { createApp } from "./app";
import { loadOrCreateAgentToken } from "./modules/agent/token";
import { loadConfig } from "./config";
import { installRuntime } from "./runtime";

const config = loadConfig();
const database = openDatabase(config.dbFile);
const agentToken = loadOrCreateAgentToken(config.dataDir);
// Keep the files agents start (hook, MCP server) in the data folder, up to date with this checkout.
const runtime = installRuntime(config.dataDir);
const app = await createApp({ config, database, agentToken, runtime });

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  app.log.info({ signal }, "shutting down");
  try {
    await app.close();
  } finally {
    database.close();
  }
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

try {
  await app.listen({ host: config.host, port: config.port });
  app.log.info(`Buddy is running at http://${config.host}:${config.port}`);
  if (!config.webDistDir) app.log.info("Web UI not built; use `pnpm dev` (http://127.0.0.1:5173) or `pnpm build` first.");
} catch (err) {
  if ((err as NodeJS.ErrnoException).code === "EADDRINUSE") {
    app.log.error(`Port ${config.port} is already in use. Is Buddy already running? Set BUDDY_PORT to use another port.`);
  } else {
    app.log.error(err);
  }
  database.close();
  process.exit(1);
}
