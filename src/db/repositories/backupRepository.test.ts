import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { readRestoreState, readSnapshot, replaceAllWithBackup } from './backupRepository'
import { itemRepository } from './itemRepository'
import { syncRepository } from './syncRepository'
import { buildBackupArchive, previewBackup, restoreFromPayload } from '../../services/backupService'
import type { Snapshot } from './backupRepository'
import { buildPresetAssets, syncPresetAssets } from '../seed'
import { PRESET_ICONS } from '../../data/icons'

async function clearAll() {
  await Promise.all([
    db.items.clear(),
    db.categories.clear(),
    db.tags.clear(),
    db.itemTags.clear(),
    db.assets.clear(),
    db.appMeta.clear(),
  ])
}

async function seedTwoItems(): Promise<void> {
  await db.appMeta.put({ key: 'seeded', value: '1' })
  await db.categories.add({
    id: 'cat-1',
    parentId: null,
    name: '音频设备',
    sortOrder: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  })
  await db.tags.add({
    id: 'tag-1',
    name: '随身',
    nameNormalized: '随身',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  })
  await db.items.add({
    id: 'item-1',
    name: 'AirPods Pro 2',
    categoryId: 'cat-1',
    note: '通勤用',
    iconAssetId: 'preset-earbuds',
    sourceType: 'preset',
    purchaseDate: '2026-01-01',
    purchasePriceCents: 149_900,
    additionalCostCents: null,
    purchasePlatform: 'jd',
    status: 'owned',
    warrantyExpiresAt: null,
    disposedAt: null,
    disposalMethod: null,
    salePriceCents: null,
    disposalNote: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    deletedAt: null,
  })
  await db.items.add({
    id: 'item-2',
    name: 'MacBook Pro 14',
    categoryId: 'cat-1',
    note: '工作主力机',
    iconAssetId: 'preset-laptop',
    sourceType: 'preset',
    purchaseDate: null,
    purchasePriceCents: null,
    additionalCostCents: null,
    purchasePlatform: null,
    status: 'owned',
    warrantyExpiresAt: null,
    disposedAt: null,
    disposalMethod: null,
    salePriceCents: null,
    disposalNote: null,
    createdAt: '2026-01-02T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    deletedAt: null,
  })
  await db.itemTags.add({ itemId: 'item-1', tagId: 'tag-1' })
}

describe('readSnapshot', () => {
  beforeEach(clearAll)

  it('读取全量数据并只导出可迁移的 appMeta', async () => {
    await seedTwoItems()
    await db.appMeta.put({ key: 'someUiPref', value: 'do-not-migrate' })

    const snap: Snapshot = await readSnapshot()
    expect(snap.items).toHaveLength(2)
    expect(snap.categories).toHaveLength(1)
    expect(snap.tags).toHaveLength(1)
    expect(snap.itemTags).toHaveLength(1)
    expect(snap.appMeta.seeded).toBe('1')
    expect(snap.appMeta.someUiPref).toBeUndefined()
  })
})

describe('恢复预览与本机状态', () => {
  beforeEach(async () => {
    await clearAll()
    await seedTwoItems()
  })
  afterEach(async () => {
    await db.syncState.clear()
    await db.syncQueue.clear()
  })

  async function localState() {
    return {
      data: await readSnapshot(),
      meta: await db.appMeta.toArray(),
      queue: await db.syncQueue.toArray(),
      session: await db.syncState.toArray(),
      conflicts: await db.syncConflicts.toArray(),
    }
  }

  it.each(['顺序', '并发'])('从未配对且队列为空，两个窗口%s确认时只有一份 ZIP 能恢复', async mode => {
    async function preview(name: string) {
      const snapshot = await readSnapshot()
      snapshot.items[0].name = name
      const { zip } = await buildBackupArchive(snapshot)
      const result = await previewBackup(await zip.generateAsync({ type: 'uint8array' }))
      if (!result.ok) throw new Error(result.error)
      return result
    }

    // 首次恢复和已有恢复标记时，均须使同一批预览失效。
    for (const round of [1, 2]) {
      const a = await preview('窗口 A ' + round)
      const b = await preview('窗口 B ' + round)
      expect(a.local).toEqual(b.local)
      expect(a.local.sessionEpoch).toBeNull()
      expect(a.local.queueIds.size).toBe(0)
      const confirmA = () => restoreFromPayload(a.payload, a.local)
      const confirmB = () => restoreFromPayload(b.payload, b.local)
      if (mode === '顺序') {
        expect(await confirmA()).toBe('restored')
        const committed = await localState()
        expect(await confirmB()).toBe('stale')
        expect(await localState()).toEqual(committed)
        expect((await db.items.get('item-1'))?.name).toBe(a.payload.items[0].name)
      } else {
        const results = await Promise.all([confirmA(), confirmB()])
        expect([...results].sort()).toEqual(['restored', 'stale'])
        const winner = results[0] === 'restored' ? a : b
        expect((await db.items.get('item-1'))?.name).toBe(winner.payload.items[0].name)
      }
      expect(await db.syncState.count()).toBe(0)
      expect(await db.syncQueue.count()).toBe(0)
    }
  })

  it('本机恢复标记不进 ZIP，旧版 ZIP 夹带相同标记也不能沿用', async () => {
    const empty = await readRestoreState()
    expect(empty.restoreId).toBeNull()
    expect(await restoreFromPayload(await readSnapshot(), empty)).toBe('restored')
    const previous = await readRestoreState()
    expect(previous.restoreId).toBeTruthy()
    const { zip, data, manifest } = await buildBackupArchive()
    const json = await zip.file('data.json')!.async('string')
    expect(json).not.toContain('localRestoreId')
    expect(json).not.toContain(previous.restoreId!)

    zip.file('manifest.json', JSON.stringify({ ...manifest, schemaVersion: 1 }))
    zip.file('data.json', JSON.stringify({
      ...data, appMeta: { ...data.appMeta, localRestoreId: previous.restoreId },
    }))
    const legacy = await previewBackup(await zip.generateAsync({ type: 'uint8array' }))
    if (!legacy.ok) throw new Error(legacy.error)
    expect(legacy.payload.appMeta).not.toHaveProperty('localRestoreId')
    expect(legacy.local).toEqual(previous)
    expect(await restoreFromPayload(legacy.payload, legacy.local)).toBe('restored')
    const fresh = await readRestoreState()
    expect(fresh.restoreId).toBeTruthy()
    expect(fresh.restoreId).not.toBe(previous.restoreId)
    expect(await restoreFromPayload(legacy.payload, previous)).toBe('stale')
    expect(await syncRepository.getState()).toBeNull()
  })

  it('同一物品再次编辑，队列数量不变但 ID 已换，清表前拒绝过期预览', async () => {
    const backup = await readSnapshot()
    await syncRepository.initCredentials('test-secret', 'test-key', { enabled: true })
    await syncRepository.enqueue('item', 'item-1')
    const preview = await readRestoreState()
    await itemRepository.update('item-1', { ...backup.items[0], name: '预览后修改', tagIds: ['tag-1'] })
    const current = await localState()
    expect(current.queue).toHaveLength(1)
    expect(preview.queueIds.size).toBe(1)
    expect(preview.queueIds.has(current.queue[0].id)).toBe(false)
    const clear = vi.spyOn(db.items, 'clear')
    try {
      const outcome = await restoreFromPayload(backup, preview)
      expect((await db.items.get('item-1'))?.name).toBe('预览后修改')
      expect(outcome).toBe('stale')
      expect(clear).not.toHaveBeenCalled()
      expect(await localState()).toEqual(current)
    } finally {
      clear.mockRestore()
    }
  })

  it.each([
    ['新操作入队', () => syncRepository.enqueueDelete('tag', 'old-tag')],
    ['原操作已出队', () => syncRepository.clearEntity('item', 'item-1')],
    ['重新配对相同空间', () => syncRepository.initCredentials('test-secret', 'test-key', { enabled: true })],
    ['关闭同步', () => syncRepository.disable()],
    ['拉取游标推进', () => syncRepository.markSynced(42)],
  ] as const)('%s 后拒绝旧确认，保留当前业务表、队列与会话', async (_, change) => {
    await syncRepository.initCredentials('test-secret', 'test-key', { enabled: true })
    await syncRepository.enqueue('item', 'item-1')
    const preview = await readRestoreState()
    const payload = { ...await readSnapshot(), items: [], itemTags: [] }
    await change()
    const before = await localState()
    expect(await restoreFromPayload(payload, preview)).toBe('stale')
    expect(await localState()).toEqual(before)
  })

  it('只读预览取真实队列，区分删除指令和软删除，不保留凭据，取消不改库', async () => {
    await syncRepository.initCredentials('test-secret', 'test-key', { enabled: false })
    await syncRepository.setState({ pendingCount: 99 })
    await itemRepository.softDelete('item-1')
    await syncRepository.enqueueDelete('tag', 'removed-tag')
    await db.syncQueue.add({ id: 'legacy', entity: 'item', entityId: 'item-2', createdAt: '2026-01-01' })
    const before = await localState()
    const { zip } = await buildBackupArchive()
    const preview = await previewBackup(await zip.generateAsync({ type: 'uint8array' }))
    if (!preview.ok) throw new Error(preview.error)
    expect(preview.local).toEqual({
      restoreId: null, sessionEpoch: before.session[0].sessionEpoch, enabled: false, paired: true, lastPulledRevision: 0,
      queueIds: new Set(before.queue.map(row => row.id)), deleteCount: 1,
    })
    expect(preview.local.queueIds.size).toBe(3)
    expect(await localState()).toEqual(before)
  })

  it('没有配对的本地队列不会阻止恢复，确认前新增的操作仍会使预览过期', async () => {
    const backup = await readSnapshot()
    const empty = await readRestoreState()
    expect(empty.sessionEpoch).toBeNull()
    expect(empty.queueIds.size).toBe(0)
    await itemRepository.softDelete('item-2')
    const changed = await localState()
    expect(await restoreFromPayload(backup, empty)).toBe('stale')
    expect(await localState()).toEqual(changed)
    const fresh = await readRestoreState()
    expect(fresh.paired).toBe(false)
    expect(fresh.queueIds.size).toBe(1)
    expect(await restoreFromPayload(backup, fresh)).toBe('restored')
    expect((await db.items.get('item-2'))?.deletedAt).toBeNull()
    expect(await syncRepository.pendingCount()).toBe(0)
    expect(await syncRepository.getState()).toBeNull()
  })

  it('同一会话的错误提示变化不使预览过期，正常恢复仅使会话失效一次', async () => {
    const backup = await readSnapshot()
    await syncRepository.initCredentials('test-secret', 'test-key', { enabled: true })
    await syncRepository.enqueueDelete('tag', 'removed-tag')
    const preview = await readRestoreState()
    await syncRepository.setState({ lastError: 'offline' })
    expect(await restoreFromPayload(backup, preview)).toBe('restored')
    const after = await localState()
    expect(after.queue).toEqual([])
    expect(after.session[0]).toMatchObject({ enabled: false, sessionEpoch: preview.sessionEpoch! + 1, secret: null })
    expect(await restoreFromPayload(backup, preview)).toBe('stale')
    expect(await localState()).toEqual(after)
  })
})

describe('replaceAllWithBackup：Replace Restore', () => {
  beforeEach(clearAll)

  it('完整替换现有数据（不合并）', async () => {
    await seedTwoItems()
    const before = await readSnapshot()

    // 清空后写入完全不同的一份数据，模拟"恢复到某个备份"
    await clearAll()
    await replaceAllWithBackup({
      ...before,
      items: [before.items[0]],
      itemTags: [],
    })

    expect(await db.items.count()).toBe(1)
    expect((await db.items.get('item-1'))?.name).toBe('AirPods Pro 2')
    expect(await db.items.get('item-2')).toBeUndefined()
    expect(await db.itemTags.count()).toBe(0)
    expect(await db.appMeta.get('seeded')).toEqual({ key: 'seeded', value: '1' })
  })

  it('导出 → 清空 → 恢复，数据完全一致', async () => {
    await seedTwoItems()
    const { zip } = await buildBackupArchive()

    // 彻底抹掉现有数据（模拟"删除全部测试数据"）
    await clearAll()
    expect(await db.items.count()).toBe(0)
    expect(await db.categories.count()).toBe(0)

    const r = await previewBackup(await zip.generateAsync({ type: 'uint8array' }))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(await restoreFromPayload(r.payload, r.local)).toBe('restored')

    expect(await db.items.count()).toBe(2)
    expect((await db.items.get('item-1'))?.note).toBe('通勤用')
    expect((await db.items.get('item-1'))?.iconAssetId).toBe('preset-earbuds')
    expect((await db.items.get('item-2'))?.note).toBe('工作主力机')
    expect(await db.categories.count()).toBe(1)
    expect((await db.categories.get('cat-1'))?.name).toBe('音频设备')
    expect(await db.tags.count()).toBe(1)
    expect((await db.tags.get('tag-1'))?.nameNormalized).toBe('随身')
    expect(await db.itemTags.count()).toBe(1)
  })

  it('恢复后 seeded 标记存在，不会被重新 seed', async () => {
    await clearAll()
    await replaceAllWithBackup({
      items: [],
      categories: [],
      tags: [],
      itemTags: [],
      assets: [],
      appMeta: { seeded: '1' },
    })
    expect((await db.appMeta.get('seeded'))?.value).toBe('1')
  })

  it('旧备份恢复后立即补齐新 preset，保留旧引用、用户资产与历史 preset', async () => {
    await seedTwoItems()
    const before = await readSnapshot()
    const preset = buildPresetAssets('2020-01-01T00:00:00.000Z')[0]
    const legacy = { ...preset, path: '/icons/items/phone.svg', mime: 'image/svg+xml', width: 48, height: 48 }
    const retired = { ...legacy, id: 'preset-retired-example', path: '/icons/items/retired.svg' }
    const photo = { ...preset, id: 'user-photo', kind: 'from_photo' as const, path: '/assets/photo.png' }
    await restoreFromPayload({ ...before, assets: [legacy, retired, photo] }, await readRestoreState())

    expect(await db.assets.count()).toBe(PRESET_ICONS.length + 2)
    expect(await db.assets.get(preset.id)).toEqual(preset)
    expect(await db.assets.get(retired.id)).toEqual(retired)
    expect(await db.assets.get(photo.id)).toEqual(photo)
    expect((await readSnapshot()).items).toEqual(before.items)
    expect((await readSnapshot()).categories).toEqual(before.categories)
    expect(await syncPresetAssets()).toEqual({ added: 0, updated: 0 })
  })

  it('恢复时 preset 补齐失败，业务数据和上一次恢复标记一起回滚', async () => {
    await seedTwoItems()
    expect(await restoreFromPayload(await readSnapshot(), await readRestoreState())).toBe('restored')
    const before = await readSnapshot()
    const preview = await readRestoreState()
    expect(preview.restoreId).toBeTruthy()
    const failure = vi.spyOn(db.assets, 'bulkPut').mockRejectedValueOnce(new Error('preset write failed'))
    try {
      await expect(restoreFromPayload(
        { ...before, items: [], itemTags: [], assets: [] }, preview,
      )).rejects.toThrow('preset write failed')
      expect(await readSnapshot()).toEqual(before)
      expect(await readRestoreState()).toEqual(preview)
    } finally {
      failure.mockRestore()
    }
  })

  it('写入失败时整体回滚，不会出现清空一半的状态', async () => {
    await seedTwoItems()

    // 构造违反 tags.nameNormalized 唯一索引的数据，触发事务失败
    const brokenPayload = {
      items: [],
      categories: [],
      tags: [
        {
          id: 't1',
          name: '重复',
          nameNormalized: '重复',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 't2',
          name: '重复',
          nameNormalized: '重复',
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z',
        },
      ],
      itemTags: [],
      assets: [],
      appMeta: {},
    }

    await expect(replaceAllWithBackup(brokenPayload)).rejects.toThrow()

    // 关键断言：原有数据必须原封不动
    expect(await db.items.count()).toBe(2)
    expect(await db.categories.count()).toBe(1)
    expect(await db.tags.count()).toBe(1)
    expect((await db.items.get('item-1'))?.name).toBe('AirPods Pro 2')
  })
})
