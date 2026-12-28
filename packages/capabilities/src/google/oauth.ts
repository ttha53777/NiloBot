// Signing in with Google, for apps that run on the owner's computer:
// https://developers.google.com/identity/protocols/oauth2/native-app
import { createHash, randomBytes } from "node:crypto";

const SIGN_IN = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKENS = "https://oauth2.googleapis.com";
const TIMEOUT_MS = 15_000;

export const GMAIL_READ = "https://www.googleapis.com/auth/gmail.readonly";
/** Tells us which account it is. */
const IDENTITY = ["openid", "email", "https://www.googleapis.com/auth/userinfo.email"];

export interface GoogleClient {
  id: string;
  secret: string;
}

export interface GoogleAccess {
  accessToken: string;
  /** In milliseconds since 1970. */
  expiresAt: number;
}

/** The owner has to connect again: they took the permission back, or it ran out. */
export class ReconnectError extends Error {
  override name = "ReconnectError";
}

export interface GoogleOAuth {
  /** `redirectUri` is where Google sends the answer. */
  startSignIn(redirectUri: string): {
    url: string;
    /** Finishes with the address that Google sent the owner back to. */
    finish(answer: URL): Promise<{ account: string; refreshToken: string }>;
  };
  refresh(refreshToken: string): Promise<GoogleAccess>;
  /** Cancels the permission at Google. Fine to repeat. */
  revoke(refreshToken: string): Promise<void>;
}

interface TokenAnswer {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  scope?: string;
  id_token?: string;
  error?: string;
  error_description?: string;
}

export function createGoogleOAuth(client: GoogleClient, tokens = TOKENS): GoogleOAuth {
  const post = async (path: string, fields: Record<string, string>) => {
    // eslint-disable-next-line no-restricted-globals -- The address is Google's, not a visitor's.
    const response = await fetch(`${tokens}${path}`, {
      method: "POST",
      body: new URLSearchParams(fields),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
    });
    const body = (await response.json().catch(() => ({}))) as TokenAnswer;
    return { ok: response.ok, status: response.status, body };
  };
  const fail = (what: string, { status, body }: Awaited<ReturnType<typeof post>>) =>
    new Error(`${what}: ${body.error_description ?? body.error ?? `Google answered ${status}`}`);
  const credentials = { client_id: client.id, client_secret: client.secret };

  return {
    startSignIn(redirectUri) {
      const state = randomBytes(24).toString("base64url");
      const verifier = randomBytes(48).toString("base64url");
      const url = new URL(SIGN_IN);
      url.search = new URLSearchParams({
        client_id: client.id,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: ["openid", "email", GMAIL_READ].join(" "),
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
        state,
        access_type: "offline",
        prompt: "consent select_account", // Otherwise Google may leave out the refresh token.
      }).toString();

      return {
        url: url.href,
        async finish(answer) {
          const query = answer.searchParams;
          if (query.get("state") !== state) throw new Error("This answer is not for this sign-in");
          const code = query.get("code");
          if (!code) throw new Error(`Google did not connect: ${query.get("error") ?? "no code"}`);
          const result = await post("/token", {
            ...credentials,
            grant_type: "authorization_code",
            code,
            code_verifier: verifier,
            redirect_uri: redirectUri,
          });
          const { refresh_token: refreshToken, scope = "", id_token: idToken } = result.body;
          if (!result.ok || !refreshToken) throw fail("Google did not connect", result);

          const granted = scope.split(" ").filter((name) => !IDENTITY.includes(name));
          if (granted.length !== 1 || granted[0] !== GMAIL_READ) {
            // Too little cannot work, and more than reading is more than we may hold.
            await post("/revoke", { token: refreshToken });
            throw new Error(
              granted.includes(GMAIL_READ)
                ? `Google gave more access than reading: ${granted.join(", ")}`
                : `Reading email was not allowed. Try again and tick the box for reading email. Google allowed: ${scope || "nothing"}`,
            );
          }
          return { account: emailFrom(idToken), refreshToken };
        },
      };
    },

    async refresh(refreshToken) {
      const result = await post("/token", {
        ...credentials,
        grant_type: "refresh_token",
        refresh_token: refreshToken,
      });
      if (result.body.error === "invalid_grant") throw new ReconnectError("Connect Gmail again");
      const { access_token: accessToken, expires_in: seconds = 0 } = result.body;
      if (!result.ok || !accessToken) throw fail("Google did not renew the access", result);
      return { accessToken, expiresAt: Date.now() + seconds * 1000 };
    },

    async revoke(refreshToken) {
      const result = await post("/revoke", { token: refreshToken });
      if (!result.ok && result.body.error !== "invalid_token") {
        throw fail("Google did not cancel the access", result);
      }
    },
  };
}

/** It came straight from Google over a secure connection, so its signature needs no check. */
function emailFrom(idToken: string | undefined): string {
  const payload = Buffer.from(idToken?.split(".")[1] ?? "", "base64url").toString("utf8");
  const { email } = JSON.parse(payload || "{}") as { email?: string };
  if (!email) throw new Error("Google did not say which account this is");
  return email.toLowerCase();
}
