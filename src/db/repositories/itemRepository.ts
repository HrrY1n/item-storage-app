import { readItemInventory, MAX_QUANTITY, type ItemInventory } from '../../domain/itemInventory'
import { calculateTotalCostCents, todayString } from '../../domain/purchase'
import { validateWarranty } from '../../domain/warranty'
import type { Asset } from '../../domain/types'
import { ulid } from 'ulid'
import { db } from '../db'
import { markSyncDirty } from '../syncDirty'
import { syncRepository } from './syncRepository'
import type { DisposalMethod, Item, ItemStatus, PurchasePlatform } from '../../domain/types'
import {
  isDisposalMethod, restoreToOwnedFields, sanitizeLifecycle, statusOf, validateDisposal, type LifecycleInput,
} from '../../domain/lifecycle'

/**
 * Item repository —— 唯一直接操作 items / itemTags 表的地方。
 * 所有列表查询默认排除 soft-deleted。
 */

export interface ItemInput extends ItemInventory {
  pendingAssets?: Asset[]
  name: string
  categoryId: string
  iconAssetId: string
  note: string
  tagIds: string[]
  /** 生命周期状态；旧调用方不传时按 'owned' 处理 */
  status: ItemStatus
  /** 购买信息（全部可选） */
  purchaseDate: string | null
  purchasePriceCents: number | null
  additionalCostCents: number | null
  purchasePlatform: PurchasePlatform | null
  /** 保修到期日 YYYY-MM-DD；null = 未填写 */
  warrantyExpiresAt: string | null
  /** 处置信息（仅 status='disposed' 有效，写入前会被规范化） */
  disposedAt: string | null
  disposalMethod: DisposalMethod | null
  salePriceCents: number | null
  disposalNote: string | null
}

const notDeleted = (i: Item) => i.deletedAt === null && i.recordKind === undefined

/** 生命周期字段的写入一律经过规范化，保证不变量在数据层就被强制 */
function lifeFields(input: ItemInput) {
  return sanitizeLifecycle({
    status: input.status,
    disposedAt: input.disposedAt,
    disposalMethod: input.disposalMethod,
    salePriceCents: input.salePriceCents,
    disposalNote: input.disposalNote,
  })
}

function inventoryFields(input: ItemInput | Item, existing?: Item): ItemInventory {
  const inventory = readItemInventory(input)
  if (!inventory || inventory.recordKind) throw new Error('数量、心愿程度或照片列表无效')
  const quantity = inventory.quantity ?? existing?.quantity ?? 1
  if ((input.purchasePriceCents !== null || input.additionalCostCents !== null) &&
      calculateTotalCostCents(input.purchasePriceCents, input.additionalCostCents, quantity, input.purchasePriceIsTotal ?? existing?.purchasePriceIsTotal) === null) {
    throw new Error('总金额超出可记录范围')
  }
  return inventory
}

type PurchaseFields = Pick<Item, 'purchaseDate' | 'purchasePriceCents' | 'additionalCostCents' | 'purchasePlatform' | 'warrantyExpiresAt'>
interface DisposalFields {
  disposedAt: string
  disposalMethod: DisposalMethod
  salePriceCents: number | null
  disposalNote: string | null
}

// 连续两次修改即便发生在同一毫秒，也不能复用面板打开时读到的版本。
function nextUpdatedAt(previous: string): string {
  const prior = Date.parse(previous)
  const now = Date.now()
  return new Date(prior >= now ? prior + 1 : now).toISOString()
}

/** 只写生命周期和本次明确提交的购买字段，不从旧快照重写物品或标签。 */
async function changeLifecycle(
  id: string,
  from: ItemStatus,
  expectedUpdatedAt: string | undefined,
  prepare: (item: Item) => LifecycleInput & Partial<PurchaseFields>,
): Promise<void> {
  await db.transaction('rw', [db.items, db.syncQueue], async tx => {
    const item = await db.items.get(id)
    if (!item || !notDeleted(item)) throw new Error('物品不存在或已删除，请重新打开物品详情')
    if (statusOf(item) !== from || (expectedUpdatedAt !== undefined && expectedUpdatedAt !== item.updatedAt)) {
      throw new Error('物品已更新，请重新打开物品详情后再操作')
    }
    if (!item.name.trim()) throw new Error('名称不能为空')
    const patch = prepare(item)
    inventoryFields({ ...item, ...patch })
    await db.items.update(id, { ...patch, updatedAt: nextUpdatedAt(item.updatedAt) })
    await syncRepository.enqueueWithTx('item', id, tx)
  })
  markSyncDirty()
}

async function saveDraftAssets(input: ItemInput, existing?: Item) {
  const referenced = new Set([input.iconAssetId, ...(input.photoAssetIds ?? existing?.photoAssetIds ?? [])])
  const pending = input.pendingAssets?.filter(asset => referenced.has(asset.id)) ?? []
  if (pending.length) await db.assets.bulkAdd(pending)
  if (existing?.iconAssetId === input.iconAssetId) return existing.sourceType
  return (await db.assets.get(input.iconAssetId))?.kind ?? 'preset'
}

export const itemRepository = {
  async adjustQuantity(id: string, delta: number): Promise<void> {
    if (!Number.isSafeInteger(delta) || delta === 0) throw new Error('数量调整无效')
    await db.transaction('rw', db.items, db.syncQueue, async tx => {
      const item = await db.items.get(id)
      if (!item || !notDeleted(item)) throw new Error('物品不存在')
      const quantity = (item.quantity ?? 1) + delta
      if (quantity < 1 || quantity > MAX_QUANTITY) throw new Error('数量超出范围')
      if ((item.purchasePriceCents !== null || item.additionalCostCents !== null) &&
          calculateTotalCostCents(item.purchasePriceCents, item.additionalCostCents, quantity, item.purchasePriceIsTotal) === null) {
        throw new Error('总金额超出可记录范围')
      }
      await db.items.update(id, { quantity, updatedAt: nextUpdatedAt(item.updatedAt) })
      await syncRepository.enqueueWithTx('item', id, tx)
    })
    markSyncDirty()
  },

  async listActive(): Promise<Item[]> {
    const all = await db.items.toArray()
    return all.filter(notDeleted).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  },

  async getActive(id: string): Promise<Item | undefined> {
    const item = await db.items.get(id)
    return item && notDeleted(item) ? item : undefined
  },

  async countByCategoryId(categoryId: string): Promise<number> {
    return db.items.where('categoryId').equals(categoryId).filter(notDeleted).count()
  },

  async create(input: ItemInput): Promise<Item> {
    const name = input.name.trim()
    if (!name) throw new Error('名称不能为空')
    const now = new Date().toISOString()
    const life = lifeFields(input)
    const item: Item = {
      ...inventoryFields(input),
      id: ulid(),
      name,
      categoryId: input.categoryId,
      note: input.note.trim(),
      iconAssetId: input.iconAssetId,
      sourceType: 'preset',
      status: life.status,
      purchaseDate: input.purchaseDate,
      purchasePriceCents: input.purchasePriceCents,
      additionalCostCents: input.additionalCostCents,
      purchasePlatform: input.purchasePlatform,
      warrantyExpiresAt: input.warrantyExpiresAt,
      disposedAt: life.disposedAt,
      disposalMethod: life.disposalMethod,
      salePriceCents: life.salePriceCents,
      disposalNote: life.disposalNote,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    }
    // ⚠️ syncQueue 在同一个事务里：保证「业务写入成功但 outbox 没写」这种
    //    静默丢改动的窗口不存在（Phase 3B 步4硬要求）
    await db.transaction('rw', [db.items, db.assets, db.itemTags, db.syncQueue], async (tx) => {
      item.sourceType = await saveDraftAssets(input)
      await db.items.add(item)
      if (input.tagIds.length > 0) {
        await db.itemTags.bulkAdd(input.tagIds.map((tagId) => ({ itemId: item.id, tagId })))
      }
      await syncRepository.enqueueWithTx('item', item.id, tx)
    })
    // ⭐ Phase 3B.1：事务**已提交**之后才通知同步层（事务内绝不碰网络/定时器）
    markSyncDirty()
    return item
  },

  async update(id: string, input: ItemInput): Promise<void> {
    const name = input.name.trim()
    if (!name) throw new Error('名称不能为空')
    const life = lifeFields(input)
    await db.transaction('rw', [db.items, db.assets, db.itemTags, db.syncQueue], async (tx) => {
      const existing = await db.items.get(id)
      if (!existing || !notDeleted(existing)) throw new Error('物品不存在')
      await db.items.update(id, {
        ...inventoryFields(input, existing),
        sourceType: await saveDraftAssets(input, existing),
        name,
        categoryId: input.categoryId,
        note: input.note.trim(),
        iconAssetId: input.iconAssetId,
        status: life.status,
        purchaseDate: input.purchaseDate,
        purchasePriceCents: input.purchasePriceCents,
        additionalCostCents: input.additionalCostCents,
        purchasePlatform: input.purchasePlatform,
        warrantyExpiresAt: input.warrantyExpiresAt,
        disposedAt: life.disposedAt,
        disposalMethod: life.disposalMethod,
        salePriceCents: life.salePriceCents,
        disposalNote: life.disposalNote,
        updatedAt: nextUpdatedAt(existing.updatedAt),
      })
      // 重写关联：先删后插
      await db.itemTags.where('itemId').equals(id).delete()
      if (input.tagIds.length > 0) {
        await db.itemTags.bulkAdd(input.tagIds.map((tagId) => ({ itemId: id, tagId })))
      }
      await syncRepository.enqueueWithTx('item', id, tx)
    })
    markSyncDirty()
  },

  /** 读取某物品当前的标签 id 集合（供只改部分字段的操作复用，避免误清空标签） */
  async tagIdsOf(id: string): Promise<string[]> {
    const links = await db.itemTags.where('itemId').equals(id).toArray()
    return links.map((l) => l.tagId)
  },

  async convertToOwned(id: string, purchase: PurchaseFields, expectedUpdatedAt?: string): Promise<void> {
    await changeLifecycle(id, 'wishlist', expectedUpdatedAt, () => {
      const { purchaseDate, purchasePriceCents, additionalCostCents, purchasePlatform, warrantyExpiresAt } = purchase
      const error = validateWarranty(purchaseDate ?? '', warrantyExpiresAt === null
        ? { kind: 'none' } : { kind: 'date', date: warrantyExpiresAt })
      if (error) throw new Error(error)
      if ([purchasePriceCents, additionalCostCents].some(amount => amount !== null && !Number.isSafeInteger(amount))) {
        throw new Error('购买价格或附加花费无效')
      }
      return {
        ...restoreToOwnedFields(), purchaseDate, purchasePriceCents, additionalCostCents, purchasePlatform, warrantyExpiresAt,
      }
    })
  },

  async dispose(id: string, result: DisposalFields, expectedUpdatedAt: string): Promise<void> {
    await changeLifecycle(id, 'owned', expectedUpdatedAt, item => {
      const { disposedAt, disposalMethod, salePriceCents, disposalNote } = result
      if (!isDisposalMethod(disposalMethod)) throw new Error('请选择处置方式')
      const check = validateDisposal({ disposedAt, disposalMethod, salePriceCents, purchaseDate: item.purchaseDate })
      if (!check.ok) throw new Error(check.error)
      if (disposedAt > todayString()) throw new Error('处置日期不能晚于今天')
      if (salePriceCents !== null && !Number.isSafeInteger(salePriceCents)) throw new Error('出售金额无效')
      return sanitizeLifecycle({
        status: 'disposed', disposedAt, disposalMethod, salePriceCents,
        disposalNote: disposalMethod === 'other' ? disposalNote : null,
      })
    })
  },

  /** 恢复为持有：清空全部处置字段，保留购买数据。 */
  async restoreToOwned(id: string, expectedUpdatedAt?: string): Promise<void> {
    await changeLifecycle(id, 'disposed', expectedUpdatedAt, restoreToOwnedFields)
  },

  /**
   * 软删。
   *
   * ⚠️ 原本只是一次 db.items.update（没有事务）。Phase 3B 给它补上事务，
   *    让「置deletedAt」与「outbox 入队」原子发生 —— 否则软删可能同步不出去，
   *    而同步设计明确要求删除一旦发生就不被旧设备复活，删除必须可靠上云。
   */
  async softDelete(id: string): Promise<void> {
    const now = new Date().toISOString()
    await db.transaction('rw', [db.items, db.syncQueue], async (tx) => {
      await db.items.update(id, { deletedAt: now, updatedAt: now })
      await syncRepository.enqueueWithTx('item', id, tx)
    })
    markSyncDirty()
  },
}
