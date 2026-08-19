import { MAX_SEARCH_RESULTS } from "./agent-state.js";

export type ParsedSearchHit = { title: string; url: string; snippet: string };

export function parseDuckDuckGoHtml(html: string, limit = MAX_SEARCH_RESULTS): ParsedSearchHit[] {
  const results: ParsedSearchHit[] = [];
  const resultBlocks = html.split(/class="[^"]*result(?:__body)?[^"]*"/i);
  const linkRe =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div|span)>/i;

  let match: RegExpExecArray | null;
  while ((match = linkRe.exec(html)) && results.length < limit) {
    const url = unwrapDdgUrl(decodeHtml(match[1] ?? ""));
    const title = stripTags(decodeHtml(match[2] ?? "")).trim();
    if (!url || !title) continue;
    const window = html.slice(match.index, match.index + 1200);
    const snippetMatch = snippetRe.exec(window);
    const snippet = stripTags(decodeHtml(snippetMatch?.[1] ?? "")).trim();
    results.push({ title, url, snippet });
  }

  if (results.length === 0) {
    for (const block of resultBlocks) {
      const href = /href="(https?:\/\/[^"]+)"/i.exec(block)?.[1];
      const title = stripTags(decodeHtml(/<a[^>]*>([\s\S]*?)<\/a>/i.exec(block)?.[1] ?? "")).trim();
      const snippet = stripTags(
        decodeHtml(/class="[^"]*snippet[^"]*"[^>]*>([\s\S]*?)</i.exec(block)?.[1] ?? ""),
      ).trim();
      if (href && title) results.push({ title, url: unwrapDdgUrl(href), snippet });
      if (results.length >= limit) break;
    }
  }

  return results.slice(0, limit);
}

export function duckDuckGoSearchUrl(query: string): string {
  const url = new URL("https://html.duckduckgo.com/html/");
  url.searchParams.set("q", query);
  return url.toString();
}

function unwrapDdgUrl(href: string): string {
  try {
    const url = new URL(href, "https://html.duckduckgo.com/");
    const uddg = url.searchParams.get("uddg");
    return uddg ? decodeURIComponent(uddg) : url.toString();
  } catch {
    return href;
  }
}

function stripTags(value: string): string {
  return value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}
