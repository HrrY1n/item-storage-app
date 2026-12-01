import { describe, expect, it } from 'vitest'
import type { Asset, Item } from '../../domain/types'
import { buildDetailInput, detailDraft, validateDetailDraft } from './detailDraft'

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
})
