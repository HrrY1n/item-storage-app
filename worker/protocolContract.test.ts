import { describe, expect, it, vi } from 'vitest'
import worker from './index'
import { createSqliteD1 } from './sqliteD1.testHarness'
import { CURRENT_SYNC_PROTOCOL_VERSION as SYNC_PROTOCOL_VERSION } from '../src/domain/syncWire'

const BASE = 'https://sync.example.test'
const SECRET = 's'.repeat(40)

type TestResponse = { status: number; text(): Promise<string> }

function request(path: string, method: string, body?: unknown, secret?: string): Request {
  const headers = new Map<string, string>()
  if (body !== undefined) headers.set('content-type', 'application/json')
  if (secret !== undefined) headers.set('authorization', `Bearer ${secret}`)
  return {
    url: `${BASE}${path}`,
    method,
    headers: { get: (name: string) => headers.get(name.toLowerCase()) ?? null },
    json: async () => body,
  } as unknown as Request
}

async function call(
  db: ReturnType<typeof createSqliteD1>['db'],
  path: string,
  method: string,
  body?: unknown,
  secret?: string,
): Promise<{ status: number; payload: unknown }> {
  const response = (await worker.fetch(request(path, method, body, secret), { SYNC_DB: db } as never)) as unknown as TestResponse
  return { status: response.status, payload: JSON.parse(await response.text()) }
}

describe('Worker ↔ client v3 protocol contract', () => {
  const endpoints = [
    ['/api/sync/bootstrap', 'POST'],
    ['/api/sync/status', 'GET'],
    ['/api/sync/push', 'POST'],
    ['/api/sync/pull', 'GET'],
  ]

  it.each(endpoints)('%s returns 503 without a database binding', async (path, method) => {
    const response = (await worker.fetch(request(path, method), {} as never)) as unknown as TestResponse
    expect(response.status).toBe(503)
    expect(JSON.parse(await response.text())).toEqual({ error: 'sync-unavailable' })
  })

  it.each(endpoints)('%s never accesses D1 when preview sync is disabled', async (path, method) => {
    const prepare = vi.fn(() => { throw new Error('preview must not access D1') })
    const response = (await worker.fetch(request(path, method, { secret: SECRET }, SECRET), {
      SYNC_DISABLED: 'true',
      SYNC_DB: { prepare },
    } as never)) as unknown as TestResponse
    expect(response.status).toBe(503)
    expect(JSON.parse(await response.text())).toEqual({ error: 'sync-unavailable' })
    expect(prepare).not.toHaveBeenCalled()
  })

  it('keeps non-API requests outside the sync handler without D1', async () => {
    const response = await worker.fetch(request('/icons/items/ram.webp', 'GET'), {} as never)
    expect(response.status).toBe(404)
  })

  it('bootstrap → push → pull passes through real SQLite and preserves queue ids', async () => {
    const d1 = createSqliteD1()
    const bootstrap = await call(d1.db, '/api/sync/bootstrap', 'POST', { protocolVersion: 3, secret: SECRET, keyId: 'key-a' })
    expect(bootstrap).toEqual({
      status: 200,
      payload: { protocolVersion: SYNC_PROTOCOL_VERSION, ok: true, keyId: 'key-a' },
    })

    const status = await call(d1.db, '/api/sync/status?protocolVersion=3', 'GET', undefined, SECRET)
    expect(status.payload).toMatchObject({ protocolVersion: SYNC_PROTOCOL_VERSION, recordCount: 0, currentRevision: 0 })

    const push = await call(
      d1.db,
      '/api/sync/push',
      'POST',
      {
        protocolVersion: SYNC_PROTOCOL_VERSION,
        deviceId: 'device-a',
        changes: [
          {
            queueId: 'queue-item-1',
            entity: 'item',
            entityId: 'item-1',
            payload: { name: '键盘', quantity: 3, wishRating: 4, photoAssetIds: ['photo-1'], categoryId: 'c1', iconAssetId: 'preset-other', createdAt: 't', updatedAt: 't' },
            deletedAt: null,
            clientUpdatedAt: '2026-10-09T00:00:00.000Z',
            baseRevision: 0,
          },
        ],
      },
      SECRET,
    )
    expect(push.status).toBe(200)
    expect(push.payload).toMatchObject({
      protocolVersion: SYNC_PROTOCOL_VERSION,
      accepted: 1,
      acceptedQueueIds: ['queue-item-1'],
    })

    const invalid = await call(d1.db, '/api/sync/push', 'POST', {
      protocolVersion: SYNC_PROTOCOL_VERSION, deviceId: 'device-a',
      changes: [{ queueId: 'bad', entity: 'item', entityId: 'item-1', deletedAt: null,
        clientUpdatedAt: 't', baseRevision: 1, payload: { quantity: 0 } }],
    }, SECRET)
    expect(invalid.status).toBe(400)

    const pull = await call(d1.db, `/api/sync/pull?protocolVersion=${SYNC_PROTOCOL_VERSION}&after=0&limit=100`, 'GET', undefined, SECRET)
    expect(pull.status).toBe(200)
    expect(pull.payload).toMatchObject({ protocolVersion: SYNC_PROTOCOL_VERSION, nextRevision: 1, hasMore: false })
    expect(pull.payload).toMatchObject({ changes: [{ entity: 'item', entityId: 'item-1', revision: 1, payload: { quantity: 3, wishRating: 4, photoAssetIds: ['photo-1'] } }] })
  })

  it('rejects an unversioned push', async () => {
    const d1 = createSqliteD1()
    expect((await call(d1.db, '/api/sync/bootstrap', 'POST', { secret: SECRET, keyId: 'key-a' })).status).toBe(200)

    const response = await call(d1.db, '/api/sync/push', 'POST', { deviceId: 'old-client', changes: [] }, SECRET)
    expect(response).toEqual({ status: 426, payload: { error: 'protocol-version-required' } })
  })

  it('preserves projected sources on legacy edits and honours explicit changes', async () => {
    const { db } = createSqliteD1()
    await call(db, '/api/sync/bootstrap', 'POST', { secret: SECRET }, undefined)
    const push = (payload: Record<string, unknown>, protocolVersion = 3, preserveMissingInventory = false) =>
      call(db, '/api/sync/push', 'POST', { protocolVersion, preserveMissingInventory, deviceId: 'fixture',
        changes: [{ queueId: 'queue', entity: 'item', entityId: 'item', clientUpdatedAt: 't', baseRevision: 0,
          deletedAt: null, payload: { name: '键盘', ...payload } }],
      }, SECRET)
    const read = async (protocolVersion = 3) => {
      const page = await call(db, '/api/sync/pull?protocolVersion=' + protocolVersion, 'GET', undefined, SECRET)
      return (page.payload as { changes: { payload: unknown }[] }).changes[0].payload
    }
    const detailed = { purchasePlatform: 'other', purchasePlatformDetail: 'xianyu' }
    for (const bad of [{ purchasePlatform: 'xianyu' }, { ...detailed, purchasePlatform: 'jd' },
      { purchasePlatform: 'other', purchasePlatformDetail: 'not-a-source' }]) {
      expect((await push(bad)).status).toBe(400)
    }
    for (const [version, preserve] of [[2, false], [3, false], [3, true]] as const) {
      expect((await push(detailed)).payload).toMatchObject({ accepted: 1 })
      expect(await read(2)).toEqual({ name: '键盘', purchasePlatform: 'other' })
      await push({ name: '改名', purchasePlatform: 'other' }, version, preserve)
      expect(await read()).toEqual({ name: '改名', ...detailed })
      await push({ purchasePlatform: 'taobao' }, version, preserve)
      expect(await read()).toEqual({ name: '键盘', purchasePlatform: 'taobao' })
      await push(detailed)
      await push({ purchasePlatform: null }, version, preserve)
      expect(await read()).toEqual({ name: '键盘', purchasePlatform: null })
    }
    await push(detailed)
    await push({ purchasePlatform: 'other', purchasePlatformDetail: null })
    expect(await read()).toEqual({ name: '键盘', purchasePlatform: 'other', purchasePlatformDetail: null })
  })

  it('negotiates v2 pairing, protects extended fields across edits, and paginates v3-only records', async () => {
    const { db } = createSqliteD1()
    expect((await call(db, '/api/sync/bootstrap', 'POST', { secret: SECRET })).payload).toMatchObject({ protocolVersion: 2 })
    expect((await call(db, '/api/sync/status', 'GET', undefined, SECRET)).payload).toMatchObject({ protocolVersion: 2 })
    expect((await call(db, '/api/sync/status?protocolVersion=8', 'GET')).status).toBe(426)
    const push = async (version: number, id: string, payload: Record<string, unknown>, extra = {}, deletedAt: string | null = null) =>
      (await call(db, '/api/sync/push', 'POST', { protocolVersion: version, deviceId: 'd' + version, ...extra,
        changes: [{ queueId: id, entity: 'item', entityId: id, clientUpdatedAt: 't', baseRevision: 0, deletedAt, payload }],
      }, SECRET)).payload
    const pull = async (version: number, after = 0, limit = 100) =>
      (await call(db, `/api/sync/pull?protocolVersion=${version}&after=${after}&limit=${limit}`, 'GET', undefined, SECRET)).payload
    const extended = { quantity: 3, currency: 'USD', photoAssetIds: ['p1'], usageCount: null, purchasePriceIsTotal: false, wishRating: 0 }
    expect(await push(2, 'item', { name: '离线新增' })).toMatchObject({ protocolVersion: 2, accepted: 1 })
    expect(await pull(3)).toMatchObject({ changes: [{ payload: { name: '离线新增' } }] })
    await push(3, 'event', { name: '日历', recordKind: 'calendarEvent', scheduledOn: '2026-12-01' })
    await push(3, 'item', { name: 'iOS', status: 'disposed', disposalMethod: 'retired', ...extended })
    expect(await pull(2, 0, 1)).toMatchObject({ changes: [{ entityId: 'event', deletedAt: 't', payload: {} }], nextRevision: 2, hasMore: true })
    const projected = { name: 'iOS', status: 'disposed', disposalMethod: 'other' }
    const page = await pull(2, 2) as { changes: { payload: unknown }[] }
    expect(page.changes[0]!.payload).toEqual(projected)
    expect(await push(2, 'item', { ...projected, name: '旧版改名', quantity: 99 })).toMatchObject({ accepted: 1 })
    expect(await push(2, 'event', {}, {}, 'deleted')).toMatchObject({ accepted: 0, ignored: [{ queueId: 'event' }] })
    expect(await pull(3)).toMatchObject({ changes: [
      { entityId: 'event', deletedAt: null }, { entityId: 'item', payload: { name: '旧版改名', disposalMethod: 'retired', ...extended } },
    ] })
    await push(3, 'item', { ...projected, photoAssetIds: [], usageCount: 0 }, { preserveMissingInventory: true })
    expect(await pull(3, 3)).toMatchObject({ changes: [{ payload: { ...extended, disposalMethod: 'retired', photoAssetIds: [], usageCount: 0 } }] })
    await push(2, 'item', { ...projected, disposalMethod: 'sold', salePriceCents: 0 })
    expect(await pull(3, 3)).toMatchObject({ changes: [{ payload: { disposalMethod: 'sold', salePriceCents: 0, quantity: 3 } }] })
  })
})
