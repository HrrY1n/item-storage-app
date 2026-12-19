/** This client requests v3 and validates the version echoed by the Worker. */
export { CURRENT_SYNC_PROTOCOL_VERSION as SYNC_PROTOCOL_VERSION, validInventoryPayload } from './syncWire'
// v3 可选细分字段。旧版仍能读取 purchasePlatform，并忽略不认识的字段。
export { encodePurchasePlatform } from './purchase'
