/** fetch có timeout cứng (AbortController). Dùng cho mọi nguồn dữ liệu bên ngoài của agent. */
export async function fetchWithTimeout(url: string, init: RequestInit, ms: number, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  try {
    return await fetchImpl(url, { ...init, signal: ac.signal });
  } finally {
    clearTimeout(timer);
  }
}

export class ExternalError extends Error {
  constructor(
    readonly source: string,
    message: string,
  ) {
    super(`${source}: ${message}`);
  }
}
