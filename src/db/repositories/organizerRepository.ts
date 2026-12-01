import { ulid } from 'ulid'
import { db } from '../db'
import { markSyncDirty } from '../syncDirty'
import { syncRepository } from './syncRepository'
import type { Item } from '../../domain/types'
import { parseDateToDayNumber } from '../../domain/purchase'

export const organizerRepository = {
  async events(): Promise<Item[]> {
    return db.items.filter(row => row.recordKind === 'calendarEvent' && !row.deletedAt).toArray()
  },

  async createEvent(name: string, date: string): Promise<void> {
    if (!name.trim() || parseDateToDayNumber(date) === null) throw new Error('请填写事件名称和日期')
    const now = new Date().toISOString()
    const record: Item = {
      id: ulid(), recordKind: 'calendarEvent', name: name.trim(), scheduledOn: date,
      categoryId: '', note: '', iconAssetId: 'preset-other', sourceType: 'preset',
      status: 'owned', purchaseDate: null, purchasePriceCents: null, additionalCostCents: null,
      purchasePlatform: null, warrantyExpiresAt: null, disposedAt: null, disposalMethod: null,
      salePriceCents: null, disposalNote: null, createdAt: now, updatedAt: now, deletedAt: null,
    }
    await db.transaction('rw', db.items, db.syncQueue, async tx => {
      await db.items.add(record)
      await syncRepository.enqueueWithTx('item', record.id, tx)
    })
    markSyncDirty()
  },
}
