// @nilobot/worker: runs background work. The intelligence loop will be added here as workflows.
import { migrateDatabase } from "@nilobot/db";
import { startRuntime } from "@nilobot/runtime";

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) throw new Error("DATABASE_URL is not set. See .env.example.");

await migrateDatabase(databaseUrl);
const runtime = await startRuntime({ databaseUrl, workflows: [] });
console.log("Worker started");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    runtime.stop().then(
      () => process.exit(0),
      (error: unknown) => {
        console.error("Worker did not stop cleanly:", error);
        process.exit(1);
      },
    );
  });
}
