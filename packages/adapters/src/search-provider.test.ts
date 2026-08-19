import { describe, expect, it } from "vitest";
import { parseBraveJson } from "./search-brave.js";
import { parseDuckDuckGoHtml } from "./search-ddg.js";
import { createSearchProvider, FakeSearchProvider } from "./search-provider.js";

const DDG_HTML = `
<html><body>
  <div class="result">
    <a class="result__a" href="https://example.com/alpha">Alpha Title</a>
    <a class="result__snippet">Alpha snippet about widgets.</a>
  </div>
  <div class="result">
    <a class="result__a" href="https://duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fbeta">Beta Title</a>
    <a class="result__snippet">Beta snippet.</a>
  </div>
</body></html>
`;

describe("search providers", () => {
  it("parses DuckDuckGo HTML fixtures without hitting the network", () => {
    const results = parseDuckDuckGoHtml(DDG_HTML, 8);
    expect(results).toEqual([
      { title: "Alpha Title", url: "https://example.com/alpha", snippet: "Alpha snippet about widgets." },
      { title: "Beta Title", url: "https://example.com/beta", snippet: "Beta snippet." },
    ]);
  });

  it("parses Brave JSON fixtures without hitting the network", () => {
    const results = parseBraveJson({
      web: {
        results: [
          { title: "Brave One", url: "https://example.com/one", description: "First" },
          { title: "Brave Two", url: "https://example.com/two", snippet: "Second" },
        ],
      },
    });
    expect(results[0]).toMatchObject({ title: "Brave One", url: "https://example.com/one", snippet: "First" });
    expect(results).toHaveLength(2);
  });

  it("selects fake, Brave, and DDG from env", () => {
    expect(createSearchProvider({ SEARCH_PROVIDER: "fake" })).toBeInstanceOf(FakeSearchProvider);
    expect(createSearchProvider({ SEARCH_PROVIDER: "auto", BRAVE_SEARCH_API_KEY: "k" }).constructor.name).toBe(
      "BraveSearchProvider",
    );
    expect(createSearchProvider({ SEARCH_PROVIDER: "auto" }).constructor.name).toBe(
      "DuckDuckGoSearchProvider",
    );
  });
});
