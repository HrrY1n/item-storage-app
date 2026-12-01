import { readItemInventory } from './itemInventory'
import { isDisposalMethod } from './lifecycle'

/** Wire contract shared by the browser client and the Worker. */
export const SYNC_PROTOCOL_VERSION = 3

/** Old D1 records may omit optional fields. Both peers reject an explicitly invalid value. */
export function validInventoryPayload(payload: unknown): boolean {
  if (readItemInventory(payload) === null) return false
  const method = (payload as Record<string, unknown>).disposalMethod
  return method === undefined || method === null || isDisposalMethod(method)
}
