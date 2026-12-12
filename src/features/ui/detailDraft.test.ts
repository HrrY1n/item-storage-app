import { describe, expect, it } from 'vitest'
import type { Asset, Item } from '../../domain/types'
import { buildDetailInput, conversionDraft, detailDraft, latestPurchaseDate, validateDetailDraft } from './detailDraft'

const owned: Item = {
  id: 'fixture', name: '器材', categoryId: 'cat', iconAssetId: 'preset-other', note: '', sourceType: 'preset', status: 'owned',
  purchaseDate: '2026-01-30', purchasePriceCents: 12000, additionalCostCents: 0, purchasePlatform: null,
  warrantyExpiresAt: '2027-01-30', disposedAt: null, disposalMethod: null, salePriceCents: null, disposalNote: null,
  createdAt: '2026-02-01T00:00:00Z', updatedAt: '2026-02-01T00:00:00Z', deletedAt: null,
}

describe('detail draft', () => {
  it('preserves total-price mode and the distinction between disabled usage and zero uses', () => {
    for (const usageCount of [null, 0, 17]) {
      const item = { ...owned, quantity: 3, purchasePriceIsTotal: true, usageCount, photoAssetIds: ['photo'], wishRating: 5 }
      const draft = detailDraft(item, ['tag'])
      expect(buildDetailInput(item, { ...draft, name: '新名称' }, [])).toMatchObject({
        quantity: 3, purchasePriceIsTotal: true, purchasePriceCents: 12000, additionalCostCents: 0,
        usageCount, photoAssetIds: ['photo'], tagIds: ['tag'], wishRating: 5, warrantyExpiresAt: '2027-01-30',
      })
    }
  })
  it('accepts legacy records and commits only still-referenced draft images', () => {
    const draft = { ...detailDraft(owned, []), iconAssetId: 'sticker', photoAssetIds: ['album'] }
    const assets = ['sticker','album','removed'].map(id => ({id} as Asset))
    expect(validateDetailDraft(draft)).toBeNull()
    expect(buildDetailInput(owned, draft, assets).pendingAssets?.map(a => a.id)).toEqual(['sticker','album'])
    expect(buildDetailInput(owned, draft, assets).usageCount).toBeNull()
    expect(validateDetailDraft({ ...draft, price: '12.' })).toContain('购买单价')
  })
  it('leaves the stored container path untouched when editing an older item', () => {
    const item = { ...owned, containerPath: '书房/抽屉' }
    const draft = { ...detailDraft(item, []), name: '新名称' }
    const update = buildDetailInput(item, draft, [])
    expect(update).not.toHaveProperty('containerPath')
    expect({ ...item, ...update }).toMatchObject({ name: '新名称', containerPath: '书房/抽屉' })
  })
  it('only writes a location when it was entered, moved or explicitly cleared', () => {
    const empty = detailDraft(owned, [])
    expect(empty.containerPath).toBe('')
    expect(buildDetailInput(owned, empty, [])).not.toHaveProperty('containerPath')
    const located = { ...owned, containerPath: '书房/抽屉' }
    const draft = detailDraft(located, [])
    expect(draft.containerPath).toBe(located.containerPath)
    expect(buildDetailInput(owned, draft, []).containerPath).toBe('书房/抽屉')
    expect(buildDetailInput(located, { ...draft, containerPath: ' 卧室/衣柜 ' }, []).containerPath).toBe('卧室/衣柜')
    expect(buildDetailInput(located, { ...draft, containerPath: '' }, []).containerPath).toBe('')
    expect(validateDetailDraft({ ...draft, containerPath: '字'.repeat(256) })).toBeNull()
    expect(validateDetailDraft({ ...draft, containerPath: '字'.repeat(257) })).toContain('存放位置')
  })
  it('distinguishes blank enabled usage from a deliberate zero and a disabled count', () => {
    const draft = detailDraft(owned, [])
    expect(validateDetailDraft({ ...draft, usageCount: '' })).toContain('使用次数')
    expect(validateDetailDraft({ ...draft, usageCount: '1000000' })).toContain('使用次数')
    expect(validateDetailDraft({ ...draft, usageCount: '0' })).toBeNull()
    expect(validateDetailDraft({ ...draft, usageCount: null })).toBeNull()
  })
  it('prevents a purchase after disposal without blocking edits to legacy records', () => {
    const disposed: Item = { ...owned, status: 'disposed', disposedAt: '2026-02-01', disposalMethod: 'retired' }
    const draft = detailDraft(disposed, [])
    expect(latestPurchaseDate(disposed, '2026-02-05')).toBe('2026-02-01')
    expect(latestPurchaseDate(disposed, '2026-01-31')).toBe('2026-01-31')
    expect(latestPurchaseDate({ ...disposed, disposedAt: null }, '2026-02-05')).toBe('2026-02-05')
    expect(validateDetailDraft({ ...draft, date: '2026-02-01' }, disposed)).toBeNull()
    expect(validateDetailDraft({ ...draft, date: '2026-02-02' }, disposed)).toContain('处置日期')
    const legacy = { ...disposed, purchaseDate: '2026-02-02' }
    expect(validateDetailDraft({ ...detailDraft(legacy, []), name: '仅改名称' }, legacy)).toBeNull()
  })
  it('prefills conversion with existing purchase details, including zero and absent warranty', () => {
    const wishlist: Item = { ...owned, status: 'wishlist', purchasePlatform: 'jd', purchasePriceCents: 12003 }
    expect(conversionDraft(wishlist, '2026-03-01')).toEqual({
      purchaseDate: '2026-01-30', priceText: '120.03', extraText: '0', platform: 'jd', warranty: { kind: 'months', months: 12 },
    })
    expect(conversionDraft({ ...wishlist, warrantyExpiresAt: null }).warranty).toEqual({ kind: 'none' })
    expect(conversionDraft({ ...wishlist, warrantyExpiresAt: '2026-02-12' }).warranty).toEqual({ kind: 'date', date: '2026-02-12' })
    expect(conversionDraft({
      ...wishlist, purchaseDate: null, purchasePriceCents: null, additionalCostCents: null, purchasePlatform: null, warrantyExpiresAt: null,
    }, '2026-03-01')).toEqual({
      purchaseDate: '2026-03-01', priceText: '', extraText: '', platform: null, warranty: { kind: 'months', months: 12 },
    })
  })
})
