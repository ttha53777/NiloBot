// Asks the Hermes container one question: pnpm ask-hermes "What needs my attention?"
//
// For trying Hermes out. `pnpm chat` takes over in step 2 of docs/plans/hermes-mvp.md.
const HERMES = "http://127.0.0.1:8642";
const PATIENCE_MS = 15 * 60_000;
const FINISHED = ["completed", "failed", "cancelled", "interrupted", "unknown"];

const question = process.argv.slice(2).join(" ").trim();
const key = process.env["HERMES_API_KEY"];
if (!question || !key) {
  fail(question ? "Set HERMES_API_KEY in .env." : 'Usage: pnpm ask-hermes "Your question"');
}

const started = Date.now();
const { run_id: id } = await call("/v1/runs", {
  method: "POST",
  body: JSON.stringify({ input: question }),
});

void showTools();
let run;
do {
  if (Date.now() - started > PATIENCE_MS) {
    await call(`/v1/runs/${id}/stop`, { method: "POST" });
    fail("Hermes took too long, so it was stopped.");
  }
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  run = await call(`/v1/runs/${id}`);
} while (!FINISHED.includes(run.status));

if (run.status !== "completed") fail(`Hermes did not finish (${run.status}): ${run.error ?? ""}`);
const { input_tokens: read = 0, output_tokens: written = 0 } = run.usage ?? {};
console.log(`\n${run.output}\n`);
console.log(
  `[${run.runtime?.model}, ${Math.round((Date.now() - started) / 1000)} s, ${read} tokens in, ${written} out]`,
);
process.exit(0);

/** Prints each tool as it starts. Nice to have, so a lost connection does not matter. */
async function showTools() {
  try {
    const response = await fetch(`${HERMES}/v1/runs/${id}/events`, { headers: headers() });
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of response.body) {
      const lines = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data: {")) continue;
        const event = JSON.parse(line.slice(6));
        if (event.event !== "tool.started") continue;
        console.log(`- ${event.tool}: ${String(event.preview ?? "").slice(0, 100)}`);
      }
    }
  } catch {
    // The answer still arrives.
  }
}

async function call(path, init) {
  let response;
  try {
    response = await fetch(HERMES + path, { ...init, headers: headers() });
  } catch {
    fail("Hermes is not running. Start it with: docker compose up -d hermes");
  }
  if (!response.ok) fail(`Hermes answered ${response.status}: ${await response.text()}`);
  return response.json();
}

function headers() {
  return { Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
