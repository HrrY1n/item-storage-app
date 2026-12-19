import { readItemInventory } from './itemInventory'
import { decodePurchasePlatform } from './purchase'
import { isDisposalMethod } from './lifecycle'

/** Wire contract shared by the browser client and the Worker. */
export const LEGACY_SYNC_PROTOCOL_VERSION = 2
export const CURRENT_SYNC_PROTOCOL_VERSION = 3
export type SyncProtocolVersion = typeof LEGACY_SYNC_PROTOCOL_VERSION | typeof CURRENT_SYNC_PROTOCOL_VERSION

export function isSyncProtocolVersion(value: unknown): value is SyncProtocolVersion {
  return value === LEGACY_SYNC_PROTOCOL_VERSION || value === CURRENT_SYNC_PROTOCOL_VERSION
}

/** Fields a cached v2 client can represent in a read/edit/write round trip. */
export const LEGACY_ITEM_FIELDS = [
  'name', 'categoryId', 'note', 'iconAssetId', 'sourceType', 'status', 'purchaseDate',
  'purchasePriceCents', 'additionalCostCents', 'purchasePlatform', 'warrantyExpiresAt',
  'disposedAt', 'disposalMethod', 'salePriceCents', 'disposalNote', 'createdAt', 'updatedAt', 'tagIds',
] as const

export function legacyItemPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const field of LEGACY_ITEM_FIELDS) {
    if (Object.hasOwn(payload, field)) result[field] = payload[field]
  }
  if (result.disposalMethod === 'retired') result.disposalMethod = 'other'
  return result
}

/** Old D1 records may omit optional fields. Both peers reject an explicitly invalid value. */
export function validInventoryPayload(payload: unknown, version: SyncProtocolVersion = CURRENT_SYNC_PROTOCOL_VERSION): boolean {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false
  const { purchasePlatform, purchasePlatformDetail, disposalMethod: method } = payload as Record<string, unknown>
  // 未升级的 v3 对未知枚举会拒绝整页。只允许兼容编码进入同步流。
  if (purchasePlatform === 'xianyu' || decodePurchasePlatform(purchasePlatform ?? null, purchasePlatformDetail) === undefined) return false
  if (version === LEGACY_SYNC_PROTOCOL_VERSION && purchasePlatformDetail !== undefined) return false
  if (version === LEGACY_SYNC_PROTOCOL_VERSION && method === 'retired') return false
  if (method != null && method !== 'retired' && !isDisposalMethod(method)) return false
  return version === LEGACY_SYNC_PROTOCOL_VERSION || readItemInventory(payload) !== null
}
