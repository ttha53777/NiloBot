// Signing in at a vendor's MCP server. NiloBot registers itself there, so nobody has to create an
// app first: https://modelcontextprotocol.io/specification/2025-06-18/basic/authorization
import { createHash, randomBytes } from "node:crypto";
import { ReconnectError } from "../google/oauth.js";
import type { VendorApp } from "./apps.js";

const TIMEOUT_MS = 20_000;

/** Everything needed to keep using a connection. Secret. */
export interface VendorLogin {
  clientId: string;
  accessToken: string;
  refreshToken: string | null;
  /** In milliseconds since 1970. Null when the vendor did not say. */
  expiresAt: number | null;
}

export interface VendorSignIn {
  url: string;
  /** Finishes with the address that the vendor sent the owner back to. */
  finish(answer: URL): Promise<VendorLogin>;
}

interface Answer {
  client_id?: string;
  access_token?: string;
  refresh_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}

async function post(url: string, body: URLSearchParams | object) {
  const form = body instanceof URLSearchParams;
  // eslint-disable-next-line no-restricted-globals -- The address is from our own list.
  const response = await fetch(url, {
    method: "POST",
    headers: {
      accept: "application/json",
      ...(!form && { "content-type": "application/json" }),
    },
    body: form ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  });
  const answer = (await response.json().catch(() => null)) as Answer | null;
  return { ok: response.ok, status: response.status, answer: answer ?? {} };
}

function failure(label: string, { status, answer }: Awaited<ReturnType<typeof post>>) {
  const reason = answer.error_description ?? answer.error ?? `it answered ${status}`;
  return new Error(`${label} did not connect: ${reason}`);
}

function loginFrom(clientId: string, answer: Answer, before: string | null): VendorLogin | null {
  if (!answer.access_token) return null;
  const seconds = Number(answer.expires_in);
  return {
    clientId,
    accessToken: answer.access_token,
    // Many vendors replace it on every use. The old one then stops working.
    refreshToken: answer.refresh_token ?? before,
    expiresAt: seconds > 0 ? Date.now() + seconds * 1000 : null,
  };
}

export async function startVendorSignIn(
  { label, resource, signIn }: VendorApp,
  redirectUri: string,
): Promise<VendorSignIn> {
  const registered = await post(signIn.register, {
    client_name: "NiloBot",
    redirect_uris: [redirectUri],
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
  });
  const clientId = registered.answer.client_id;
  if (!registered.ok || !clientId) throw failure(label, registered);

  const state = randomBytes(24).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  const url = new URL(signIn.authorize);
  url.search = new URLSearchParams({
    ...signIn.extra,
    ...(signIn.scope && { scope: signIn.scope }),
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
    resource,
  }).toString();

  return {
    url: url.href,
    async finish({ searchParams: query }) {
      if (query.get("state") !== state) throw new Error("This answer is not for this sign-in");
      const issuer = query.get("iss");
      if (issuer !== null && issuer !== signIn.issuer) {
        throw new Error("This answer came from someone else");
      }
      const code = query.get("code");
      if (!code) throw new Error(`${label} did not connect: ${query.get("error") ?? "no code"}`);
      const result = await post(
        signIn.token,
        new URLSearchParams({
          grant_type: "authorization_code",
          client_id: clientId,
          code,
          code_verifier: verifier,
          redirect_uri: redirectUri,
          resource,
        }),
      );
      const login = result.ok ? loginFrom(clientId, result.answer, null) : null;
      if (!login) throw failure(label, result);
      return login;
    },
  };
}

export async function renewVendorLogin(
  { label, resource, signIn }: VendorApp,
  { clientId, refreshToken }: VendorLogin,
): Promise<VendorLogin> {
  if (!refreshToken) throw new ReconnectError(`Connect ${label} again`);
  const result = await post(
    signIn.token,
    new URLSearchParams({
      grant_type: "refresh_token",
      client_id: clientId,
      refresh_token: refreshToken,
      resource,
    }),
  );
  if (["invalid_grant", "invalid_client"].includes(result.answer.error ?? "")) {
    throw new ReconnectError(`Connect ${label} again`);
  }
  const login = result.ok ? loginFrom(clientId, result.answer, refreshToken) : null;
  if (!login) throw failure(label, result);
  return login;
}

/** False when the vendor did not cancel the login, so the owner has to do it there. */
export async function revokeVendorLogin(
  { signIn }: VendorApp,
  { clientId, accessToken, refreshToken }: VendorLogin,
): Promise<boolean> {
  if (!signIn.revoke) return false;
  const form = new URLSearchParams({ token: refreshToken ?? accessToken, client_id: clientId });
  form.set("token_type_hint", refreshToken ? "refresh_token" : "access_token");
  return post(signIn.revoke, form).then(
    ({ ok }) => ok,
    () => false,
  );
}
