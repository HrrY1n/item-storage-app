import type { Asset, Item } from '../../domain/types'
import { centsToPriceInput, parseDateToDayNumber, parsePriceInput, validatePriceInput } from '../../domain/purchase'
import { validateWarranty, warrantyDate, warrantySelectionFromDates } from '../../domain/warranty'
import type { ItemInput } from '../../db/repositories/itemRepository'

export function detailDraft(item: Item, tagIds: string[]) {
  return {
    name: item.name,
    iconAssetId: item.iconAssetId,
    categoryId: item.categoryId,
    tagIds: [...tagIds].sort(),
    photoAssetIds: item.photoAssetIds ?? [],
    containerPath: item.containerPath ?? '',
    expiresOn: item.expiresOn ?? '',
    usageCount: item.usageCount == null ? '' : String(item.usageCount),
    currency: item.currency ?? 'CNY',
    priceIsTotal: item.purchasePriceIsTotal ?? false,
    note: item.note,
    price: item.purchasePriceCents == null ? '' : centsToPriceInput(item.purchasePriceCents),
    expenses: item.additionalCostCents == null ? '' : centsToPriceInput(item.additionalCostCents),
    date: item.purchaseDate ?? '',
    warranty: warrantySelectionFromDates(item.purchaseDate, item.warrantyExpiresAt),
    platform: item.purchasePlatform,
    quantity: String(item.quantity ?? 1),
    wishRating: item.wishRating ?? 0,
  }
}
export type DetailDraft = ReturnType<typeof detailDraft>

export function validateDetailDraft(draft: DetailDraft): string | null {
  if (!draft.name.trim()) return '请填写物品名称'
  if (!draft.categoryId) return '请选择分类'
  if (!/^\d{1,4}$/.test(draft.quantity) || +draft.quantity < 1) return '数量请输入 1 至 9999 的整数'
  if (draft.usageCount && !/^\d{1,6}$/.test(draft.usageCount)) return '使用次数请输入 0 至 999999 的整数'
  if (draft.expiresOn && parseDateToDayNumber(draft.expiresOn) === null) return '物品到期日无效'
  return validatePriceInput(draft.price, draft.priceIsTotal ? '购买总价' : '购买单价') ?? validatePriceInput(draft.expenses, '附加花费')
    ?? validateWarranty(draft.date, draft.warranty)
}

export function buildDetailInput(item: Item, draft: DetailDraft, pendingAssets: Asset[]): ItemInput {
  return {
    name: draft.name, categoryId: draft.categoryId, iconAssetId: draft.iconAssetId,
    quantity: Number(draft.quantity), wishRating: draft.wishRating, photoAssetIds: draft.photoAssetIds,
    pendingAssets: pendingAssets.filter(a => draft.iconAssetId === a.id || draft.photoAssetIds.includes(a.id)),
    containerPath: draft.containerPath.trim(), expiresOn: draft.expiresOn, usageCount: draft.usageCount === '' ? null : Number(draft.usageCount),
    purchasePriceIsTotal: draft.priceIsTotal, currency: draft.currency,
    note: draft.note, tagIds: [...new Set(draft.tagIds)], status: item.status,
    purchasePriceCents: parsePriceInput(draft.price), additionalCostCents: parsePriceInput(draft.expenses),
    purchaseDate: draft.date || null, purchasePlatform: draft.platform, warrantyExpiresAt: warrantyDate(draft.date, draft.warranty),
    disposalMethod: item.disposalMethod, disposedAt: item.disposedAt, disposalNote: item.disposalNote, salePriceCents: item.salePriceCents,
  }
}
