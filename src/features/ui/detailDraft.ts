import type { Asset, Item } from '../../domain/types'
import { centsToPriceInput, parseDateToDayNumber, parsePriceInput, todayString, validatePriceInput } from '../../domain/purchase'
import { DEFAULT_WARRANTY_MONTHS, validateWarranty, warrantyDate, warrantySelectionFromDates, type WarrantySelection } from '../../domain/warranty'
import type { ItemInput } from '../../db/repositories/itemRepository'

export function detailDraft(item: Item, tagIds: string[]) {
  return {
    name: item.name,
    iconAssetId: item.iconAssetId,
    categoryId: item.categoryId,
    containerPath: item.containerPath ?? '',
    tagIds: [...tagIds].sort(),
    newTagName: '',
    photoAssetIds: item.photoAssetIds ?? [],
    expiresOn: item.expiresOn ?? '',
    usageCount: item.usageCount == null ? null : String(item.usageCount),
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

/** 已记录的购入信息优先于新购入时的默认值。 */
export function conversionDraft(item: Item, today = todayString()) {
  const warranty: WarrantySelection = item.warrantyExpiresAt || item.purchaseDate
    ? warrantySelectionFromDates(item.purchaseDate, item.warrantyExpiresAt)
    : { kind: 'months', months: DEFAULT_WARRANTY_MONTHS }
  return {
    purchaseDate: item.purchaseDate || today,
    priceText: item.purchasePriceCents == null ? '' : centsToPriceInput(item.purchasePriceCents),
    extraText: item.additionalCostCents == null ? '' : centsToPriceInput(item.additionalCostCents),
    platform: item.purchasePlatform,
    warranty,
  }
}

export function latestPurchaseDate(item: Item, today = todayString()) {
  return item.status === 'disposed' && item.disposedAt && parseDateToDayNumber(item.disposedAt) !== null && item.disposedAt < today
    ? item.disposedAt : today
}

export function validateDetailDraft(draft: DetailDraft, item?: Item): string | null {
  if (!draft.name.trim()) return '请填写物品名称'
  if (draft.newTagName.trim()) return '新标签还没添加，请点「添加」或清空输入'
  if (!draft.categoryId) return '请选择分类'
  if (draft.containerPath.length > 256) return '存放位置不能超过 256 个字符'
  if (!/^\d{1,4}$/.test(draft.quantity) || +draft.quantity < 1) return '数量请输入 1 至 9999 的整数'
  if (draft.usageCount !== null && !/^\d{1,6}$/.test(draft.usageCount)) return '使用次数请输入 0 至 999999 的整数'
  // 旧记录日期倒置不妨碍只改其他字段。新选日期和识别结果均须遵守处置日期。
  if (item?.status === 'disposed' && item.disposedAt && draft.date !== item.purchaseDate &&
      parseDateToDayNumber(item.disposedAt) !== null && draft.date > item.disposedAt) return '购买日期不能晚于处置日期'
  if (draft.expiresOn && parseDateToDayNumber(draft.expiresOn) === null) return '物品到期日无效'
  return validatePriceInput(draft.price, draft.priceIsTotal ? '购买总价' : '购买单价') ?? validatePriceInput(draft.expenses, '附加花费')
    ?? validateWarranty(draft.date, draft.warranty)
}

export function buildDetailInput(item: Item, draft: DetailDraft, pendingAssets: Asset[]): ItemInput {
  const path = draft.containerPath.trim()
  return {
    name: draft.name, categoryId: draft.categoryId, iconAssetId: draft.iconAssetId,
    ...(path === (item.containerPath ?? '') ? {} : { containerPath: path }),
    quantity: Number(draft.quantity), wishRating: draft.wishRating, photoAssetIds: draft.photoAssetIds,
    pendingAssets: pendingAssets.filter(a => draft.iconAssetId === a.id || draft.photoAssetIds.includes(a.id)),
    expiresOn: draft.expiresOn, usageCount: draft.usageCount === null ? null : Number(draft.usageCount),
    purchasePriceIsTotal: draft.priceIsTotal, currency: draft.currency,
    note: draft.note, tagIds: [...new Set(draft.tagIds)], status: item.status,
    purchasePriceCents: parsePriceInput(draft.price), additionalCostCents: parsePriceInput(draft.expenses),
    purchaseDate: draft.date || null, purchasePlatform: draft.platform, warrantyExpiresAt: warrantyDate(draft.date, draft.warranty),
    disposalMethod: item.disposalMethod, disposedAt: item.disposedAt, disposalNote: item.disposalNote, salePriceCents: item.salePriceCents,
  }
}
