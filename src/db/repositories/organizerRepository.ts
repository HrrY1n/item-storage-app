import { ulid } from 'ulid'
import { db } from '../db'
import { markSyncDirty } from '../syncDirty'
import { syncRepository } from './syncRepository'
import type { Item } from '../../domain/types'
import { readItemInventory } from '../../domain/itemInventory'
import { parseDateToDayNumber } from '../../domain/purchase'

/** Organizer records share the existing inventory snapshot, tombstones and transactional outbox. */
function organizerRecord(kind: 'container' | 'calendarEvent', name: string, id: string): Item {
  const now = new Date().toISOString()
  return { id, recordKind: kind, name, categoryId: '', note: '', iconAssetId: 'preset-other', sourceType: 'preset',
    status: 'owned', purchaseDate: null, purchasePriceCents: null, additionalCostCents: null, purchasePlatform: null,
    warrantyExpiresAt: null, disposedAt: null, disposalMethod: null, salePriceCents: null, disposalNote: null,
    createdAt: now, updatedAt: now, deletedAt: null }
}

export const organizerRepository = {
  async containerPaths(): Promise<string[]> {
    const records = await db.items.filter(row => !row.deletedAt && !!row.containerPath).toArray()
    const paths = new Set<string>()
    for (const row of records) {
      let path = ''
      for (const part of row.containerPath!.split('/')) {
        path = path ? path + '/' + part : part
        paths.add(path)
      }
    }
    return [...paths].sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
  },

  async createContainer(value: string): Promise<string> {
    const path = readItemInventory({ containerPath: value })?.containerPath
    if (!path) throw new Error('请输入有效的容器名称')
    // Identical paths created offline on two devices refer to the same container.
    const record = organizerRecord('container', path.split('/').at(-1)!, 'container:' + path)
    record.containerPath = path
    await db.transaction('rw', db.items, db.syncQueue, async tx => {
      const existing = await db.items.get(record.id)
      if (existing?.deletedAt) throw new Error('该容器已删除，请使用其他名称')
      if (existing) return
      await db.items.add(record)
      await syncRepository.enqueueWithTx('item', record.id, tx)
    })
    markSyncDirty()
    return path
  },

  async events(): Promise<Item[]> {
    return db.items.filter(row => row.recordKind === 'calendarEvent' && !row.deletedAt).toArray()
  },

  async createEvent(name: string, date: string): Promise<void> {
    if (!name.trim() || parseDateToDayNumber(date) === null) throw new Error('请填写事件名称和日期')
    const record = organizerRecord('calendarEvent', name.trim(), ulid())
    record.scheduledOn = date
    await db.transaction('rw', db.items, db.syncQueue, async tx => {
      await db.items.add(record)
      await syncRepository.enqueueWithTx('item', record.id, tx)
    })
    markSyncDirty()
  },
}
