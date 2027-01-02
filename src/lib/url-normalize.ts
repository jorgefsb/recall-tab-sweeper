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
  "si",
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
    const id = url.pathname.split("/").filter(Boolean)[0];
    return id || null;
  }
  if (url.pathname.startsWith("/watch")) {
    return url.searchParams.get("v");
  }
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
  const hash = url.hash;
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
  if (isYouTubeHost(url.hostname)) {
    const id = youtubeVideoId(url);
    if (id) {
      return `https://www.youtube.com/watch?v=${id}${hash}`;
    }
  }
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAMS.has(key.toLowerCase())) {
      url.searchParams.delete(key);
    }
  }
  url.hash = hash;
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
    url.hash = "";
    if (isYouTubeHost(url.hostname)) {
      const id = url.searchParams.get("v");
      if (id) return `watch?v=${id}`;
    }
    let needle = `${url.hostname}${url.pathname}`;
    if (url.search) needle += url.search;
    if (needle.length > 500) needle = needle.slice(0, 500);
    return needle.length > 0 ? needle : url.hostname;
  } catch {
    return raw.slice(0, 500);
  }
}
