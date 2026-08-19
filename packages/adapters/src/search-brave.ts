import { MAX_SEARCH_RESULTS } from "./agent-state.js";
import type { ParsedSearchHit } from "./search-ddg.js";

export function parseBraveJson(payload: unknown, limit = MAX_SEARCH_RESULTS): ParsedSearchHit[] {
  const root = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  const web = root.web && typeof root.web === "object" ? (root.web as Record<string, unknown>) : {};
  const rows = Array.isArray(web.results) ? web.results : Array.isArray(root.results) ? root.results : [];
  const results: ParsedSearchHit[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const item = row as Record<string, unknown>;
    const title = String(item.title ?? "").trim();
    const url = String(item.url ?? "").trim();
    const snippet = String(item.description ?? item.snippet ?? "").trim();
    if (!title || !url) continue;
    results.push({ title, url, snippet });
    if (results.length >= limit) break;
  }
  return results;
}

export function braveSearchUrl(query: string, count: number): string {
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(Math.min(Math.max(count, 1), MAX_SEARCH_RESULTS)));
  return url.toString();
}
