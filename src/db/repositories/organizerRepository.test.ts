import { beforeEach, expect, it } from 'vitest'
import { db } from '../db'
import { readSnapshot } from './backupRepository'
import { organizerRepository } from './organizerRepository'
import { itemRepository } from './itemRepository'
import { decodeItemPayload, encodeItemPayload } from '../../domain/syncPayload'
import { buildBackupArchive, readAndValidateBackup } from '../../services/backupService'

beforeEach(async () => { await db.items.clear(); await db.syncQueue.clear() })

it('空容器、嵌套容器和日历事件经备份与同步载荷往返，独立于物品计数', async () => {
  await Promise.all([organizerRepository.createContainer('客厅/抽屉'), organizerRepository.createContainer(' 客厅 / 抽屉 ')])
  await organizerRepository.createEvent('换滤芯', '2026-12-02')
  expect(await organizerRepository.containerPaths()).toEqual(['客厅','客厅/抽屉'])
  expect(await itemRepository.listActive()).toHaveLength(0)
  const event = (await organizerRepository.events())[0]!
  expect(encodeItemPayload(event, [])).toMatchObject({recordKind:'calendarEvent', scheduledOn:'2026-12-02'})
  expect(decodeItemPayload(event.id, encodeItemPayload(event, []))).toEqual(event)
  expect(decodeItemPayload(event.id, {name:'损坏',recordKind:'calendarEvent'})).toBeNull()
  const snapshot = await readSnapshot()
  expect(snapshot.items).toHaveLength(2)
  const {zip, manifest} = await buildBackupArchive(snapshot)
  expect(manifest.itemCount).toBe(0)
  const archive = await readAndValidateBackup(await zip.generateAsync({type:'uint8array'}))
  expect(archive.ok && archive.payload.items).toEqual(snapshot.items)
  await itemRepository.softDelete(event.id)
  expect(await organizerRepository.events()).toHaveLength(0)
})
