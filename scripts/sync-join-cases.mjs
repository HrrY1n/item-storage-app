// Called by verify-form-state.mjs in disposable Edge contexts. CDP also blocks /api/*.
import assert from 'node:assert/strict'

const dialog = `document.querySelector('dialog[open][aria-label="选择同步方式"]')`
const cloud = '使用云端数据恢复此设备'
const local = '以本机数据为准'
const calls = page => page.ev('fixture.calls')
export const checkUpdateGuard = (page, expected) => page.wait(
  `import('/src/services/pwaUpdate.ts').then(m => m.getUpdateManager().getSnapshot().blocked === ${expected})`,
  'update guard ' + expected,
)

// Runs entirely inside the synthetic page. Never return codes, headers or session secrets.
async function installFixture() {
  const { db } = await import('/src/db/db.ts')
  const sync = await import('/src/services/syncService.ts')
  sync.cancelPendingLocalChangeSync()
  const mock = window.fixture = { count: 1, calls: [], pushedItems: 0 }
  mock.enterCode = () => {
    const input = document.querySelector('input[placeholder="粘贴恢复码"]')
    const code = sync.encodePairingCode(crypto.randomUUID(), 'synthetic')
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, code)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }
  mock.snapshot = async () => ({
    items: await db.items.toArray(), tags: await db.tags.toArray(), categories: await db.categories.toArray(),
    links: await db.itemTags.toArray(), queue: await db.syncQueue.toArray(), sessions: await db.syncState.count(),
    epoch: (await db.syncState.get('sync'))?.sessionEpoch,
  })
  mock.failCommit = () => {
    const fail = () => { throw new Error('synthetic join failure') }
    db.syncState.hook('creating', fail)
    mock.enableCommit = () => db.syncState.hook('creating').unsubscribe(fail)
  }
  const original = window.fetch
  window.fetch = async (url, init) => {
    const target = new URL(url instanceof Request ? url.url : url, location.href)
    if (!target.pathname.startsWith('/api/')) return original(url, init)
    const endpoint = target.pathname.replace('/api/sync/', '')
    mock.calls.push(endpoint)
    if (mock.hold === endpoint) await new Promise(resolve => { mock.release = resolve })
    if (mock.fail === endpoint) return new Response('{}', { status: 503 })
    if (mock.errorStatus) return Response.json({ error: mock.errorStatus === 409 ? 'sync-space-already-exists' : 'synthetic-error' }, { status: mock.errorStatus })
    const ok = data => Response.json({ protocolVersion: 3, ...data })
    if (endpoint === 'bootstrap') return ok({ ok: true, keyId: JSON.parse(init.body).keyId })
    if (endpoint === 'status') return ok({ recordCount: mock.count, currentRevision: mock.count })
    if (endpoint === 'push') {
      const { changes } = JSON.parse(init.body)
      mock.pushedItems += changes.filter(c => c.entity === 'item').length
      return ok({ accepted: changes.length, acceptedQueueIds: changes.map(c => c.queueId), currentRevision: 1,
        ignored: [], dedupDirectives: [], authoritativeChanges: [], conflicts: [] })
    }
    if (endpoint === 'pull') {
      const after = Number(target.searchParams.get('after'))
      const changes = after || !mock.count ? [] : [{ revision: 1, entity: 'tag', entityId: 'cloud-only',
        clientUpdatedAt: '2026-01-01T00:00:00Z', deletedAt: null, deviceId: 'other', payload: { name: '云端标签' } }]
      return ok({ changes, nextRevision: changes.length ? 1 : after, hasMore: false })
    }
    return new Response('{}', { status: 503 })
  }
}

async function openJoin(page, count = 1) {
  await page.ev(`fixture.count = ${count}; fixture.enterCode()`)
  await checkUpdateGuard(page, true)
  await page.click('连接')
  await page.wait(`${dialog}?.innerText.includes('云端有 ${count} 条记录')`, 'direction choice')
  assert.equal(await page.ev('document.activeElement.textContent'), '取消')
  const text = await page.ev(`${dialog}.innerText`)
  for (const label of [cloud, local, '照片和贴纸', '仅同步引用']) assert(text.includes(label))
  if (count) assert(text.includes('先清空本机') && text.includes('待同步改动'))
  await checkUpdateGuard(page, true)
}

async function layout(page, width, height, name) {
  await page.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:true})
  await page.ev(`Promise.all(${dialog}.getAnimations({subtree:true}).map(a => a.finished)).then(() => true)`)
  const accessible = await page.ev(`(() => {
    const box = ${dialog}, region = box.querySelector('section')
    const buttons = [...box.querySelectorAll('button')]
    const reached = buttons.every(button => {
      button.scrollIntoView({block:'nearest', behavior:'instant'})
      const r = button.getBoundingClientRect()
      return r.height >= 44 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
        document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)?.closest('button') === button
    })
    region.scrollTop = innerHeight < 300 ? region.scrollHeight : 0
    return reached && buttons.length === 3 && region.scrollWidth <= region.clientWidth + 1
  })()`)
  assert(accessible, name)
  await page.shot(name)
}

export async function verifyJoin({ test, seed, escapeDialog }) {
  async function prepare(page, viaHome = false) {
    page.sensitive = true
    await page.nav(viaHome ? '/' : '/settings')
    if (viaHome) {
      await page.ev(`document.querySelector('a[aria-label="设置"]').click()`)
      await page.wait(`location.pathname === '/settings' && !!document.querySelector('input[placeholder="粘贴恢复码"]')`, 'opened settings from home')
    }
    await seed(page)
    await page.ev(`(${installFixture.toString()})()`)
    await checkUpdateGuard(page, false)
    assert(await page.ev(`document.body.innerText.includes('照片和贴纸文件只保存在本机')`))
    const before = await page.ev('fixture.snapshot()')
    assert(before.sessions === 0 && before.queue.length > 0)
    return before
  }
  const scrim = page => page.ev(`${dialog}.querySelector('.dialog-scrim').click()`)
  const nativeCancel = page => page.ev(`${dialog}.dispatchEvent(new Event('cancel',{cancelable:true}))`)
  const dismissals = [page => page.click('取消', 'dialog button'), scrim, escapeDialog, nativeCancel]

  await test('existing space switches to recovery without overwriting or starting sync', async page => {
    const before = await prepare(page)
    const selected = `document.querySelector('[role=radiogroup][aria-label="云端同步方式"] [aria-checked=true]')?.textContent`
    assert.equal(await page.ev(selected), '恢复码连接')
    assert(await page.ev(`!document.activeElement.matches('input')`))
    await page.click('首次创建')
    assert.deepEqual(await calls(page), [])
    await page.ev(`fixture.errorStatus = 409; fixture.hold = 'bootstrap'
      const submit = [...document.querySelectorAll('button')].find(b => b.textContent === '创建并同步')
      submit.click(); submit.click()`)
    await page.wait('!!fixture.release', 'registering')
    await checkUpdateGuard(page, true)
    await page.ev('fixture.release()')
    await page.wait(`document.querySelector('[role=alert]')?.textContent.includes('云端空间已存在')`, 'existing space hint')
    assert.equal(await page.ev(selected), '恢复码连接')
    assert(await page.ev(`document.body.innerText.includes('查看恢复码') && !document.body.innerText.includes('检查网络') && !document.activeElement.matches('input')`))
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    await page.ev('fixture.errorStatus = 0')
    await openJoin(page)
    await page.click('取消', 'dialog button')
    await checkUpdateGuard(page, false)
    assert.deepEqual(await calls(page), ['bootstrap', 'status'])
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    return { singleCreate:true, recoveryOffered:true, unchanged:true }
  })

  await test('setup errors keep the recovery code private and never write or sync', async page => {
    const before = await prepare(page)
    await page.fill('input[aria-label="恢复码"]', 'invalid')
    await page.click('连接')
    const notice = `document.querySelector('#sync-notice')?.textContent`
    assert(await page.ev(`${notice}.includes('格式不正确')`))
    assert.deepEqual(await calls(page), [])
    await page.ev(`fixture.enterCode(); Object.defineProperty(navigator,'onLine',{value:false,configurable:true}); window.dispatchEvent(new Event('offline'))`)
    await page.wait(`document.body.innerText.includes('当前离线') && document.querySelector('button[type=submit]').disabled`, 'offline')
    await page.ev(`delete navigator.onLine; window.dispatchEvent(new Event('online'))`)
    await page.wait(`!document.querySelector('button[type=submit]').disabled`, 'back online')
    for (const [status, message] of [[401,'恢复码无效'],[429,'过于频繁'],[503,'暂时不可用'],[426,'版本不兼容']]) {
      await page.ev(`fixture.errorStatus = ${status}`)
      await page.click('连接')
      await page.wait(`${notice}?.includes('${message}')`, 'recovery notice '+status)
      assert(await page.ev(`document.querySelector('input[aria-label=恢复码]').value.length > 0 && !document.body.innerText.includes('synthetic-error')`))
    }
    await page.click('首次创建')
    for (const [status, message] of [[503,'暂时不可用'],[429,'过于频繁'],[426,'版本不兼容']]) {
      await page.ev(`fixture.errorStatus = ${status}`)
      await page.click('创建并同步')
      await page.wait(`${notice}?.includes('${message}')`, 'creation notice '+status)
    }
    assert.deepEqual(await calls(page), [...Array(4).fill('status'), ...Array(3).fill('bootstrap')])
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    return { localValidation:true, offline:true, distinctErrors:true, unchanged:true }
  })

  await test('a confirmed space can reconnect by code after a local save failure', async page => {
    const before = await prepare(page)
    await page.ev('fixture.count = 0; fixture.failCommit()')
    await page.click('首次创建')
    await page.click('创建并同步')
    await page.wait(`document.body.innerText.includes('本机未能保存连接')`, 'registration succeeded but local write failed')
    await checkUpdateGuard(page, true)
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    assert.deepEqual(await calls(page), ['bootstrap'])
    assert(await page.ev(`(async () => {
      const { parsePairingCode } = await import('/src/services/syncService.ts')
      const value = document.querySelector('input[aria-label=恢复码]').value
      return !!parsePairingCode(value) && document.body.innerText.includes(value) &&
        [...document.querySelectorAll('button')].find(b => b.textContent === '首次创建').disabled
    })()`))
    await page.ev('fixture.enableCommit()')
    await page.click('连接')
    await page.wait(`${dialog}?.innerText.includes('云端有 0 条记录')`, 'reuse issued code')
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    await page.click(local, 'dialog button')
    await page.wait(`!${dialog} && document.body.innerText.includes('已连接云端')`, 'recovered from local failure')
    const after = await page.ev('fixture.snapshot()')
    assert.deepEqual(after.items, before.items)
    assert.equal(after.epoch, 1)
    assert.equal((await calls(page)).filter(name => name === 'bootstrap').length, 1)
    assert.equal(await page.ev('fixture.pushedItems'), 1)
    await checkUpdateGuard(page, false)
    return { rolledBack:true, recoveryOffered:true, registeredOnce:true, itemsKept:true }
  })

  await test('created space survives failed first upload and retries without registering again', async page => {
    const before = await prepare(page)
    await page.ev("fixture.fail = 'push'; fixture.count = 0")
    await page.click('首次创建')
    await page.click('创建并同步')
    await page.wait(`document.body.innerText.includes('首次同步未完成') && document.body.innerText.includes('我已保存恢复码')`, 'retry existing space')
    await checkUpdateGuard(page, true)
    const pending = await page.ev('fixture.snapshot()')
    assert.equal(pending.epoch, 1)
    assert(pending.queue.length > 0)
    assert.deepEqual(pending.items, before.items)
    await page.ev(`Object.defineProperty(navigator,'onLine',{value:false,configurable:true}); window.dispatchEvent(new Event('offline'))`)
    await page.wait(`document.body.innerText.includes('离线 · ${pending.queue.length} 项待同步')`, 'offline pending count')
    await page.ev(`delete navigator.onLine; window.dispatchEvent(new Event('online'))`)
    await page.wait(`document.body.innerText.includes('云端服务暂时不可用')`, 'failed attempt on reconnect')
    assert(await page.ev(`import('/src/services/syncService.ts').then(async m => document.body.innerText.includes(await m.currentPairingCode()))`))
    await page.click('我已保存恢复码')
    await checkUpdateGuard(page, false)
    await page.ev('fixture.fail = null')
    await page.click('立即同步')
    await page.wait(`document.body.innerText.includes('同步完成')`, 'first sync retried')
    const after = await page.ev('fixture.snapshot()')
    // 首次上传也会包含预设分类。首次和联网重试失败后，手动同步必须按原批量完整发送。
    const batchSize = await page.ev("import('/src/features/sync/syncLimits.ts').then(m => m.SYNC_PUSH_BATCH_SIZE)")
    const batches = Math.ceil(pending.queue.length / batchSize)
    assert.deepEqual(await calls(page), ['bootstrap', 'push', 'push', ...Array(batches).fill('push'), 'pull'])
    assert.equal(await page.ev('fixture.pushedItems'), 1)
    assert.deepEqual(after.items, before.items)
    assert.equal(after.epoch, 1)
    assert(!after.queue.length)
    return { registeredOnce:true, itemsKept:true, syncRetried:true }
  })

  await test('joining never writes or uploads on cancel, backdrop, Escape or native cancel', async page => {
    const before = await prepare(page)
    for (const dismiss of dismissals) {
      await openJoin(page)
      if (dismiss === dismissals[0]) {
        await layout(page, 320, 568, 'join-narrow')
        await layout(page, 568, 246, 'join-landscape')
      }
      await dismiss(page)
      await page.wait(`!${dialog}`, 'cancelled join')
      await checkUpdateGuard(page, false)
      assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    }
    assert.deepEqual(await calls(page), Array(4).fill('status'))
    return { cancelled:4, credentialsWritten:false, queueUnchanged:true, uploads:0, downloads:0, shortScreen:true }
  })

  await test('empty cloud at validation or confirmation cannot clear local data', async page => {
    const before = await prepare(page)
    await openJoin(page, 0)
    await layout(page, 320, 568, 'join-empty')
    assert(await page.ev(`${dialog}.querySelector('button').disabled`))
    await page.ev(`${dialog}.querySelector('button').click()`)
    await page.click('取消', 'dialog button')
    await openJoin(page)
    await page.ev('fixture.count = 0')
    await page.click(cloud, 'dialog button')
    await page.wait(`${dialog}?.querySelector('button').disabled && ${dialog}.innerText.includes('云端暂无记录')`, 'cloud emptied')
    await page.click('取消', 'dialog button')
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    assert.deepEqual(await calls(page), ['status', 'status', 'status'])
    return { emptyDisabled:true, emptiedAfterValidationBlocked:true }
  })

  await test('leaving settings during the second status check invalidates consent', async page => {
    const before = await prepare(page, true)
    await openJoin(page)
    await page.ev(`fixture.hold = 'status'`)
    await page.click(cloud, 'dialog button')
    await page.wait(`!!fixture.release && fixture.calls.length === 2`, 'waiting for second status')
    await page.ev('history.back()')
    await page.wait(`location.pathname === '/' && !!document.querySelector('a[aria-label="设置"]') && !${dialog}`, 'returned to overview')
    await checkUpdateGuard(page, false)
    await page.ev('fixture.release()')
    await new Promise(resolve => setTimeout(resolve, 350))
    assert.deepEqual(await calls(page), ['status', 'status'])
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    return { leftSettings:true, credentialsWritten:false, unchanged:true, uploads:0, downloads:0 }
  })

  await test('explicit cloud choice locks both directions until download finishes', async page => {
    const before = await prepare(page)
    await openJoin(page)
    await page.ev(`fixture.fail = 'status'`)
    await page.click(cloud, 'dialog button')
    await page.wait(`${dialog}?.innerText.includes('无法核对')`, 'failed status check')
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    await page.ev(`fixture.fail = null; fixture.hold = 'pull'
      const [cloud, local] = ${dialog}.querySelectorAll('button')
      cloud.click(); local.click(); cloud.click()`)
    await page.wait(`fixture.calls.includes('pull') && ${dialog}?.querySelectorAll('button:disabled').length === 3`, 'locked join')
    await page.ev(`${dialog}.querySelector('[data-modal-autofocus]').click()`)
    await scrim(page)
    assert(await page.ev(`!!${dialog}`), 'backdrop while busy')
    await escapeDialog(page)
    assert(await page.ev(`!!${dialog}`), 'Escape while busy')
    await nativeCancel(page)
    assert(await page.ev(`!!${dialog}`))
    await checkUpdateGuard(page, true)
    await page.ev('fixture.release()')
    await page.wait(`!${dialog} && document.body.innerText.includes('已用云端数据恢复此设备')`, 'cloud pull succeeded')
    const after = await page.ev('fixture.snapshot()')
    assert.equal(after.epoch, 1)
    assert(!after.items.length && !after.queue.length && after.tags.some(tag => tag.id === 'cloud-only'))
    assert.deepEqual(await calls(page), ['status', 'status', 'status', 'pull'])
    await checkUpdateGuard(page, false)
    return { failedCheckSafe:true, blockedDismissals:true, singleCommit:true, noPush:true, downloaded:true }
  })

  await test('first cloud download failure retries sync without clearing the device twice', async page => {
    await prepare(page)
    await openJoin(page)
    await page.ev(`fixture.fail = 'pull'`)
    await page.click(cloud, 'dialog button')
    await page.wait(`!${dialog} && document.body.innerText.includes('下载未完成')`, 'failed cloud pull')
    const first = await page.ev('fixture.snapshot()')
    assert(!first.items.length && !first.queue.length && first.epoch === 1)
    await page.ev('fixture.fail = null')
    await page.click('立即同步')
    await page.wait(`document.body.innerText.includes('同步完成')`, 'cloud retry')
    const after = await page.ev('fixture.snapshot()')
    assert.equal(after.epoch, first.epoch)
    assert(after.tags.some(tag => tag.id === 'cloud-only'))
    assert.deepEqual(await calls(page), ['status', 'status', 'pull', 'pull'])
    return { singleCommit:true, resumedDownload:true, uploads:0 }
  })

  await test('local choice rolls back on commit failure and retries network without rejoining', async page => {
    const before = await prepare(page)
    await openJoin(page)
    await page.ev('fixture.failCommit()')
    await page.click(local, 'dialog button')
    await page.wait(`${dialog}?.innerText.includes('连接失败')`, 'pairing transaction failed')
    assert.deepEqual(await page.ev('fixture.snapshot()'), before)
    assert.deepEqual(await calls(page), ['status'])
    await page.ev(`fixture.enableCommit(); fixture.fail = 'push'
      const [cloud, local] = ${dialog}.querySelectorAll('button')
      local.click(); local.click(); cloud.click()`)
    await page.wait(`!${dialog} && document.body.innerText.includes('请点「立即同步」重试')`, 'post-commit error')
    const pending = await page.ev('fixture.snapshot()')
    assert.deepEqual(pending.items, before.items)
    assert(pending.queue.length > 0 && pending.epoch === 1)
    assert.deepEqual(await calls(page), ['status', 'push'])
    await page.ev('fixture.fail = null')
    await page.click('立即同步')
    await page.wait(`document.body.innerText.includes('同步完成')`, 'retry succeeded')
    const after = await page.ev('fixture.snapshot()')
    assert.deepEqual(after.items, before.items)
    assert(after.epoch === 1 && !after.queue.length && after.tags.some(tag => tag.id === 'cloud-only'))
    assert.equal(await page.ev('fixture.pushedItems'), 1)
    return { transactionRolledBack:true, retryPreservedItems:true, localItemUploadedOnce:true, epoch:after.epoch }
  })

  await test('copy waits for clipboard success and reports denied or unavailable clipboard', async page => {
    await prepare(page)
    await openJoin(page, 0)
    await page.click(local, 'dialog button')
    await page.wait(`!${dialog} && document.body.innerText.includes('查看恢复码')`, 'local choice on empty cloud')
    await page.click('查看恢复码')
    await checkUpdateGuard(page, true)
    await page.ev(`Object.defineProperty(navigator, 'clipboard', {configurable:true, value:{
      writeText: () => new Promise(resolve => {fixture.copied = resolve})
    }}); true`)
    await page.click('复制')
    assert(await page.ev(`!!fixture.copied && !document.body.innerText.includes('恢复码已复制')`))
    await page.ev('fixture.copied()')
    await page.wait(`document.body.innerText.includes('恢复码已复制')`, 'clipboard succeeded')
    await page.ev(`navigator.clipboard.writeText = async () => {throw new DOMException('denied', 'NotAllowedError')}; true`)
    await page.click('复制')
    await page.wait(`document.body.innerText.includes('手动复制')`, 'clipboard denied')
    await page.ev(`Object.defineProperty(navigator, 'clipboard', {configurable:true, value:undefined}); true`)
    await page.wait(`!document.body.innerText.includes('手动复制')`, 'prior toast expired')
    await page.click('复制')
    await page.wait(`document.body.innerText.includes('手动复制')`, 'clipboard missing')
    await page.click('收起')
    await checkUpdateGuard(page, false)
    return { waitsForWrite:true, deniedFallback:true, unavailableFallback:true }
  })

  await test('ZIP export defers background updates until generation finishes', async page => {
    await prepare(page)
    await page.ev(`(async () => {
      const {db} = await import('/src/db/db.ts')
      const readItems = db.items.toArray.bind(db.items)
      db.items.toArray = async () => {
        await new Promise(resolve => { fixture.exportReady = resolve })
        return readItems()
      }
      HTMLAnchorElement.prototype.click = () => { fixture.download = true }
    })()`)
    await page.click('导出备份')
    await page.wait('!!fixture.exportReady', 'export started')
    await checkUpdateGuard(page, true)
    await page.ev('fixture.exportReady()')
    await page.wait('!!fixture.download', 'generated synthetic ZIP')
    await checkUpdateGuard(page, false)
    return { deferredDuringExport:true, guardReleased:true }
  })
}
