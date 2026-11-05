import { Capacitor, CapacitorHttp } from '@capacitor/core'

// This is the existing production origin recorded in docs/ai-recognition.md.
// A different deployment can be selected at build time, never by a pairing code.
const DEFAULT_IOS_API_ORIGIN = 'https://item-storage-app.ciosg716.workers.dev'

export function isIosApp(): boolean {
  return Capacitor.getPlatform() === 'ios'
}

export function apiOrigin(): string {
  if (!isIosApp()) return typeof location === 'undefined' ? '' : location.origin
  const configured = import.meta.env.VITE_IOS_API_ORIGIN || DEFAULT_IOS_API_ORIGIN
  const url = new URL(configured)
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('iOS 同步服务地址必须是 HTTPS 根地址')
  }
  return url.origin
}

/**
 * WKWebView is served from capacitor://localhost, so production's same-origin
 * Worker cannot be reached with ordinary browser fetch. Only iOS API calls use
 * Capacitor's native HTTP bridge; ordinary browser builds keep using fetch.
 * Redirects are disabled to avoid forwarding credentials to another origin.
 */
export async function apiFetch(url: string, init: RequestInit): Promise<Response> {
  if (!isIosApp()) return fetch(url, init)
  const target = new URL(url, apiOrigin())
  if (target.origin !== apiOrigin() || !target.pathname.startsWith('/api/')) {
    throw new TypeError('API 地址不在配置的服务范围内')
  }
  if (init.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (init.body != null && typeof init.body !== 'string') throw new TypeError('不支持的 API 请求内容')

  const headers = new Headers(init.headers)
  // The bootstrap request has a JSON string body but no explicit headers.
  if (typeof init.body === 'string' && !headers.has('content-type')) headers.set('Content-Type', 'application/json')
  const timeout = target.pathname.startsWith('/api/sync/') ? 15_000 : 60_000
  const nativeRequest = CapacitorHttp.request({
    url: target.href,
    method: init.method ?? 'GET',
    headers: Object.fromEntries(headers.entries()),
    ...(typeof init.body === 'string' ? { data: init.body } : {}),
    connectTimeout: timeout,
    readTimeout: timeout,
    disableRedirects: true,
    responseType: 'text',
  })
  const signal = init.signal
  const result = signal
    ? await new Promise<Awaited<typeof nativeRequest>>((resolve, reject) => {
        const abort = () => reject(new DOMException('Aborted', 'AbortError'))
        signal.addEventListener('abort', abort, { once: true })
        nativeRequest.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
        if (signal.aborted) abort()
      })
    : await nativeRequest
  const body = typeof result.data === 'string' ? result.data : JSON.stringify(result.data ?? '')
  return new Response([204, 205, 304].includes(result.status) ? null : body, { status: result.status })
}
