import { MAX_SEARCH_RESULTS } from "./agent-state.js";
import { duckDuckGoSearchUrl, parseDuckDuckGoHtml } from "./search-ddg.js";
import { braveSearchUrl, parseBraveJson } from "./search-brave.js";

export type SearchResult = { title: string; url: string; snippet: string };

export interface SearchProvider {
  search(query: string, count?: number): Promise<{ results: SearchResult[] }>;
}

export class FakeSearchProvider implements SearchProvider {
  constructor(private readonly results?: SearchResult[]) {}

  async search(query: string, count = MAX_SEARCH_RESULTS) {
    const rows =
      this.results ??
      [
        {
          title: `Result for ${query}`,
          url: "https://example.com/result",
          snippet: `Fixture snippet about ${query}`,
        },
      ];
    return { results: rows.slice(0, Math.min(Math.max(count, 1), MAX_SEARCH_RESULTS)) };
  }
}

export class DuckDuckGoSearchProvider implements SearchProvider {
  constructor(private readonly fetchImpl: typeof fetch = fetch) {}

  async search(query: string, count = MAX_SEARCH_RESULTS) {
    const response = await this.fetchImpl(duckDuckGoSearchUrl(query), {
      headers: { "user-agent": "RakazoBot/1.0" },
    });
    const html = await response.text();
    return { results: parseDuckDuckGoHtml(html, Math.min(Math.max(count, 1), MAX_SEARCH_RESULTS)) };
  }
}

export class BraveSearchProvider implements SearchProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async search(query: string, count = MAX_SEARCH_RESULTS) {
    const limited = Math.min(Math.max(count, 1), MAX_SEARCH_RESULTS);
    const response = await this.fetchImpl(braveSearchUrl(query, limited), {
      headers: {
        accept: "application/json",
        "X-Subscription-Token": this.apiKey,
      },
    });
    const payload = (await response.json()) as unknown;
    return { results: parseBraveJson(payload, limited) };
  }
}

export function createSearchProvider(
  env: Record<string, string | undefined> = process.env,
): SearchProvider {
  const mode = (env.SEARCH_PROVIDER ?? "auto").toLowerCase();
  if (mode === "fake") return new FakeSearchProvider();
  if (mode === "brave" || (mode === "auto" && env.BRAVE_SEARCH_API_KEY)) {
    if (!env.BRAVE_SEARCH_API_KEY) return new DuckDuckGoSearchProvider();
    return new BraveSearchProvider(env.BRAVE_SEARCH_API_KEY);
  }
  if (mode === "ddg" || mode === "duckduckgo") return new DuckDuckGoSearchProvider();
  return new DuckDuckGoSearchProvider();
}
