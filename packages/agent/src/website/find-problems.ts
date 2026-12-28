import type { BrokenLink, SiteCrawl, SitePage } from "@nilobot/capabilities";

export type Severity = "high" | "medium" | "low";

/** A problem that follows from a rule, not from an opinion. Written for the owner. */
export interface Finding {
  rule: string;
  severity: Severity;
  title: string;
  why: string;
  fix: string;
  /** The pages that show the problem. */
  evidence: string[];
}

const SEVERITIES: Severity[] = ["high", "medium", "low"];
const urls = (pages: SitePage[]) => pages.map((page) => page.url);
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Finds the clear problems on a site, most important first. */
export function findProblems(site: SiteCrawl, today = new Date()): Finding[] {
  const findings: Finding[] = [];
  const add = (finding: Finding) => {
    if (finding.evidence.length > 0) findings.push(finding);
  };
  const home = site.pages[0];

  if (site.hiddenFromGoogle || home?.noindex) {
    add({
      rule: "homepage-hidden",
      severity: "high",
      title: "Your homepage is hidden from Google",
      why: "The site tells search engines to stay away, so people searching for you may not find it.",
      fix: site.hiddenFromGoogle
        ? "Remove the rule in robots.txt that blocks search engines."
        : 'Remove the "noindex" setting from the homepage. It is often left on after a launch.',
      evidence: [site.siteUrl],
    });
  }

  if (site.siteUrl.startsWith("http:")) {
    add({
      rule: "not-secure",
      severity: "high",
      title: "Your website is not secure",
      why: 'Browsers show visitors a "Not secure" warning, and anything typed into a form can be read by others.',
      fix: "Turn on HTTPS. Most website hosts offer it for free.",
      evidence: [site.siteUrl],
    });
  } else if (!site.redirectsToHttps) {
    add({
      rule: "no-https-redirect",
      severity: "medium",
      title: "Visitors can still land on an insecure version of your site",
      why: "The old http address works without sending people to the secure one.",
      fix: "Redirect all http addresses to https. Your website host usually has a setting for this.",
      evidence: [site.siteUrl.replace(/^https:/, "http:")],
    });
  }

  const missing = site.broken.filter(
    ({ kind, status }) => kind === "page" && !isServerError(status),
  );
  const onHomepage = missing.some(({ linkedFrom }) => linkedFrom.includes(site.siteUrl));
  add({
    rule: "broken-links",
    severity: onHomepage ? "high" : "medium",
    title: `Your site links to ${count(missing.length, "page")} that ${missing.length === 1 ? "does" : "do"} not exist`,
    why: "Visitors who click end up on an error page, and many will leave.",
    fix: "Update or remove the links, or redirect the old addresses to the right pages.",
    evidence: missing.map(describeBroken),
  });
  const images = site.broken.filter(({ kind }) => kind === "image");
  add({
    rule: "broken-images",
    severity: images.some(({ linkedFrom }) => linkedFrom.includes(site.siteUrl))
      ? "high"
      : "medium",
    title: `${count(images.length, "image")} ${images.length === 1 ? "is" : "are"} missing`,
    why: "Visitors see an empty space or a broken picture, which makes the site look neglected.",
    fix: "Upload the images again, or remove them from the page.",
    evidence: images.map(describeBroken),
  });
  const elsewhere = site.broken.filter(({ kind }) => kind === "other-site");
  add({
    rule: "broken-outside-links",
    severity: "medium",
    title:
      elsewhere.length === 1
        ? "1 link to another website leads nowhere"
        : `${elsewhere.length} links to other websites lead nowhere`,
    why: "The other site is gone, or it moved or removed the page, so visitors who click see an error.",
    fix: "Point the links to the new address, or remove them.",
    evidence: elsewhere.map(describeBroken),
  });
  const failing = site.broken.filter(
    ({ kind, status }) => kind === "page" && isServerError(status),
  );
  add({
    rule: "failing-pages",
    severity: "high",
    title: `${count(failing.length, "page")} failed to load`,
    why: "The server returned an error twice in a row, so visitors probably cannot see it either.",
    fix: "Ask whoever runs your website to check these pages.",
    evidence: failing.map(({ url }) => url),
  });

  // Pages that need a browser look empty to us, so judging their content would be a guess.
  const readable = site.pages.filter((page) => !page.needsBrowser);
  add({
    rule: "not-mobile-ready",
    severity: "high",
    title: "Your site is not set up for phones",
    why: "Without this setting, phones show a tiny version of the desktop page.",
    fix: "Add a viewport setting to every page, or switch to a mobile-friendly theme.",
    evidence: urls(readable.filter((page) => !page.hasViewport)),
  });

  const hidden = readable.filter((page) => page.noindex && page !== home);
  add({
    rule: "pages-hidden",
    severity: "low",
    title: `${count(hidden.length, "page")} ${hidden.length === 1 ? "is" : "are"} hidden from Google`,
    why: "This is normal for pages like a thank-you page, but a mistake for anything customers should find.",
    fix: 'Check the list. Remove the "noindex" setting from any page that should appear in search.',
    evidence: urls(hidden),
  });

  // Search listings only matter for pages that can appear in them.
  const listed = readable.filter((page) => !page.noindex);
  const untitled = listed.filter((page) => !page.title);
  add({
    rule: "missing-title",
    severity: "high",
    title: `${count(untitled.length, "page")} ${untitled.length === 1 ? "has" : "have"} no title`,
    why: "The title is the headline people see in search results and browser tabs.",
    fix: "Give each page a short title that says what it offers.",
    evidence: urls(untitled),
  });

  const sameTitle = duplicates(listed);
  add({
    rule: "duplicate-titles",
    severity: "medium",
    title: `${count(sameTitle.length, "page")} share a title with another page`,
    why: "People and search engines cannot tell these pages apart in search results.",
    fix: "Give each page its own title. For events that repeat, add the date.",
    evidence: urls(sameTitle),
  });

  const undescribed = listed.filter((page) => !page.description);
  add({
    rule: "missing-description",
    severity: home && undescribed.includes(home) ? "medium" : "low",
    title: `${count(undescribed.length, "page")} ${undescribed.length === 1 ? "has" : "have"} no description for search results`,
    why: "Without one, Google picks its own text to show under your link.",
    fix: "Write one or two sentences for each page that give people a reason to click.",
    evidence: urls(undescribed),
  });

  const noHeading = readable.filter((page) => page.headings.length === 0);
  add({
    rule: "missing-heading",
    severity: "low",
    title: `${count(noHeading.length, "page")} ${noHeading.length === 1 ? "has" : "have"} no main heading`,
    why: "A main heading tells visitors, screen readers and search engines what the page is about.",
    fix: "Mark the most important line on each page as the main heading (H1).",
    evidence: urls(noHeading),
  });

  const noAlt = readable.filter((page) => page.imagesWithoutAlt > 0);
  const unlabeled = noAlt.reduce((total, page) => total + page.imagesWithoutAlt, 0);
  add({
    rule: "images-without-text",
    severity: "low",
    title: `${count(unlabeled, "image")} ${unlabeled === 1 ? "has" : "have"} no text description`,
    why: "People who use screen readers miss them, and Google cannot tell what they show.",
    fix: "Add a short description (alt text) to each image that carries meaning, and an empty one to decoration.",
    evidence: urls(noAlt),
  });

  add({
    rule: "missing-language",
    severity: "low",
    title: "Your site does not say what language it is in",
    why: "Browsers and screen readers use this to translate and pronounce the page correctly.",
    fix: "Set the language in your website settings or theme.",
    evidence: urls(readable.filter((page) => !page.language)),
  });

  // Allow January to pass before calling last year's notice old.
  const oldest = today.getUTCMonth() === 0 ? today.getUTCFullYear() - 1 : today.getUTCFullYear();
  if (home?.copyrightYear && home.copyrightYear < oldest) {
    add({
      rule: "old-copyright",
      severity: "low",
      title: `Your copyright notice still says ${home.copyrightYear}`,
      why: "It can make visitors wonder whether the site, or the business, is still active.",
      fix: "Update the year in the footer. Many themes can do this automatically.",
      evidence: [site.siteUrl],
    });
  }

  return findings.sort(
    (a, b) =>
      SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) ||
      Number(b.evidence.includes(site.siteUrl)) - Number(a.evidence.includes(site.siteUrl)) ||
      b.evidence.length - a.evidence.length,
  );
}

const isServerError = (status: number | null) => status !== null && status >= 500;
const describeBroken = ({ url, linkedFrom }: BrokenLink) =>
  linkedFrom[0] ? `${url} (on ${linkedFrom[0]})` : url;

function duplicates(pages: SitePage[]): SitePage[] {
  // A page whose canonical address is elsewhere is a known copy, so its title may repeat.
  const originals = pages.filter(
    (page) => page.title && (!page.canonical || samePage(page.canonical, page.url)),
  );
  const byTitle = Map.groupBy(originals, (page) => page.title.toLowerCase());
  return [...byTitle.values()].filter((group) => group.length > 1).flat();
}

const samePage = (a: string, b: string) => a.replace(/\/$/, "") === b.replace(/\/$/, "");
