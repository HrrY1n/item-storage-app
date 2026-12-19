import { beforeEach, describe, expect, it } from 'vitest'
import JSZip from 'jszip'
import { readAndValidateBackup, buildBackupArchive, buildBackupFileName, previewBackup, restoreFromPayload } from './backupService'
import type { Snapshot } from '../db/repositories/backupRepository'
import { db } from '../db/db'
import { syncRepository } from '../db/repositories/syncRepository'
import { decodeItemPayload } from '../domain/syncPayload'

function makeSnapshot(): Snapshot {
  return {
    items: [
      {
        id: 'item-1',
        name: 'AirPods Pro 2',
        categoryId: 'cat-1',
        note: '通勤用',
        iconAssetId: 'preset-earbuds',
        sourceType: 'preset',
        purchaseDate: '2026-01-01',
        purchasePriceCents: 149_900,
        additionalCostCents: 20_000,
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
      },
    ],
    categories: [
      {
        id: 'cat-1',
        parentId: null,
        name: '音频设备',
        sortOrder: 1,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        deletedAt: null,
      },
    ],
    tags: [
      {
        id: 'tag-1',
        name: '随身',
        nameNormalized: '随身',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    itemTags: [{ itemId: 'item-1', tagId: 'tag-1' }],
    assets: [
      {
        id: 'preset-earbuds',
        kind: 'preset',
        path: '/icons/items/earbuds.svg',
        blob: null,
        mime: 'image/svg+xml',
        width: 96,
        height: 96,
        styleVersion: null,
        promptVersion: null,
        sourceAssetId: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    appMeta: { seeded: '1', schemaVersion: '2' },
  }
}

async function zipBytes(zip: JSZip): Promise<Uint8Array> {
  return zip.generateAsync({ type: 'uint8array' })
}

describe('buildBackupArchive：导出结构', () => {
  it('细分来源可往返，ZIP 中旧版看到的仍是已知来源', async () => {
    const snapshot = makeSnapshot()
    snapshot.items[0].purchasePlatform = 'xianyu'
    const { zip } = await buildBackupArchive(snapshot)
    const raw = JSON.parse(await zip.file('data.json')!.async('string'))
    expect(raw.items[0]).toMatchObject({ purchasePlatform: 'other', purchasePlatformDetail: 'xianyu' })
    const read = await readAndValidateBackup(await zipBytes(zip))
    expect(read.ok && read.payload.items[0].purchasePlatform).toBe('xianyu')
    expect(snapshot.items[0].purchasePlatform).toBe('xianyu')
    raw.items[0].purchasePlatform = 'jd'
    zip.file('data.json', JSON.stringify(raw))
    expect((await readAndValidateBackup(await zipBytes(zip))).ok).toBe(false)
  })

  it('ZIP 内包含 manifest.json、data.json 与 assets/ 目录', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    expect(zip.file('manifest.json')).not.toBeNull()
    expect(zip.file('data.json')).not.toBeNull()
    expect(zip.folder('assets')).not.toBeNull()
  })

  it('manifest 字段与计数正确且不含任何 hash 字段', async () => {
    const { zip, manifest } = await buildBackupArchive(makeSnapshot())
    const raw = JSON.parse(await zip.file('manifest.json')!.async('string'))
    expect(raw).toEqual(manifest)
    expect(raw.itemCount).toBe(1)
    expect(raw.categoryCount).toBe(1)
    expect(raw.tagCount).toBe(1)
    expect(raw.assetCount).toBe(1)
    for (const forbidden of ['sha256', 'dataSha256', 'hash']) {
      expect(Object.keys(raw)).not.toContain(forbidden)
    }
  })

  it('data.json 完整包含四类数据与资产元数据', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const raw = JSON.parse(await zip.file('data.json')!.async('string'))
    expect(raw.items).toHaveLength(1)
    expect(raw.items[0].name).toBe('AirPods Pro 2')
    expect(raw.categories).toHaveLength(1)
    expect(raw.tags).toHaveLength(1)
    expect(raw.itemTags).toEqual([{ itemId: 'item-1', tagId: 'tag-1' }])
    expect(raw.assets).toHaveLength(1)
    expect(raw.assets[0].id).toBe('preset-earbuds')
    expect(raw.appMeta.seeded).toBe('1')
  })

  it('preset 静态图标不重复写入 assets/', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    expect(zip.file('assets/preset-earbuds.svg')).toBeNull()
    expect(
      Object.keys(zip.files).filter((p) => p.startsWith('assets/') && !zip.files[p].dir),
    ).toHaveLength(0)
  })

  it('真实二进制资产写入 assets/ 并在元数据中带 file 引用', async () => {
    const snap = makeSnapshot()
    snap.assets.push({
      id: 'asset-photo-1',
      kind: 'from_photo',
      path: null,
      blob: new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'image/png' }),
      mime: 'image/png',
      width: 200,
      height: 200,
      styleVersion: null,
      promptVersion: null,
      sourceAssetId: null,
      createdAt: '2026-01-01T00:00:00.000Z',
    })
    const { zip } = await buildBackupArchive(snap)
    expect(zip.file('assets/asset-photo-1.png')).not.toBeNull()

    const raw = JSON.parse(await zip.file('data.json')!.async('string'))
    const meta = raw.assets.find((a: { id: string }) => a.id === 'asset-photo-1')
    expect(meta.file).toBe('asset-photo-1.png')
  })

  it('文件名格式为 Itemory-backup-YYYY-MM-DD.zip', () => {
    expect(buildBackupFileName(new Date(2026, 9, 3))).toBe(
      'Itemory-backup-2026-10-03.zip',
    )
  })
})

describe('readAndValidateBackup：正常路径', () => {
  it('更名前导出的 ZIP 仍按内容识别，保留物品名称与标签关联', async () => {
    const snapshot = makeSnapshot()
    const { zip } = await buildBackupArchive(snapshot)
    const file = new File([await zip.generateAsync({ type: 'arraybuffer' })],
      'private-item-library-backup-2026-10-03.zip', { type: 'application/zip' })
    const result = await readAndValidateBackup(await file.arrayBuffer())
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.payload.items[0].name).toBe(snapshot.items[0].name)
    expect(result.payload.itemTags).toEqual(snapshot.itemTags)
  })

  it('读取合法备份并返回摘要与 payload', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const r = await readAndValidateBackup(await zipBytes(zip))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.summary.itemCount).toBe(1)
    expect(r.summary.categoryCount).toBe(1)
    expect(r.payload.items[0].name).toBe('AirPods Pro 2')
    expect(r.payload.appMeta.seeded).toBe('1')
  })

  it('schema v4 导出：manifest 版本为 4，data.json 含购买与生命周期字段', async () => {
    const { zip, manifest } = await buildBackupArchive(makeSnapshot())
    expect(manifest.schemaVersion).toBe(4)
    const raw = JSON.parse(await zip.file('data.json')!.async('string'))
    expect(raw.items[0].purchaseDate).toBe('2026-01-01')
    expect(raw.items[0].purchasePriceCents).toBe(149_900)
    expect(raw.items[0].additionalCostCents).toBe(20_000)
    expect(raw.items[0].purchasePlatform).toBe('jd')
  })

  it('schema v4 恢复：购买信息与生命周期字段完整还原，版本号为 4', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const r = await readAndValidateBackup(await zipBytes(zip))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.payload.items[0].purchaseDate).toBe('2026-01-01')
    expect(r.payload.items[0].purchasePriceCents).toBe(149_900)
    expect(r.payload.items[0].additionalCostCents).toBe(20_000)
    expect(r.payload.items[0].purchasePlatform).toBe('jd')
    expect(r.payload.appMeta.schemaVersion).toBe('4')
  })

  it('v1 旧备份可导入：购买与生命周期字段迁移为默认值，版本号升级为 4', async () => {
    const { zip, manifest, data } = await buildBackupArchive(makeSnapshot())
    // 手工降级为 v1 备份：manifest 版本改 1，Item 删除购买信息字段
    const v1Manifest = { ...manifest, schemaVersion: 1 }
    const v1Data = JSON.parse(JSON.stringify(data)) as typeof data
    const v1Items = v1Data.items as unknown as Record<string, unknown>[]
    delete v1Items[0].purchaseDate
    delete v1Items[0].purchasePriceCents
    delete v1Items[0].additionalCostCents
    delete v1Items[0].purchasePlatform
    zip.file('manifest.json', JSON.stringify(v1Manifest))
    zip.file('data.json', JSON.stringify(v1Data))

    const r = await readAndValidateBackup(await zipBytes(zip))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.payload.items[0].purchaseDate).toBeNull()
    expect(r.payload.items[0].purchasePriceCents).toBeNull()
    expect(r.payload.items[0].additionalCostCents).toBeNull()
    expect(r.payload.items[0].purchasePlatform).toBeNull()
    expect(r.payload.appMeta.schemaVersion).toBe('4')
  })

  it('v1 manifest + v2 数据（带购买字段）也能通过校验（向后兼容读取）', async () => {
    const { zip, manifest } = await buildBackupArchive(makeSnapshot())
    zip.file('manifest.json', JSON.stringify({ ...manifest, schemaVersion: 1 }))
    const r = await readAndValidateBackup(await zipBytes(zip))
    expect(r.ok).toBe(true)
    if (r.ok) expect(r.payload.items[0].purchaseDate).toBeNull()
  })

  it('预设图标的文件引用失效时仍使用内置资源', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const raw = JSON.parse(await zip.file('data.json')!.async('string'))
    raw.assets[0].file = 'missing.png'
    zip.file('data.json', JSON.stringify(raw))
    const r = await readAndValidateBackup(await zipBytes(zip))
    expect(r.ok).toBe(true)
    if (!r.ok) throw new Error(r.error)
    expect(r.payload.assets[0].blob).toBeNull()
    expect(r.missingImageCount).toBe(0)
  })
})

describe('恢复预览：用户图片缺失时仍可由用户决定是否恢复', () => {
  for (const kind of ['from_photo', 'ai_generated'] as const) {
    it.each(['完整', '缺文件', '零字节', '无文件名'] as const)('%s · ' + kind, async (state) => {
      const snap = makeSnapshot()
      snap.assets.push({
        ...snap.assets[0], id: 'img', kind, path: null, mime: 'image/png',
        blob: state === '无文件名' ? null : new Blob(['sample']),
      })
      snap.items[0].photoAssetIds = ['img']
      const { zip } = await buildBackupArchive(snap)
      if (state === '缺文件') zip.remove('assets/img.png')
      if (state === '零字节') zip.file('assets/img.png', new Uint8Array(0))
      const result = await readAndValidateBackup(await zipBytes(zip))
      if (!result.ok) throw new Error(result.error)
      expect(result.missingImageCount).toBe(state === '完整' ? 0 : 1)
      expect(result.payload.items).toHaveLength(1)
      expect(result.payload.items[0].photoAssetIds).toEqual(['img'])
      const image = result.payload.assets.find(asset => asset.id === 'img')
      expect(image).toBeDefined()
      if (state === '完整') expect(await image?.blob?.text()).toBe('sample')
      if (state === '缺文件' || state === '无文件名') expect(image?.blob).toBeNull()
    })
  }

  it('只有图片引用时按 ID 去重，封面和相册可共用图片', async () => {
    const snap = makeSnapshot()
    snap.items[0].iconAssetId = 'lost-cover'
    snap.items[0].sourceType = 'from_photo'
    snap.items[0].photoAssetIds = ['lost-cover', 'lost-photo']
    snap.items.push({ ...snap.items[0], id: 'second' })
    const { zip } = await buildBackupArchive(snap)
    const result = await readAndValidateBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.missingImageCount).toBe(2)
  })

  it('旧备份中的内置图标和有独立路径的图标不要求附加二进制文件', async () => {
    const snap = makeSnapshot()
    snap.assets.push({ ...snap.assets[0], id: 'old', kind: 'from_photo', path: '/assets/old.png' })
    snap.items.push({ ...snap.items[0], id: 'second', iconAssetId: 'old', sourceType: 'from_photo' })
    const { zip, manifest } = await buildBackupArchive(snap)
    zip.file('manifest.json', JSON.stringify({ ...manifest, schemaVersion: 1 }))
    const result = await readAndValidateBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.missingImageCount).toBe(0)
  })

  it('恢复前按解析结果计数，不照搬过时的清单数字', async () => {
    const { zip, manifest } = await buildBackupArchive(makeSnapshot())
    zip.file('manifest.json', JSON.stringify({
      ...manifest, itemCount: 99, categoryCount: 88, tagCount: 0, assetCount: 77,
    }))
    const result = await readAndValidateBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.summary).toEqual({
      exportedAt: manifest.exportedAt, itemCount: 1, categoryCount: 1, tagCount: 1, assetCount: 1,
    })
  })

  it('预览排除已删除的物品和分类、日历及历史容器，保留完整备份记录', async () => {
    const snap = makeSnapshot()
    const deletedAt = '2026-01-30T00:00:00.000Z'
    snap.items.push(
      { ...snap.items[0], id: 'deleted', deletedAt },
      { ...snap.items[0], id: 'box', recordKind: 'container' },
      { ...snap.items[0], id: 'event', recordKind: 'calendarEvent', scheduledOn: '2026-02-01' },
    )
    snap.categories.push({ ...snap.categories[0], id: 'removed', deletedAt })
    const { zip, manifest } = await buildBackupArchive(snap)
    expect(manifest).toMatchObject({ itemCount: 2, categoryCount: 2 })
    const result = await readAndValidateBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.summary).toMatchObject({ itemCount: 1, categoryCount: 1 })
    expect(result.payload.items).toEqual(snap.items)
    expect(result.payload.categories).toEqual(snap.categories)
  })

  it('旧同步记录缺少来源时，仍能发现只有引用的用户封面', async () => {
    const snap = makeSnapshot()
    const item = decodeItemPayload('legacy', { name: '旧物品', iconAssetId: '01HNZX8JGFACFA36RBXDHEQN6E' })
    if (!item) throw new Error('样本无效')
    expect(item.sourceType).toBe('preset')
    snap.items.push(item)
    const { zip } = await buildBackupArchive(snap)
    const result = await readAndValidateBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.missingImageCount).toBe(1)
  })

  it('没有元数据的内置封面和相册图标不计为缺图，兼容旧预设', async () => {
    const snap = makeSnapshot()
    snap.assets = []
    snap.items[0].iconAssetId = 'preset-other'
    snap.items[0].sourceType = 'from_photo'
    snap.items[0].photoAssetIds = ['preset-laptop']
    snap.items.push({ ...snap.items[0], id: 'legacy', iconAssetId: 'preset-retired', sourceType: 'preset' })
    const { zip } = await buildBackupArchive(snap)
    const result = await readAndValidateBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.missingImageCount).toBe(0)
  })

  it('仅预览时保留原记录、队列和会话，确认后恢复有文件的图片及其他记录', async () => {
    const snap = makeSnapshot()
    const localItem = { ...snap.items[0], id: 'local-only' }
    await db.items.add(localItem)
    await syncRepository.setState({ enabled: true, deviceId: 'test-device' })
    await syncRepository.enqueue('item', localItem.id)
    const queue = await syncRepository.listQueue()
    const session = await syncRepository.getState()
    expect(queue).toHaveLength(1)
    expect(session?.enabled).toBe(true)
    snap.assets.push(
      { ...snap.assets[0], id: 'present', kind: 'from_photo', path: null, mime: 'image/png', blob: new Blob(['image']) },
      { ...snap.assets[0], id: 'lost', kind: 'ai_generated', path: '   ' },
    )
    snap.items[0].photoAssetIds = ['lost', 'present']
    snap.items[0].iconAssetId = 'lost'
    snap.items[0].sourceType = 'ai_generated'
    const { zip } = await buildBackupArchive(snap)
    const result = await previewBackup(await zipBytes(zip))
    if (!result.ok) throw new Error(result.error)
    expect(result.missingImageCount).toBe(1)
    expect(await db.items.toArray()).toEqual([localItem])
    expect(await syncRepository.listQueue()).toEqual(queue)
    expect(await syncRepository.getState()).toEqual(session)

    expect(await restoreFromPayload(result.payload, result.local)).toBe('restored')
    expect(await db.items.toArray()).toEqual(snap.items)
    expect(await (await db.assets.get('present'))?.blob?.text()).toBe('image')
    expect((await db.assets.get('lost'))?.blob).toBeNull()
    expect(await syncRepository.pendingCount()).toBe(0)
    expect((await syncRepository.getState())?.enabled).toBe(false)
  })
})

describe('readAndValidateBackup：失败必须拒绝且不改动数据库', () => {
  beforeEach(async () => {
    await Promise.all([
      db.items.clear(),
      db.categories.clear(),
      db.tags.clear(),
      db.itemTags.clear(),
      db.assets.clear(),
      db.appMeta.clear(),
    ])
  })

  async function expectRejected(bytes: Uint8Array, keyword: string) {
    await db.items.add({
      id: 'guard',
      name: '哨兵记录',
      categoryId: 'c',
      note: '',
      iconAssetId: 'preset-other',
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
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
      deletedAt: null,
    })
    const r = await readAndValidateBackup(bytes)
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.error).toContain(keyword)
    // 关键：任何失败都不能动数据库
    expect(await db.items.count()).toBe(1)
    expect((await db.items.get('guard'))?.name).toBe('哨兵记录')
  }

  it('ZIP 损坏 / 非 ZIP 内容被拒绝', async () => {
    await expectRejected(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), 'ZIP')
  })

  it('缺少 manifest.json 被拒绝', async () => {
    const { data } = await buildBackupArchive(makeSnapshot())
    const z = new JSZip()
    z.file('data.json', JSON.stringify(data))
    await expectRejected(await zipBytes(z), 'manifest.json')
  })

  it('缺少 data.json 被拒绝', async () => {
    const { manifest } = await buildBackupArchive(makeSnapshot())
    const z = new JSZip()
    z.file('manifest.json', JSON.stringify(manifest))
    await expectRejected(await zipBytes(z), 'data.json')
  })

  it('manifest.json 不是合法 JSON 被拒绝', async () => {
    const snap = makeSnapshot()
    const { zip } = await buildBackupArchive(snap)
    const z = new JSZip()
    z.file('manifest.json', '{ 这不是 JSON')
    z.file('data.json', await zip.file('data.json')!.async('string'))
    await expectRejected(await zipBytes(z), 'JSON')
  })

  it('data.json 不是合法 JSON 被拒绝', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const z = new JSZip()
    z.file('manifest.json', await zip.file('manifest.json')!.async('string'))
    z.file('data.json', '<<< broken')
    await expectRejected(await zipBytes(z), 'JSON')
  })

  it('不支持的 schemaVersion 被拒绝', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const raw = JSON.parse(await zip.file('manifest.json')!.async('string'))
    raw.schemaVersion = 99
    zip.file('manifest.json', JSON.stringify(raw))
    await expectRejected(await zipBytes(zip), '不支持的备份版本')
  })

  it('data.json 字段结构错误被拒绝', async () => {
    const { zip } = await buildBackupArchive(makeSnapshot())
    const raw = JSON.parse(await zip.file('data.json')!.async('string'))
    raw.items = 'not-an-array'
    zip.file('data.json', JSON.stringify(raw))
    await expectRejected(await zipBytes(zip), 'items')
  })
})
