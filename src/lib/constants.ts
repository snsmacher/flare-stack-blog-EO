/** The last page number an address or an API input may name. */
export const MAX_PAGE_NUMBER = 1_000_000;

/** The longest search text the Admin's lists and their API inputs take. */
export const SEARCH_TEXT_MAX_LENGTH = 200;

/**
 * Cache headers.
 *
 * Two audiences read these: the browser (private cache) and the edge (shared
 * cache). `max-age=0` keeps browsers revalidating so a reader never sits on a
 * stale page, while `s-maxage` is what the edge honours.
 *
 * EdgeOne ignores `CDN-Cache-Control` — that header is Cloudflare's, and it is
 * kept only so a move back stays declarative. The edge reads `s-maxage` from
 * `Cache-Control` itself, so both carry the same window. Without it every
 * request reached the cloud function and cost a database round trip.
 *
 * `must-revalidate` is deliberately absent: it forbids serving a stale copy,
 * which would cancel `stale-while-revalidate`. With SWR an expired entry is
 * served immediately while the edge refreshes it behind the reader's back, so
 * the first view after expiry is still fast.
 *
 * The SWR window is short (60s) on purpose. With no working purge channel,
 * every second of SWR is a second a published edit can stay invisible. A
 * production check on 2026-12-13 measured `Age: 1075` with
 * `EO-Cache-Status: Cache Hit` — 15 minutes of TTL plus nearly 3 more minutes
 * of stale HTML still being served. Sixty seconds caps the worst case at
 * "TTL + one revalidation"; the only price is that the first view after
 * expiry waits for the origin instead of getting the old copy instantly.
 *
 * The 15-minute window (was 1 hour) is deliberate: the edge purge is
 * confirmed unavailable on EdgeOne Makers — `purgeWorkersCache` has no
 * Workers RPC to call through, and `CreatePurgeTask` rejects Makers domains
 * with `InvalidParameter.DomainNotFound` (the domain CNAMEs to
 * `pages.dnsoe5.com`, which is the Makers edge, not an EdgeOne CDN zone) — so
 * the TTL is the only thing that bounds how stale a published page can look.
 * Fifteen minutes keeps a publish visible reasonably fast without going back
 * to the 60-second window that revalidated on nearly every sparse visit.
 */
export const CACHE_CONTROL = {
  public: {
    "Cache-Control": "public, max-age=0, s-maxage=900, stale-while-revalidate=60",
    "CDN-Cache-Control": "public, max-age=900, stale-while-revalidate=60",
  },
  // Public HTML and site documents. A published edit has to show up on its
  // own, so the window is the price of immediacy — and at 60s the edge was
  // revalidating on nearly every request, because a blog's traffic is sparse
  // enough that most gaps between visits exceed a minute. Fifteen minutes
  // still cuts cloud-function invocations sharply versus a minute, and with
  // no working edge purge it is the bound on how stale a publish can look.
  html: {
    "Cache-Control": "public, max-age=0, s-maxage=900, stale-while-revalidate=60",
    "CDN-Cache-Control": "public, max-age=900, stale-while-revalidate=60",
  },
  swr: {
    "Cache-Control": "public, max-age=0, s-maxage=1, stale-while-revalidate=604800",
    "CDN-Cache-Control": "public, s-maxage=1, stale-while-revalidate=604800",
  },
  // Media keeps its address when its file is replaced, so browsers revalidate
  // every time; the edge keeps a copy for a day.
  media: {
    "Cache-Control": "public, max-age=0, s-maxage=86400",
    "CDN-Cache-Control": "public, max-age=86400",
  },
  immutable: {
    "Cache-Control": "public, max-age=31536000, immutable",
    "CDN-Cache-Control": "public, max-age=31536000, immutable",
  },
  forbidden: {
    "Cache-Control": "public, max-age=0, s-maxage=3600",
    "CDN-Cache-Control": "public, s-maxage=3600",
  },
  notFound: {
    "Cache-Control": "public, max-age=0, s-maxage=10",
    "CDN-Cache-Control": "public, s-maxage=10",
  },
  serverError: {
    "Cache-Control": "public, max-age=0, s-maxage=10",
    "CDN-Cache-Control": "public, s-maxage=10",
  },
  private: {
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    "CDN-Cache-Control": "private, no-store",
  },
} as const;

export const ADMIN_ITEMS_PER_PAGE = 12;
