import { beforeEach, describe, expect, it, vi } from 'vitest'
import { db } from '../db'
import { itemRepository } from './itemRepository'
import { syncRepository } from './syncRepository'
import { tagRepository } from './tagRepository'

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

const baseInput = {
  name: 'AirPods Pro 2',
  categoryId: 'c-audio',
  iconAssetId: 'preset-earbuds',
  note: '通勤降噪用',
  tagIds: [] as string[],
  purchaseDate: null as string | null,
  purchasePriceCents: null as number | null,
  additionalCostCents: null as number | null,
  purchasePlatform: null as 'jd' | 'taobao' | null,
  status: 'owned' as const,
  warrantyExpiresAt: null,
  disposedAt: null,
  disposalMethod: null,
  salePriceCents: null,
  disposalNote: null,
}

describe('itemRepository', () => {
  it('create → getActive 可取回；listActive 包含新物品', async () => {
    const item = await itemRepository.create(baseInput)
    const fetched = await itemRepository.getActive(item.id)
    expect(fetched?.name).toBe('AirPods Pro 2')
    expect((await itemRepository.listActive()).map((i) => i.id)).toContain(item.id)
  })

  it('create 时写入标签关联；tagIdsOfItem 可读回', async () => {
    const tag = await tagRepository.create('Apple')
    const item = await itemRepository.create({ ...baseInput, tagIds: [tag.id] })
    expect(await tagRepository.tagIdsOfItem(item.id)).toEqual([tag.id])
  })

  it('名称为空拒绝创建', async () => {
    await expect(itemRepository.create({ ...baseInput, name: '   ' })).rejects.toThrow('名称不能为空')
  })

  it('update 修改字段并重写标签关联', async () => {
    const t1 = await tagRepository.create('Apple')
    const t2 = await tagRepository.create('白色')
    const item = await itemRepository.create({ ...baseInput, tagIds: [t1.id] })
    await itemRepository.update(item.id, {
      ...baseInput,
      name: 'AirPods Pro 2（白色）',
      tagIds: [t2.id],
    })
    const updated = await itemRepository.getActive(item.id)
    expect(updated?.name).toBe('AirPods Pro 2（白色）')
    expect(updated?.createdAt).toBe(item.createdAt)
    expect(updated && updated.updatedAt >= item.updatedAt).toBe(true)
    expect(await tagRepository.tagIdsOfItem(item.id)).toEqual([t2.id])
  })

  it('soft delete 后列表/查询不再返回，但数据仍在表中', async () => {
    const item = await itemRepository.create(baseInput)
    await itemRepository.softDelete(item.id)
    expect(await itemRepository.getActive(item.id)).toBeUndefined()
    expect((await itemRepository.listActive())).toHaveLength(0)
    const raw = await db.items.get(item.id)
    expect(raw?.deletedAt).not.toBeNull()
  })

  it('关闭并重新打开数据库后数据仍在（模拟刷新）', async () => {
    const item = await itemRepository.create(baseInput)
    await db.close()
    await db.open()
    const fetched = await itemRepository.getActive(item.id)
    expect(fetched?.name).toBe('AirPods Pro 2')
  })

  it('create 保存购买信息字段（含附加花费）', async () => {
    const item = await itemRepository.create({
      ...baseInput,
      purchaseDate: '2026-01-01',
      purchasePriceCents: 149_900,
      additionalCostCents: 20_000,
      purchasePlatform: 'jd',
    })
    const fetched = await itemRepository.getActive(item.id)
    expect(fetched?.purchaseDate).toBe('2026-01-01')
    expect(fetched?.purchasePriceCents).toBe(149_900)
    expect(fetched?.additionalCostCents).toBe(20_000)
    expect(fetched?.purchasePlatform).toBe('jd')
  })

  it('create 时附加花费默认为 null', async () => {
    const item = await itemRepository.create(baseInput)
    expect((await itemRepository.getActive(item.id))?.additionalCostCents).toBeNull()
  })

  it('update 修改购买信息字段（含清空回 null）', async () => {
    const item = await itemRepository.create(baseInput)
    await itemRepository.update(item.id, {
      ...baseInput,
      purchaseDate: '2026-01-01',
      purchasePriceCents: 149_900,
      additionalCostCents: 20_000,
      purchasePlatform: 'jd',
    })
    let fetched = await itemRepository.getActive(item.id)
    expect(fetched?.purchasePriceCents).toBe(149_900)
    expect(fetched?.additionalCostCents).toBe(20_000)

    await itemRepository.update(item.id, {
      ...baseInput,
      purchaseDate: null,
      purchasePriceCents: null,
      additionalCostCents: null,
      purchasePlatform: null,
    })
    fetched = await itemRepository.getActive(item.id)
    expect(fetched?.purchaseDate).toBeNull()
    expect(fetched?.purchasePriceCents).toBeNull()
    expect(fetched?.additionalCostCents).toBeNull()
    expect(fetched?.purchasePlatform).toBeNull()
  })
})

describe('物品状态变更', () => {
  const purchase = {
    purchaseDate: '2024-01-01', purchasePriceCents: 1500, additionalCostCents: 100,
    purchasePlatform: 'jd' as const, warrantyExpiresAt: '2025-01-01',
  }
  const sale = {
    disposedAt: '2024-02-01', disposalMethod: 'sold' as const, salePriceCents: 0, disposalNote: null,
  }

  it('只写相应字段，保留标签、图片、整单价格标记、位置及其他资料', async () => {
    const tag = await tagRepository.create('通勤')
    const item = await itemRepository.create({
      ...baseInput, status: 'wishlist', tagIds: [tag.id], quantity: 3, purchasePriceIsTotal: true,
      photoAssetIds: ['photo'], containerPath: '家/书桌', currency: 'USD', wishRating: 3, usageCount: 7,
    })
    const input = { ...purchase, name: '不应覆盖', tagIds: [], quantity: 2 }
    await itemRepository.convertToOwned(item.id, input, item.updatedAt)
    const owned = (await itemRepository.getActive(item.id))!
    expect(owned).toEqual({ ...item, ...purchase, status: 'owned', updatedAt: expect.any(String) })
    await itemRepository.dispose(item.id, sale, owned.updatedAt)
    const disposed = (await itemRepository.getActive(item.id))!
    expect(disposed).toEqual({ ...owned, ...sale, status: 'disposed', updatedAt: expect.any(String) })
    await itemRepository.restoreToOwned(item.id, disposed.updatedAt)
    expect(await itemRepository.getActive(item.id)).toEqual({ ...owned, updatedAt: expect.any(String) })
    expect(await itemRepository.tagIdsOf(item.id)).toEqual([tag.id])
  })

  it('三个面板均拒绝提交打开后被修改的版本，包括同一毫秒的数量调整', async () => {
    const item = await itemRepository.create({ ...baseInput, status: 'wishlist' })
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(item.updatedAt))
    try {
      await itemRepository.adjustQuantity(item.id, 1)
      await expect(itemRepository.convertToOwned(item.id, purchase, item.updatedAt)).rejects.toThrow('重新打开')
      await itemRepository.convertToOwned(item.id, purchase, (await itemRepository.getActive(item.id))!.updatedAt)
      const owned = (await itemRepository.getActive(item.id))!
      await itemRepository.adjustQuantity(item.id, 1)
      await expect(itemRepository.dispose(item.id, sale, owned.updatedAt)).rejects.toThrow('重新打开')
      await itemRepository.dispose(item.id, sale, (await itemRepository.getActive(item.id))!.updatedAt)
      const disposed = (await itemRepository.getActive(item.id))!
      await itemRepository.adjustQuantity(item.id, 1)
      const queue = await syncRepository.listQueue()
      await expect(itemRepository.restoreToOwned(item.id, disposed.updatedAt)).rejects.toThrow('重新打开')
      expect(await itemRepository.getActive(item.id)).toMatchObject({ ...sale, status: 'disposed', quantity: 4 })
      expect(await syncRepository.listQueue()).toEqual(queue)
    } finally {
      clock.mockRestore()
    }
  })

  it('拒绝错误来源状态、已删除记录和不存在的物品，不重新入队', async () => {
    const item = await itemRepository.create(baseInput)
    await expect(itemRepository.convertToOwned(item.id, purchase)).rejects.toThrow('重新打开')
    await expect(itemRepository.restoreToOwned(item.id)).rejects.toThrow('重新打开')
    await itemRepository.softDelete(item.id)
    const queue = await syncRepository.listQueue()
    await expect(itemRepository.dispose(item.id, sale, item.updatedAt)).rejects.toThrow('已删除')
    await expect(itemRepository.restoreToOwned('missing')).rejects.toThrow('物品不存在')
    expect(await syncRepository.listQueue()).toEqual(queue)
  })

  it('同时提交两次处置只能成功一次', async () => {
    const item = await itemRepository.create(baseInput)
    const results = await Promise.allSettled([
      itemRepository.dispose(item.id, sale, item.updatedAt),
      itemRepository.dispose(item.id, { ...sale, salePriceCents: 100 }, item.updatedAt),
    ])
    expect(results.map(result => result.status).sort()).toEqual(['fulfilled', 'rejected'])
  })

  it('根据当前数量校验总价，同时区分单价与整单价格', async () => {
    const item = await itemRepository.create({ ...baseInput, status: 'wishlist', quantity: 2 })
    const expensive = { ...purchase, purchasePriceCents: Number.MAX_SAFE_INTEGER, additionalCostCents: null }
    await expect(itemRepository.convertToOwned(item.id, expensive)).rejects.toThrow('总金额')
    await expect(itemRepository.convertToOwned(item.id, { ...purchase, purchasePriceCents: 0.5 })).rejects.toThrow('购买价格')
    expect(await itemRepository.getActive(item.id)).toEqual(item)
    const total = await itemRepository.create({ ...baseInput, status: 'wishlist', quantity: 2, purchasePriceIsTotal: true })
    await itemRepository.convertToOwned(total.id, expensive)
    expect(await itemRepository.getActive(total.id)).toMatchObject({ ...expensive, status: 'owned' })
  })

  it('拒绝不合规日期、出售金额及无效数量，不覆盖原记录', async () => {
    const item = await itemRepository.create({ ...baseInput, ...purchase })
    const dispose = (patch: Partial<typeof sale>) => itemRepository.dispose(item.id, { ...sale, ...patch }, item.updatedAt)
    await expect(dispose({ disposedAt: '2023-12-31' })).rejects.toThrow('不能早于购买日期')
    await expect(dispose({ disposedAt: '9999-01-01' })).rejects.toThrow('不能晚于今天')
    await expect(dispose({ salePriceCents: -1 })).rejects.toThrow('出售金额')
    await expect(dispose({ salePriceCents: 0.5 })).rejects.toThrow('出售金额')
    expect(await itemRepository.getActive(item.id)).toEqual(item)
    await db.items.update(item.id, { quantity: 0 })
    await expect(dispose({})).rejects.toThrow('数量')
  })

  it('入队失败时同步回滚处置结果', async () => {
    const item = await itemRepository.create(baseInput)
    const queue = await syncRepository.listQueue()
    const enqueue = vi.spyOn(syncRepository, 'enqueueWithTx').mockRejectedValueOnce(new Error('入队失败'))
    try {
      await expect(itemRepository.dispose(item.id, sale, item.updatedAt)).rejects.toThrow('入队失败')
      expect(await itemRepository.getActive(item.id)).toEqual(item)
      expect(await syncRepository.listQueue()).toEqual(queue)
    } finally {
      enqueue.mockRestore()
    }
  })
})

it('草稿图片与物品一起提交，失败一起回滚，未引用的临时照片不写入', async () => {
  const photo = { id: 'img', kind: 'from_photo' as const, path: null, blob: new Blob(['test']),
    mime: 'image/png', width: 1, height: 1, styleVersion: null, promptVersion: null,
    sourceAssetId: null, createdAt: new Date().toISOString() }
  const input = { ...baseInput, quantity: 3, wishRating: 5, photoAssetIds: [photo.id],
    iconAssetId: photo.id, pendingAssets: [photo, { ...photo, id: 'unused' }] }
  await expect(itemRepository.create({ ...input, tagIds: ['duplicate','duplicate'] })).rejects.toThrow()
  expect(await db.assets.count()).toBe(0)
  const item = await itemRepository.create(input)
  expect(item.sourceType).toBe('from_photo')
  expect(await db.assets.count()).toBe(1)
  await Promise.all([itemRepository.adjustQuantity(item.id, 1), itemRepository.adjustQuantity(item.id, 1)])
  expect((await itemRepository.getActive(item.id))?.quantity).toBe(5)
  await itemRepository.update(item.id, { ...baseInput, name: '新名称' })
  expect(await itemRepository.getActive(item.id)).toMatchObject({ quantity: 5, wishRating: 5, photoAssetIds: ['img'] })
})
