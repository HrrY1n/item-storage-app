import { beforeEach, expect, it } from 'vitest'
import { db } from '../db'
import { readSnapshot } from './backupRepository'
import { organizerRepository } from './organizerRepository'
import { itemRepository } from './itemRepository'
import { decodeItemPayload, encodeItemPayload } from '../../domain/syncPayload'
import { buildBackupArchive, readAndValidateBackup } from '../../services/backupService'
import { makeItem } from '../../test/fixtures'

beforeEach(async () => { await db.items.clear(); await db.syncQueue.clear() })

it('保留已有容器和日历事件的备份与同步记录，两者都不计入物品', async () => {
  const legacyContainer = makeItem({
    id: 'container:客厅/抽屉', recordKind: 'container', name: '抽屉', categoryId: '', containerPath: '客厅/抽屉',
  })
  await db.items.add(legacyContainer)
  await organizerRepository.createEvent('换滤芯', '2026-12-02')
  expect(await itemRepository.listActive()).toHaveLength(0)
  expect(await itemRepository.getActive(legacyContainer.id)).toBeUndefined()
  expect(decodeItemPayload(legacyContainer.id, encodeItemPayload(legacyContainer, []))).toEqual(legacyContainer)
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
