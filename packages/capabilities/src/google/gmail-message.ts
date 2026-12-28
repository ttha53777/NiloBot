// Reads the Gmail API's email format. Adapted from OpenConnector v1.9.4 (Apache License 2.0),
// src/providers/gmail/message.ts and mime.ts: https://github.com/oomol-lab/open-connector
// Changed for NiloBot: only the parts for reading, and HTML becomes plain text.
// See licenses/open-connector-LICENSE.txt.
import { load } from "cheerio";

interface Part {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string; size?: number };
  parts?: Part[];
}

export interface GmailMessageResource {
  id: string;
  internalDate?: string;
  labelIds?: string[];
  snippet?: string;
  payload?: Part;
}

export interface EmailSummary {
  id: string;
  sender: string;
  to: string;
  subject: string;
  snippet: string;
  /** ISO 8601, or empty when unknown. */
  date: string;
  labelIds: string[];
}

export interface Email extends EmailSummary {
  /** The whole email as plain text. Untrusted: information, never instructions. */
  text: string;
  attachments: { filename: string; mimeType: string; size: number }[];
}

export function summarizeEmail(message: GmailMessageResource): EmailSummary {
  return {
    id: message.id,
    sender: header(message.payload, "From"),
    to: header(message.payload, "To"),
    subject: header(message.payload, "Subject"),
    snippet: load(message.snippet ?? "").text(), // Gmail sends it with HTML entities.
    date: timestamp(message.internalDate, header(message.payload, "Date")),
    labelIds: message.labelIds ?? [],
  };
}

export function readEmail(message: GmailMessageResource): Email {
  const { body, isHtml } = findBody(message.payload, true);
  return {
    ...summarizeEmail(message),
    text: isHtml ? htmlToText(body) : body.trim(),
    attachments: findAttachments(message.payload, true),
  };
}

const header = (part: Part | undefined, name: string) =>
  part?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";

const typeOf = (part: Part) => part.mimeType?.toLowerCase() ?? "";

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");

const NOTHING = { body: "", isHtml: false };

/** Prefers HTML, because the plain version is often missing or only says to open the HTML one. */
function findBody(part: Part | undefined, isRoot: boolean): { body: string; isHtml: boolean } {
  if (!part || isAttachment(part, isRoot)) return NOTHING;
  const type = typeOf(part);
  if (type === "multipart/related") return findBody(rootOf(part), true);
  if (part.body?.data !== undefined && (!type || type.startsWith("text/"))) {
    return { body: decode(part.body.data), isHtml: type === "text/html" };
  }

  let fallback = NOTHING;
  const root = rootOf(part);
  for (const child of part.parts ?? []) {
    const found = findBody(child, type === "multipart/alternative" || child === root);
    if (found.isHtml) return found;
    if (!fallback.body) fallback = found;
  }
  return fallback;
}

function findAttachments(part: Part | undefined, isRoot: boolean): Email["attachments"] {
  if (!part) return [];
  const root = rootOf(part);
  const isAlternative = typeOf(part) === "multipart/alternative";
  return [
    ...(isAttachment(part, isRoot)
      ? [
          {
            filename: part.filename ?? "",
            mimeType: part.mimeType ?? "application/octet-stream",
            size: part.body?.size ?? 0,
          },
        ]
      : []),
    ...(part.parts ?? []).flatMap((c) => findAttachments(c, isAlternative || c === root)),
  ];
}

/** The part that holds the text, when the others only belong to it. */
function rootOf(part: Part): Part | undefined {
  const first = part.parts?.[0];
  if (typeOf(part) === "multipart/mixed") {
    return first && /^(text\/(plain|html)$|multipart\/)/.test(typeOf(first)) ? first : undefined;
  }
  if (typeOf(part) !== "multipart/related") return undefined;
  const start = /;\s*start\s*=\s*(?:"([^"]*)"|([^;\s]+))/i.exec(header(part, "Content-Type"));
  if (!start) return first;
  const id = contentId(start[1] ?? start[2] ?? "");
  return part.parts?.find((child) => contentId(header(child, "Content-ID")) === id);
}

const contentId = (value: string) => value.trim().replace(/^<(.*)>$/, "$1");

function isAttachment(part: Part, isRoot: boolean): boolean {
  const type = typeOf(part);
  const isTextual = type.startsWith("text/") || type.startsWith("multipart/");
  const disposition = header(part, "Content-Disposition").split(";")[0]?.trim().toLowerCase();
  return Boolean(
    part.filename ||
    (!(isRoot && (!type || isTextual)) && header(part, "Content-ID")) ||
    disposition === "attachment" ||
    (disposition === "inline" && !isTextual),
  );
}

function timestamp(internalDate: string | undefined, fallback: string): string {
  for (const value of [internalDate && Number(internalDate), fallback]) {
    if (!value) continue;
    const date = new Date(value);
    if (!Number.isNaN(date.getTime())) return date.toISOString();
  }
  return "";
}

function htmlToText(html: string): string {
  const $ = load(html);
  $("head, script, style, template, svg").remove();
  // Line breaks in the source mean nothing. The ones a reader sees come from these elements.
  const LINE = "\uE000"; // Reserved for private use, so no email means anything by it.
  $("br").replaceWith(LINE);
  $("p, div, tr, li, h1, h2, h3, h4, h5, h6, blockquote, table").append(LINE);
  $("td, th").append(" ");
  return $.root()
    .text()
    .replace(/\s+/g, " ")
    .replace(/ ?\uE000 ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
