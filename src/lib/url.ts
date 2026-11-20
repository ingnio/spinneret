/**
 * Label for a crawled page. Pages on the start site show just their path;
 * pages on another host (a subdomain) show the host as well, so the same path
 * on two hosts can be told apart.
 */
export function displayPath(url: string, seedUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return url;
  }

  let seedHost = '';
  try {
    seedHost = new URL(seedUrl).host.toLowerCase();
  } catch {
    // No usable start URL — fall back to the bare path
  }

  return seedHost && parsed.host.toLowerCase() !== seedHost ? `${parsed.host}${parsed.pathname}` : parsed.pathname;
}
