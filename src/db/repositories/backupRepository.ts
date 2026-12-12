import { ulid } from 'ulid'
import { db } from '../db'
import type { Asset, Category, Item, ItemTag, Tag } from '../../domain/types'
import type { BackupPayload } from '../../domain/backup'
import { MIGRATABLE_APP_META_KEYS } from '../../domain/backup'
import { disableInTransaction, syncRepository } from './syncRepository'
import { syncPresetAssets } from '../seed'
import { upgradeDefaultCategoriesInTransaction } from './categoryRepository'

/**
 * 备份相关的数据库读写（repositories 是唯一可直接 import db 的一层）。
 */

// 本机恢复标记不在 ZIP 迁移白名单内，也不依赖是否已配对。
const LOCAL_RESTORE_ID = 'localRestoreId'

export interface Snapshot {
  items: Item[]
  categories: Category[]
  tags: Tag[]
  itemTags: ItemTag[]
  assets: Asset[]
  appMeta: Record<string, string>
}

/** 只在本次预览期间持有，不包含配对凭据，也不进入 ZIP。 */
export interface RestoreState {
  readonly restoreId: string | null
  readonly sessionEpoch: number | null
  readonly enabled: boolean
  readonly paired: boolean
  readonly lastPulledRevision: number
  readonly queueIds: ReadonlySet<string>
  readonly deleteCount: number
}

async function readRestoreStateInTransaction(): Promise<RestoreState> {
  const [marker, session, queue] = await Promise.all([
    db.appMeta.get(LOCAL_RESTORE_ID),
    syncRepository.getState(),
    db.syncQueue.toArray(),
  ])
  return {
    restoreId: marker?.value ?? null,
    sessionEpoch: session?.sessionEpoch ?? null,
    enabled: session?.enabled ?? false,
    paired: session !== null && session.keyId !== null && session.secret !== null,
    lastPulledRevision: session?.lastPulledRevision ?? 0,
    queueIds: new Set(queue.map(entry => entry.id)),
    // 物品、分类的软删除随业务记录备份，只有单独的删除指令会随队列丢失。
    deleteCount: queue.filter(entry => entry.op === 'delete').length,
  }
}

export function readRestoreState(): Promise<RestoreState> {
  return db.transaction('r', [db.appMeta, db.syncState, db.syncQueue], readRestoreStateInTransaction)
}

function matchesPreview(current: RestoreState, expected: RestoreState): boolean {
  if (
    current.restoreId !== expected.restoreId ||
    current.sessionEpoch !== expected.sessionEpoch ||
    current.enabled !== expected.enabled ||
    current.paired !== expected.paired ||
    current.lastPulledRevision !== expected.lastPulledRevision ||
    current.deleteCount !== expected.deleteCount ||
    current.queueIds.size !== expected.queueIds.size
  ) return false
  // 再次修改同一个实体会替换队列 ID，条数可以完全不变。
  for (const id of current.queueIds) {
    if (!expected.queueIds.has(id)) return false
  }
  return true
}

/** 读取当前数据库全量快照（含软删除记录，保证备份可完整还原） */
export async function readSnapshot(): Promise<Snapshot> {
  const [items, categories, tags, itemTags, assets, metaRows] = await Promise.all([
    db.items.toArray(),
    db.categories.toArray(),
    db.tags.toArray(),
    db.itemTags.toArray(),
    db.assets.toArray(),
    db.appMeta.toArray(),
  ])

  const appMeta: Record<string, string> = {}
  for (const row of metaRows) {
    if (MIGRATABLE_APP_META_KEYS.includes(row.key as (typeof MIGRATABLE_APP_META_KEYS)[number])) {
      appMeta[row.key] = row.value
    }
  }

  return { items, categories, tags, itemTags, assets, appMeta }
}

async function replaceAllWithBackupInTransaction(payload: BackupPayload): Promise<void> {
  await Promise.all([
    db.items.clear(),
    db.categories.clear(),
    db.tags.clear(),
    db.itemTags.clear(),
    db.assets.clear(),
    db.appMeta.clear(),
  ])

  await Promise.all([
    db.items.bulkAdd(payload.items),
    db.categories.bulkAdd(payload.categories),
    db.tags.bulkAdd(payload.tags),
    db.itemTags.bulkAdd(payload.itemTags),
    db.assets.bulkAdd(payload.assets),
  ])

  // 即使没有同步会话且队列为空，成功替换也要使其他窗口的旧预览失效。
  // 标记始终由本机生成，与业务数据一起提交或回滚。
  const meta = { ...payload.appMeta, [LOCAL_RESTORE_ID]: ulid() }
  await db.appMeta.bulkAdd(Object.entries(meta).map(([key, value]) => ({ key, value })))
}

/**
 * Replace Restore：在**单个事务**内完整替换全部数据。
 *
 * 事务保证原子性：中途任何异常都会整体回滚，不会出现"清空一半"的半成品状态。
 * 调用方必须已完成全部校验并取得用户确认。
 */
export async function replaceAllWithBackup(payload: BackupPayload): Promise<void> {
  await db.transaction(
    'rw',
    [db.items, db.categories, db.tags, db.itemTags, db.assets, db.appMeta],
    () => replaceAllWithBackupInTransaction(payload),
  )
}

/** Replace Restore + 使旧同步会话失效，必须是同一个本地事务。 */
export function replaceAllWithBackupAndDisableSync(
  payload: BackupPayload,
  expected: RestoreState,
): Promise<'restored' | 'stale'> {
  return db.transaction(
    'rw',
    [
      db.items,
      db.categories,
      db.tags,
      db.itemTags,
      db.assets,
      db.appMeta,
      db.syncQueue,
      db.syncState,
    ],
    async (tx) => {
      // 必须在获得写事务之后、清空任意表之前检查，避免检查与替换之间再次插入写入。
      if (!matchesPreview(await readRestoreStateInTransaction(), expected)) return 'stale' as const
      await replaceAllWithBackupInTransaction(payload)
      // 旧备份缺少后来新增的 preset；与恢复一起提交，避免本次会话出现缺图。
      await syncPresetAssets()
      await upgradeDefaultCategoriesInTransaction(tx)
      await db.syncQueue.clear()
      await disableInTransaction(db.syncState)
      return 'restored' as const
    },
  )
}
