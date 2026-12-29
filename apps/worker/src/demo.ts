// The made-up restaurant in config/hermes/demo. Its dates count from today, so its problems never
// expire: {{+2 day}} is the day after tomorrow.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
/** The company that the made-up records belong to. */
export const DEMO_COMPANY = "Olive & Ember";
const TEMPLATES = join(root, "config/hermes/demo");
const DEMO_FILES = "./.data/demo";
export const demoFolder = join(root, DEMO_FILES);

/**
 * Whether the made-up restaurant is on. The free model and the demo outbox depend on it, so
 * nothing but this exact folder counts, and `writeDemo` keeps real files out of that.
 */
export const usesDemo = (env: NodeJS.ProcessEnv): boolean => env["HERMES_FILES"] === DEMO_FILES;

/** Without hidden files, which the Finder leaves behind. */
export const recordNames = async (folder: string): Promise<string[]> =>
  (await readdir(folder)).filter((name) => !name.startsWith(".")).sort();

/** Only this company may use the demo outbox. */
export const isDemoCompany = (company: string, env: NodeJS.ProcessEnv): boolean =>
  usesDemo(env) && company.trim() === DEMO_COMPANY;

const FORMATS: Record<string, Intl.DateTimeFormatOptions> = {
  day: { month: "long", day: "numeric" },
  short: { month: "short", day: "numeric" },
  full: { weekday: "long", month: "long", day: "numeric" },
  weekday: { weekday: "long" },
};

export function fillIn(text: string, today: Date): string {
  return text.replace(/\{\{(.*?)\}\}/g, (_, inside: string) => {
    const [, days, format = ""] = /^([+-]?\d+) (\w+)$/.exec(inside) ?? [];
    const options = FORMATS[format];
    if (days === undefined || (!options && format !== "iso")) {
      throw new Error(`Not a date for the demo: ${inside}`);
    }
    const date = new Date(today.getTime() + Number(days) * 86_400_000);
    return options
      ? date.toLocaleDateString("en-US", { ...options, timeZone: "UTC" })
      : date.toISOString().slice(0, 10);
  });
}

/** Writes over the files instead of replacing the folder, which a running container would lose. */
export async function writeDemo(folder = demoFolder, today = new Date()): Promise<void> {
  const names = await readdir(TEMPLATES);
  await mkdir(folder, { recursive: true });
  const others = (await recordNames(folder)).filter((name) => !names.includes(name));
  if (others.length > 0) {
    throw new Error(`Only the demo belongs in ${folder}. Move this away: ${others.join(", ")}`);
  }
  for (const name of names) {
    const text = await readFile(join(TEMPLATES, name), "utf8");
    await writeFile(join(folder, name), fillIn(text, today));
  }
}
