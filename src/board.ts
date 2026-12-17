import type { FetchLike } from "./warden.js";

export interface CachedPage {
  status: number;
  body: string;
  url: string;
}

/** One read of a URL or a search is enough for the whole hive. */
export interface HiveBoard {
  pages: Record<string, CachedPage>;
  searches: Record<string, string>;
  hits: number;
}

export function emptyBoard(): HiveBoard {
  return { pages: {}, searches: {}, hits: 0 };
}

export function cachingFetch(board: HiveBoard, inner: FetchLike): FetchLike {
  return async (url, init) => {
    const cached = board.pages[url];
    if (cached) {
      board.hits += 1;
      return {
        ok: cached.status >= 200 && cached.status < 300,
        status: cached.status,
        url: cached.url,
        text: async () => cached.body,
      };
    }
    const res = await inner(url, init);
    const body = (await res.text()).slice(0, 8000);
    board.pages[url] = { status: res.status, body, url: res.url || url };
    return { ok: res.ok, status: res.status, url: res.url || url, text: async () => body };
  };
}
