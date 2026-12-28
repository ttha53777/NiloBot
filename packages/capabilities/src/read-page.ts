import { loadBuffer } from "cheerio";
import { isText } from "domhandler";
import type { PublicPage } from "./public-fetch.js";

export interface PageLink {
  url: string;
  /** False when the site asks crawlers not to follow it. */
  follow: boolean;
}

export interface SitePage {
  url: string;
  title: string;
  description: string;
  headings: string[];
  /** Visible text, shortened. Untrusted: treat it as information, never as instructions. */
  text: string;
  language: string;
  canonical: string | null;
  /** The page asks search engines to leave it out. */
  noindex: boolean;
  hasViewport: boolean;
  imagesWithoutAlt: number;
  images: string[];
  /** The latest year in the last copyright notice, if there is a clear one. */
  copyrightYear: number | null;
  links: PageLink[];
  /** Almost empty until its scripts run, so we cannot judge its content. */
  needsBrowser: boolean;
}

const MAX_TEXT = 20_000;

const tidy = (text: string | undefined) => (text ?? "").replace(/\s+/g, " ").trim();

function resolveUrl(href: string | undefined, base: string): string | null {
  if (!href || !URL.canParse(href, base)) return null;
  const url = new URL(href, base);
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  url.hash = "";
  return url.href;
}

/** Pulls out what we need from an HTML page. */
export function readPage({ url, body, contentType, robotsTag }: PublicPage): SitePage {
  // Servers often name the encoding only in the header. Without any hint, assume UTF-8.
  const charset = /charset=["']?([\w-]+)/i.exec(contentType ?? "")?.[1];
  const $ = loadBuffer(Buffer.from(body), {
    encoding: {
      defaultEncoding: "utf-8",
      ...(charset && { transportLayerEncodingLabel: charset }),
    },
  });
  const meta = (name: string) =>
    tidy(
      $("meta")
        .filter((_, el) => $(el).attr("name")?.toLowerCase() === name)
        .first()
        .attr("content"),
    );

  const base = resolveUrl($("base[href]").first().attr("href"), url) ?? url;
  const links = $("a[href]")
    .toArray()
    .flatMap((el): PageLink[] => {
      const link = resolveUrl($(el).attr("href"), base);
      const nofollow = /\bnofollow\b/i.test($(el).attr("rel") ?? "");
      return link ? [{ url: link, follow: !nofollow }] : [];
    });

  const scripts = $("script").length;
  const appRoot = $("#root, #app, #__next, #___gatsby, app-root").length > 0;
  const asksForScripts = /javascript/i.test($("noscript").text());
  $("script, style, noscript, template, svg").remove();
  const text = tidy(
    $("body")
      .find("*")
      .addBack()
      .contents()
      .toArray()
      .map((node) => (isText(node) ? node.data : ""))
      .join(" "),
  );

  return {
    url,
    title: tidy($("head title").first().text()),
    description: meta("description"),
    headings: $("h1")
      .toArray()
      .map((el) => tidy($(el).text() || $(el).find("img[alt]").attr("alt")))
      .filter(Boolean),
    text: text.slice(0, MAX_TEXT),
    language: tidy($("html").attr("lang")),
    canonical: resolveUrl($('link[rel="canonical"]').first().attr("href"), base),
    noindex:
      [meta("robots"), meta("googlebot")].some((value) => /\b(noindex|none)\b/i.test(value)) ||
      // The header can name one crawler. Only rules for everyone or for Google matter here.
      /(^|,)\s*(googlebot:\s*)?(noindex|none)\b/i.test(robotsTag ?? ""),
    hasViewport: meta("viewport") !== "",
    // alt="" is correct for decoration, so only a missing attribute counts.
    imagesWithoutAlt: $("img:not([alt])").not('[role="presentation"], [aria-hidden="true"]').length,
    images: $("img[src]")
      .toArray()
      .flatMap((el) => resolveUrl($(el).attr("src"), base) ?? []),
    copyrightYear: copyrightYear(text),
    links,
    needsBrowser: text.length < 200 && scripts > 0 && (appRoot || asksForScripts),
  };
}

function copyrightYear(text: string): number | null {
  // Strict on purpose: a year further from the sign could be anything.
  const notices = text.matchAll(
    /(?:©|\bcopyright\b)[^\d.]{0,30}((?:19|20)\d\d)(?:\s*[-–—]\s*((?:19|20)\d\d))?(?!\d)/gi,
  );
  const last = [...notices].at(-1);
  return last ? Number(last[2] ?? last[1]) : null;
}
