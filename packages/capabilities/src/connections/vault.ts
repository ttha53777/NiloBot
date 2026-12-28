import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/** Encrypts what must stay useless to someone who only has the database. */
export interface Vault {
  /** `context` says what the secret belongs to. Opening it anywhere else fails. */
  seal(secret: string, context: string): string;
  open(sealed: string, context: string): string;
}

const ALGORITHM = "aes-256-gcm";
const TAG_BYTES = 16;

/** The key is 32 random bytes in base64, kept outside the database. */
export function createVault(base64Key: string | undefined): Vault {
  const key = Buffer.from(base64Key ?? "", "base64");
  if (key.length !== 32) {
    throw new Error("ENCRYPTION_KEY must be 32 random bytes in base64. See .env.example.");
  }
  return {
    seal(secret, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv(ALGORITHM, key, iv).setAAD(Buffer.from(context));
      const body = Buffer.concat([cipher.update(secret, "utf8"), cipher.final()]);
      // The version makes room for another key or method later.
      return ["v1", iv, cipher.getAuthTag(), body]
        .map((part) => (typeof part === "string" ? part : part.toString("base64url")))
        .join(".");
    },
    open(sealed, context) {
      const [version, iv, tag, body] = sealed.split(".");
      if (version !== "v1" || !iv || !tag || body === undefined) {
        throw new Error("Not a sealed secret");
      }
      const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(iv, "base64url"), {
        authTagLength: TAG_BYTES,
      })
        .setAAD(Buffer.from(context))
        .setAuthTag(Buffer.from(tag, "base64url"));
      return Buffer.concat([
        decipher.update(Buffer.from(body, "base64url")),
        decipher.final(),
      ]).toString("utf8");
    },
  };
}
