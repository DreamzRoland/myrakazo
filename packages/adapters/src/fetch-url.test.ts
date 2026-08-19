import { describe, expect, it } from "vitest";
import { assertPublicHttpUrl, fetchUrlPage, htmlToText } from "./fetch-url.js";

describe("fetch_url SSRF", () => {
  it("rejects localhost, RFC1918, file, and metadata urls", () => {
    expect(assertPublicHttpUrl("http://127.0.0.1")).toMatchObject({ error: expect.any(String) });
    expect(assertPublicHttpUrl("http://10.0.0.1")).toMatchObject({ error: expect.any(String) });
    expect(assertPublicHttpUrl("http://192.168.1.9/x")).toMatchObject({ error: expect.any(String) });
    expect(assertPublicHttpUrl("http://169.254.169.254/latest")).toMatchObject({
      error: expect.any(String),
    });
    expect(assertPublicHttpUrl("file:///etc/passwd")).toMatchObject({ error: expect.any(String) });
    expect(assertPublicHttpUrl("http://localhost/admin")).toMatchObject({ error: expect.any(String) });
  });

  it("allows public http(s) and returns fake text without a network call", async () => {
    expect(assertPublicHttpUrl("https://example.com/result")).toMatchObject({
      url: expect.any(URL),
    });
    const page = await fetchUrlPage("https://example.com/result", { fake: true });
    expect(page).toMatchObject({ text: expect.stringContaining("example.com/result") });
  });

  it("strips html and does not throw on non-2xx", async () => {
    expect(htmlToText("<html><script>x</script><p>Hi &amp; there</p></html>")).toBe("Hi & there");
    const page = await fetchUrlPage("https://example.com/missing", {
      fetchImpl: (async () => new Response("nope", { status: 404 })) as typeof fetch,
    });
    expect(page).toMatchObject({ error: "HTTP 404" });
  });
});
