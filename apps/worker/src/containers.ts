// Starts, restarts and wipes the containers of the company in HERMES_COMPANY.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const TIMEOUT_MS = 120_000;
const SERVICES = ["office", "researcher"];

const docker = async (...args: string[]): Promise<string> => {
  const { stdout } = await run("docker", args, { cwd: root, timeout: TIMEOUT_MS });
  return stdout.trim();
};
const compose = (...args: string[]) => docker("compose", "--profile", "hermes", ...args);

export const usesHermes = (company: string, env: NodeJS.ProcessEnv): boolean =>
  env["HERMES_COMPANY"]?.trim() === company.trim();

/** The office asks for its tools only when it starts, so it has to after connecting an app. */
export async function restartOffice(): Promise<void> {
  if (await compose("ps", "--quiet", "office")) await compose("restart", "office");
}

/** Deletes all that Hermes keeps: conversations, memory, skills and files. */
export async function wipeHermes(): Promise<void> {
  await compose("rm", "--stop", "--force", ...SERVICES);
  const { name } = JSON.parse(await compose("config", "--format", "json")) as { name: string };
  const mine = SERVICES.map((service) => `${name}_${service}`);
  const all = (await docker("volume", "ls", "--format", "{{.Name}}")).split("\n");
  const found = mine.filter((volume) => all.includes(volume));
  if (found.length > 0) await docker("volume", "rm", ...found);
}

export async function startHermes(): Promise<void> {
  await compose("up", "--detach");
}
