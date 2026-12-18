/* MoAnime API helper —— 与旧前端 api() 同语义：返回 {ok,data,error}，不抛异常。 */
export interface ApiResult<T = any> {
  ok: boolean;
  data?: T;
  error?: string;
  [key: string]: unknown;
}

export async function api<T = any>(path: string, method = 'GET', payload?: unknown): Promise<ApiResult<T>> {
  try {
    const init: RequestInit = { method, headers: {} };
    if (payload !== undefined && method !== 'GET' && method !== 'HEAD') {
      (init.headers as Record<string, string>)['Content-Type'] = 'application/json';
      init.body = JSON.stringify(payload);
    }
    const res = await fetch(path, init);
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* not json */ }
    if (!json || typeof json !== 'object') {
      return { ok: false, error: 'HTTP ' + res.status + ' ' + res.statusText };
    }
    if (json.ok === undefined) json.ok = res.ok;
    return json as ApiResult<T>;
  } catch (err: any) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export function mediaStreamUrl(path: string): string {
  return '/api/media/stream?path=' + encodeURIComponent(path);
}

export function errText(res: ApiResult | null | undefined, fallback = '操作失败'): string {
  return (res && res.error) || fallback;
}

export function coverSrc(url?: string | null): string {
  return url ? '/api/cover?u=' + encodeURIComponent(url) : '';
}
