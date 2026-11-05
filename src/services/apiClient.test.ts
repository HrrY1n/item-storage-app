import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Capacitor, CapacitorHttp } from '@capacitor/core'
import { apiFetch, apiOrigin } from './apiClient'

vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: vi.fn(() => 'web') },
  CapacitorHttp: { request: vi.fn() },
}))

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs() })

describe('iOS API transport', () => {
  beforeEach(() => vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('ios'))

  it('uses the documented Worker, sends the JSON body, and refuses redirects', async () => {
    const request = vi.spyOn(CapacitorHttp, 'request').mockResolvedValue({
      status: 200, data: { protocolVersion: 2 }, headers: {}, url: 'https://item-storage-app.ciosg716.workers.dev/api/sync/bootstrap',
    })
    const response = await apiFetch(`${apiOrigin()}/api/sync/bootstrap`, { method: 'POST', headers: {}, body: '{"keyId":"test"}' })
    expect(await response.json()).toEqual({ protocolVersion: 2 })
    expect(request).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://item-storage-app.ciosg716.workers.dev/api/sync/bootstrap',
      data: '{"keyId":"test"}', disableRedirects: true,
      headers: expect.objectContaining({ 'content-type': 'application/json' }),
    }))
  })

  it('rejects other origins and paths before sending credentials', async () => {
    const request = vi.spyOn(CapacitorHttp, 'request')
    await expect(apiFetch('https://example.com/api/sync/status', { headers: { Authorization: 'Bearer secret' } })).rejects.toThrow()
    await expect(apiFetch(`${apiOrigin()}/not-api`, {})).rejects.toThrow()
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects insecure or non-root configured service addresses', () => {
    for (const value of ['http://example.com', 'https://example.com/path', 'https://user@example.com']) {
      vi.stubEnv('VITE_IOS_API_ORIGIN', value)
      expect(() => apiOrigin()).toThrow()
    }
  })

  it('reports cancellation promptly and does not start already-aborted requests', async () => {
    let resolveRequest!: (value: Awaited<ReturnType<typeof CapacitorHttp.request>>) => void
    const request = vi.spyOn(CapacitorHttp, 'request').mockImplementation(() => new Promise(resolve => { resolveRequest = resolve }))
    const controller = new AbortController()
    const pending = apiFetch(`${apiOrigin()}/api/sync/status`, { signal: controller.signal })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    resolveRequest({ status: 200, data: {}, headers: {}, url: '' })
    await expect(apiFetch(`${apiOrigin()}/api/sync/status`, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
    expect(request).toHaveBeenCalledTimes(1)
  })
})

it('keeps ordinary browser API calls on browser fetch', async () => {
  vi.spyOn(Capacitor, 'getPlatform').mockReturnValue('web')
  const fetcher = vi.fn().mockResolvedValue(new Response('{}'))
  vi.stubGlobal('fetch', fetcher)
  await apiFetch('/api/ai/recognize', { method: 'POST' })
  expect(fetcher).toHaveBeenCalledWith('/api/ai/recognize', { method: 'POST' })
})
