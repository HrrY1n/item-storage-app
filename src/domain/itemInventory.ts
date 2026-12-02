import { isCurrency, type Currency } from './currency'
import { parseDateToDayNumber } from './purchase'

export const MAX_QUANTITY = 9999
export const MAX_ITEM_PHOTOS = 12

export interface ItemInventory {
  recordKind?: 'container' | 'calendarEvent'
  scheduledOn?: string
  currency?: Currency
  quantity?: number
  containerPath?: string
  expiresOn?: string
  usageCount?: number | null
  purchasePriceIsTotal?: boolean
  wishRating?: number
  photoAssetIds?: string[]
}

/** Missing fields are valid on existing items, synced snapshots and old ZIP files. */
export function readItemInventory(input: unknown): ItemInventory | null {
  if (!input || typeof input !== 'object') return null
  const value = input as Record<string, unknown>
  const { quantity, wishRating, photoAssetIds } = value
  const result: ItemInventory = {}
  if (value.currency !== undefined) {
    if (!isCurrency(value.currency)) return null
    result.currency = value.currency
  }
  if (value.recordKind !== undefined) {
    if (value.recordKind !== 'container' && value.recordKind !== 'calendarEvent') return null
    result.recordKind = value.recordKind
  }
  if (value.scheduledOn !== undefined) {
    if (typeof value.scheduledOn !== 'string' || parseDateToDayNumber(value.scheduledOn) === null) return null
    result.scheduledOn = value.scheduledOn
  }
  if (value.recordKind === 'calendarEvent' && !result.scheduledOn) return null
  if (value.containerPath !== undefined) {
    if (typeof value.containerPath !== 'string' || value.containerPath.length > 256) return null
    result.containerPath = value.containerPath.split('/').map(part => part.trim()).filter(Boolean).join('/')
  }
  if (value.expiresOn !== undefined) {
    if (typeof value.expiresOn !== 'string' || (value.expiresOn !== '' && parseDateToDayNumber(value.expiresOn) === null)) return null
    result.expiresOn = value.expiresOn
  }
  if (value.usageCount !== undefined) {
    if (value.usageCount !== null && (typeof value.usageCount !== 'number' || !Number.isInteger(value.usageCount) ||
        value.usageCount < 0 || value.usageCount > 999999)) return null
    result.usageCount = value.usageCount
  }
  if (value.purchasePriceIsTotal !== undefined) {
    if (typeof value.purchasePriceIsTotal !== 'boolean') return null
    result.purchasePriceIsTotal = value.purchasePriceIsTotal
  }
  if (quantity !== undefined) {
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) return null
    result.quantity = quantity
  }
  if (wishRating !== undefined) {
    if (typeof wishRating !== 'number' || !Number.isInteger(wishRating) || wishRating < 0 || wishRating > 5) return null
    result.wishRating = wishRating
  }
  if (photoAssetIds !== undefined) {
    if (!Array.isArray(photoAssetIds) || photoAssetIds.length > MAX_ITEM_PHOTOS ||
        !photoAssetIds.every(id => typeof id === 'string' && id.trim().length > 0) ||
        new Set(photoAssetIds).size !== photoAssetIds.length) return null
    result.photoAssetIds = [...photoAssetIds]
  }
  return result
}
