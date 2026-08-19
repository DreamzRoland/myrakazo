import { isIP } from "node:net";
import { lookup } from "node:dns/promises";
import { MAX_FETCH_BYTES } from "./agent-state.js";

const BLOCKED_HOSTS = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google.com",
  "metadata",
]);

export type FetchUrlResult =
  | { url: string; text: string; truncated: boolean }
  | { error: string; url?: string };

export function assertPublicHttpUrl(raw: string): { url: URL } | { error: string; url: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { error: "invalid url", url: raw };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { error: "only http and https urls are allowed", url: raw };
  }
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname || BLOCKED_HOSTS.has(hostname) || hostname.endsWith(".localhost")) {
    return { error: "url is not allowed", url: raw };
  }
  if (hostname.endsWith(".internal") || hostname.includes("metadata")) {
    return { error: "url is not allowed", url: raw };
  }
  if (isIP(hostname) && isBlockedIp(hostname)) {
    return { error: "url is not allowed", url: raw };
  }
  return { url: parsed };
}

export async function resolvePublicHttpUrl(
  raw: string,
): Promise<{ url: URL } | { error: string; url: string }> {
  const checked = assertPublicHttpUrl(raw);
  if ("error" in checked) return checked;
  const hostname = checked.url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(hostname)) return checked;
  try {
    const resolved = await lookup(hostname, { all: true });
    if (resolved.some((entry) => isBlockedIp(entry.address))) {
      return { error: "url is not allowed", url: raw };
    }
  } catch {
    return { error: "url could not be resolved", url: raw };
  }
  return checked;
}

export function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchUrlPage(
  raw: string,
  options: { fetchImpl?: typeof fetch; fake?: boolean } = {},
): Promise<FetchUrlResult> {
  const checked =
    options.fake || options.fetchImpl ? assertPublicHttpUrl(raw) : await resolvePublicHttpUrl(raw);
  if ("error" in checked) return checked;
  if (options.fake) {
    return {
      url: checked.url.toString(),
      text: `Fixture document for ${checked.url.toString()}`,
      truncated: false,
    };
  }
  try {
    const response = await (options.fetchImpl ?? fetch)(checked.url, {
      redirect: "manual",
      headers: { "user-agent": "RakazoBot/1.0" },
    });
    if (response.status >= 300 && response.status < 400) {
      return { error: "redirects are not followed", url: raw };
    }
    if (response.status < 200 || response.status >= 300) {
      return { error: `HTTP ${response.status}`, url: raw };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    const truncated = buffer.byteLength > MAX_FETCH_BYTES;
    const slice = buffer.subarray(0, MAX_FETCH_BYTES).toString("utf8");
    const contentType = response.headers.get("content-type") ?? "";
    const text = contentType.includes("html") ? htmlToText(slice) : slice;
    return { url: checked.url.toString(), text, truncated };
  } catch (error) {
    return {
      error: error instanceof Error ? error.message : "fetch failed",
      url: raw,
    };
  }
}

export function createFetchUrl(env: Record<string, string | undefined> = process.env) {
  const fake = (env.SEARCH_PROVIDER ?? "").toLowerCase() === "fake";
  return (url: string) => fetchUrlPage(url, { fake });
}

function isBlockedIp(address: string): boolean {
  if (address === "::1" || address === "::" || address.toLowerCase() === "0:0:0:0:0:0:0:1") {
    return true;
  }
  const ipv4 = address.includes(":") ? ipv4FromMapped(address) : address;
  const parts = ipv4.split(".").map((part) => Number(part));
  if (parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b !== undefined && b >= 64 && b <= 127) return true;
  }
  const lower = address.toLowerCase();
  return lower.startsWith("fe80:") || lower.startsWith("fc") || lower.startsWith("fd");
}

function ipv4FromMapped(address: string): string {
  const match = address.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return match?.[1] ?? address;
}
