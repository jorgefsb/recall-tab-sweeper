const TRACKING_PARAMS = new Set([
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
  "utm_id",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "igshid",
]);

function isYouTubeHost(hostname: string): boolean {
  return (
    hostname === "youtu.be" ||
    hostname === "www.youtube.com" ||
    hostname === "youtube.com" ||
    hostname === "m.youtube.com" ||
    hostname === "music.youtube.com"
  );
}

function youtubeVideoId(url: URL): string | null {
  if (url.hostname === "youtu.be") {
    const id = url.pathname.match(/^\/([^/]+)$/)?.[1];
    return id || null;
  }
  if (url.pathname === "/watch") {
    return url.searchParams.get("v");
  }
  if (url.pathname.split("/").length !== 3) return null;
  if (url.pathname.startsWith("/shorts/")) {
    return url.pathname.split("/")[2] || null;
  }
  if (url.pathname.startsWith("/embed/")) {
    return url.pathname.split("/")[2] || null;
  }
  if (url.pathname.startsWith("/live/")) {
    return url.pathname.split("/")[2] || null;
  }
  return null;
}

export function canonicalizeUrl(raw: string): string {
  const url = new URL(raw);
  url.hostname = url.hostname.toLowerCase();
  if (
    (url.protocol === "http:" && url.port === "80") ||
    (url.protocol === "https:" && url.port === "443")
  ) {
    url.port = "";
  }
  if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
    url.pathname = url.pathname.slice(0, -1);
  }
  if (isYouTubeHost(url.hostname) && !url.port && !url.hash && !url.username && !url.password) {
    const id = youtubeVideoId(url);
    if (id && /^[a-zA-Z0-9_-]{11}$/.test(id)) {
      return `https://www.youtube.com/watch?v=${id}`;
    }
  }
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  return url.toString();
}

export function urlsEquivalent(a: string, b: string): boolean {
  try {
    return canonicalizeUrl(a) === canonicalizeUrl(b);
  } catch {
    return a === b;
  }
}

/**
 * Substring used with Recall's documented `source_url_contains` filter.
 * Max 500 characters per the official API.
 */
export function sourceUrlContainsNeedle(raw: string): string {
  try {
    const canonical = canonicalizeUrl(raw);
    const url = new URL(canonical);
    if (isYouTubeHost(url.hostname)) {
      const id = youtubeVideoId(url);
      if (id) return id.slice(0, 500);
    }
    let needle = url.host + (url.pathname === "/" ? "" : url.pathname);
    if (needle.length > 500) needle = needle.slice(0, 500);
    return needle.length > 0 ? needle : url.hostname;
  } catch {
    return raw.slice(0, 500);
  }
}
