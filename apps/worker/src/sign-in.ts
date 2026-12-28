import { execFile } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

const PATIENCE_MS = 5 * 60_000;

/** Opens an app's sign-in page in the browser, and receives the answer on this computer. */
export async function signInHere<Login>(
  label: string,
  host: string,
  start: (redirectUri: string) => Promise<{ url: string; finish(answer: URL): Promise<Login> }>,
): Promise<Login> {
  let receive: (answer: URL) => void;
  const answered = new Promise<URL>((resolve) => (receive = resolve));
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (url.pathname !== "/connected") return void response.writeHead(404).end();
    response
      .writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" })
      .end("You can close this page and go back to the terminal.");
    receive(url);
  });
  // Only programs on this computer can reach this address.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  let timer: NodeJS.Timeout | undefined;
  try {
    const { port } = server.address() as AddressInfo;
    const signIn = await start(`http://${host}:${port}/connected`);
    console.log(
      `\nSign in to ${label} in your browser. If it does not open, go to:\n${signIn.url}\n`,
    );
    if (process.platform === "darwin") execFile("open", [signIn.url], () => undefined);
    const tooLate = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Nobody signed in. Try again.")), PATIENCE_MS);
    });
    return await signIn.finish(await Promise.race([answered, tooLate]));
  } finally {
    clearTimeout(timer);
    server.close();
  }
}
