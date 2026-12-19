// Project-local Edge :9222 and Vite :5173. Disposable fixtures only; all API requests are intercepted.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { checkUpdateGuard, verifyJoin } from './sync-join-cases.mjs'
import { verifyOrganizing } from './organizing-cases.mjs'
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:5173', CDP = `http://127.0.0.1:${process.env.EDGE_TEST_PORT ?? '9222'}`
const OUT = process.env.VERIFY_OUTPUT ?? '.tmp/form-state-verification'
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const observations = [], exceptions = [], requests = []
class Session {
  id = 0; pending = new Map()
  dialogs = []; acceptDialog = true
  constructor(ws) {
    this.ws = ws
    ws.addEventListener('message', event => {
      const data = JSON.parse(event.data)
      if (data.method === 'Runtime.exceptionThrown') exceptions.push(data.params.exceptionDetails.text)
      if (data.method === 'Page.javascriptDialogOpening') {
        this.dialogs.push(data.params.type)
        void this.send('Page.handleJavaScriptDialog', { accept: this.acceptDialog })
      }
      if (data.method === 'Fetch.requestPaused') {
        requests.push(new URL(data.params.request.url).pathname)
        void this.send('Fetch.fulfillRequest', { requestId: data.params.requestId, responseCode: 503, responseHeaders: [{ name: 'Content-Type', value: 'application/json' }], body: Buffer.from('{"error":"audit-local-only"}').toString('base64') })
      }
      const item = this.pending.get(data.id)
      if (!item) return
      clearTimeout(item.timer); this.pending.delete(data.id)
      data.error ? item.reject(new Error(JSON.stringify(data.error))) : item.resolve(data.result)
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP timeout: ' + method)), 15000)
      this.pending.set(id, { resolve, reject, timer })
      this.ws.send(JSON.stringify({ id, method, params }))
    })
  }
  async ev(expression) {
    const result = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    assert(!result.exceptionDetails, result.exceptionDetails?.exception?.description)
    return result.result?.value
  }
  async wait(expression, label) {
    for (let i = 0; i < 80; i++) { if (await this.ev(expression)) return; await pause(50) }
    throw new Error('Not ready: ' + label)
  }
  async nav(route) {
    await this.send('Page.navigate', { url: BASE + route })
    await this.wait(`!!document.querySelector('main')`, route)
    await pause(500)
  }
  async click(text, selector = 'button') {
    assert(await this.ev(`(() => { const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.trim().startsWith(${JSON.stringify(text)})); if (!el || el.disabled) return false; el.click(); return true; })()`), 'Action missing: ' + text)
    await pause(150)
  }
  async fill(selector, text) {
    assert(await this.ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.focus(); el.select(); return true; })()`))
    await this.send('Input.insertText', { text })
    await pause(100)
  }
  async shot(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(`${OUT}/${name}.png`, Buffer.from(data, 'base64'))
  }
}
async function connect(url) {
  const ws = new WebSocket(url)
  await new Promise((resolve, reject) => { ws.addEventListener('open', resolve, { once: true }); ws.addEventListener('error', reject, { once: true }) })
  return new Session(ws)
}
const version = await (await fetch(CDP + '/json/version')).json()
const browser = await connect(version.webSocketDebuggerUrl)
async function test(label, fn) {
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
  let page
  try {
    const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
    const target = (await (await fetch(CDP + '/json/list')).json()).find(target => target.id === targetId)
    page = await connect(target.webSocketDebuggerUrl)
    await page.send('Page.enable'); await page.send('Runtime.enable')
    await page.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*' }] })
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
    await page.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    const result = await fn(page)
    observations.push({ label, ...result })
    await writeFile(OUT + '/results-progress.json', JSON.stringify({observations, exceptions, interceptedApiPaths:requests}, null, 2))
    console.log(JSON.stringify({ label, ...result }))
  } catch (error) {
    if (!page?.sensitive) await page?.shot('failure').catch(() => {})
    throw error
  } finally {
    page?.ws.close()
    await browser.send('Target.disposeBrowserContext', { browserContextId })
  }
}
const seed = (page, quantity) => page.ev(`(async () => {
  const { db } = await import('/src/db/db.ts');
  const { itemRepository } = await import('/src/db/repositories/itemRepository.ts');
  const category = (await db.categories.toArray()).find(category => category.parentId && !category.deletedAt);
  const item = await itemRepository.create({ name: '审计夹具', ...${JSON.stringify({quantity})}, categoryId: category.id, iconAssetId: 'preset-other', note: '', tagIds: [], status: 'owned', containerPath: '测试房间/抽屉', purchaseDate: '2026-10-20', purchasePriceCents: 12345, additionalCostCents: null, purchasePlatform: null, warrantyExpiresAt: null, disposedAt: null, disposalMethod: null, salePriceCents: null, disposalNote: null });
  return item.id;
})()`)
const item = (page, id) => page.ev(`import('/src/db/db.ts').then(({db}) => db.items.get(${JSON.stringify(id)}))`)
const captureIosHaptics = page => page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
  window.CapacitorCustomPlatform = { name: 'ios' };
  window.hapticEvents = [];
  window.Capacitor = {
    PluginHeaders: [{name:'ItemTools', methods:[{name:'haptic',rtype:'promise'}]}],
    async nativePromise(plugin, method, input) {
      if (plugin === 'ItemTools' && method === 'haptic') window.hapticEvents.push(input.kind);
    }
  };
` })
async function captureNativeTabs(page) {
  await captureIosHaptics(page)
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const cap = window.Capacitor;
    cap.PluginHeaders.push({name:'ItemTabBar', methods:[
      {name:'addListener'}, {name:'removeListener'}, {name:'setState', rtype:'promise'}
    ]});
    let nextListener = 0;
    const listeners = new Map();
    window.tabStates = [];
    window.pressTab = id => listeners.forEach(listener => listener({id}));
    cap.nativeCallback = (plugin, method, input, listener) => {
      if (plugin !== 'ItemTabBar' || input.eventName !== 'action') return;
      if (method === 'removeListener') { listeners.delete(input.callbackId); return; }
      if (method !== 'addListener') return;
      const id = String(++nextListener);
      listeners.set(id, listener);
      return id;
    };
    const nativePromise = cap.nativePromise;
    cap.nativePromise = async (plugin, method, input) => {
      if (plugin !== 'ItemTabBar') return nativePromise(plugin, method, input);
      if (method === 'setState') {
        if (input.visible && window.rejectNativeTabs) throw new Error('Synthetic native bridge failure');
        window.tabStates.push({...input, dialogOpen: !!document.querySelector('body > dialog[open]')});
        return {supported:true};
      }
    };
  ` })
}
await mkdir(OUT, { recursive: true })
const field = 'input[aria-label="物品名称"]'
const amount = 'input[placeholder^="0.00"]'
const state = page => page.ev(`import('/src/db/repositories/syncRepository.ts').then(async ({syncRepository}) => {const s = await syncRepository.getState(); return {enabled:s.enabled, credentialsCleared:s.secret === null && s.keyId === null};})`)
const enable = page => page.ev(`import('/src/db/repositories/syncRepository.ts').then(async ({syncRepository}) => {
  await syncRepository.initCredentials('synthetic-audit-secret-000000000000000000', 'audit-key', {enabled:true})
})`)
const offline = page => page.send('Page.addScriptToEvaluateOnNewDocument', {
  source:`Object.defineProperty(navigator, 'onLine', {value:false})`,
})
const preview = `document.querySelector('dialog[open][aria-label="恢复后将替换当前数据"]')`
const expired = `document.querySelector('dialog[open][aria-label="备份预览已过期"]')`
const restoreState = page => page.ev(`(async () => {
  const {db} = await import('/src/db/db.ts')
  const {syncRepository} = await import('/src/db/repositories/syncRepository.ts')
  const session = await syncRepository.getState()
  return { items:await db.items.toArray(), queue:await db.syncQueue.toArray(),
    epoch:session?.sessionEpoch, enabled:session?.enabled, paired:!!session?.keyId && !!session?.secret }
})()`)

async function chooseBackup(page, variant = 'original') {
  await page.ev(`(async () => {
    const {readSnapshot} = await import('/src/db/repositories/backupRepository.ts')
    const {exportBackup} = await import('/src/services/backupService.ts')
    const snapshot = await readSnapshot()
    const variant = ${JSON.stringify(variant)}
    if (variant !== 'original') snapshot.items[0].name = '备份中的物品'
    if (variant === 'missing') Object.assign(snapshot.items[0], {
      sourceType:'from_photo', iconAssetId:'lost-cover', photoAssetIds:['lost-cover']
    })
    const {blob, fileName} = await exportBackup(snapshot)
    const transfer = new DataTransfer()
    transfer.items.add(new File([blob], fileName, {type:'application/zip'}))
    const input = document.querySelector('input[type="file"]')
    input.files = transfer.files
    input.dispatchEvent(new Event('change', {bubbles:true}))
  })()`)
  await page.wait(`!!${preview}`, 'restore confirmation')
  await checkUpdateGuard(page, true)
  const text = await page.ev(`${preview}.innerText`)
  for (const part of ['备份于', '物品 1', '分类', '标签', '替换本机数据', '关闭同步', '清空待同步队列', '删除指令']) {
    assert(text.includes(part), 'Missing warning: ' + part)
  }
  assert(!text.includes('导出备份'))
  if (variant === 'missing') {
    assert(text.includes('1 张图片缺失') && text.includes('仍要恢复'))
  } else {
    assert(!text.includes('图片缺失'))
  }
  return text
}

async function checkPreviewLayout(page, width, height, name) {
  await page.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor:1, mobile:true})
  await pause(300)
  const layout = await page.ev(`(() => {
    const dialog = ${preview}
    const region = dialog.querySelector('section')
    region.scrollTop = region.scrollHeight
    const buttons = [...dialog.querySelectorAll('button')]
    const reachable = buttons.every(button => {
      const r = button.getBoundingClientRect()
      return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 44 &&
        document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('button') === button
    })
    return { width:innerWidth, height:innerHeight, buttons:buttons.length, reachable,
      readable:region.clientHeight > 0 && region.scrollWidth <= region.clientWidth + 1 &&
        region.scrollTop + region.clientHeight >= region.scrollHeight - 1,
      scrolled:region.scrollTop > 0 }
  })()`)
  assert.deepEqual(layout, {width, height, buttons:2, reachable:true, readable:true, scrolled:height < 300})
  await page.shot(name)
}

async function escapeDialog(page) {
  for (const type of ['keyDown', 'keyUp']) {
    await page.send('Input.dispatchKeyEvent', {type, key:'Escape', code:'Escape', windowsVirtualKeyCode:27})
  }
}

async function tapButtons(page, ...indexes) {
  await page.send('Emulation.setTouchEmulationEnabled', {enabled:true})
  const points = await page.ev(`[...${preview}.querySelectorAll('button')].map(button => {
    const r = button.getBoundingClientRect()
    return {x:r.x + r.width / 2, y:r.y + r.height / 2}
  })`)
  for (const index of indexes) {
    await page.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[points[index]]})
    await page.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]})
  }
}

// Hold only the synthetic context's replace transaction, so the busy state is deterministic.
const holdRestore = page => page.ev(`(async () => {
  const {db} = await import('/src/db/db.ts')
  const transaction = db.transaction
  const gate = new Promise(resolve => { window.releaseRestore = resolve })
  window.restoreCalls = 0
  db.transaction = function (mode, tables, ...rest) {
    if (mode === 'rw' && Array.isArray(tables) && tables.includes(db.items) && tables.includes(db.syncState)) {
      window.restoreCalls++
      return gate.then(() => transaction.call(this, mode, tables, ...rest))
    }
    return transaction.call(this, mode, tables, ...rest)
  }
})()`)

try {
  await verifyOrganizing({ test, field, pause })
  await test('purchase source stays a draft across nested dismissals and saves on the original item', async page => {
    const resize = (width, height) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor:1, mobile:true })
    const picker = 'dialog[open][aria-label="购买来源"]'
    const trigger = 'button[aria-label="选择购买来源"]'
    const options = picker + ' .purchase-options button'
    const open = async () => {
      await page.wait(`!!document.querySelector('${trigger}')`, 'purchase source trigger')
      await page.ev(`document.querySelector('${trigger}').scrollIntoView({block:'center',behavior:'instant'})`)
      await page.click('', trigger)
      await page.wait(`!!document.querySelector('${options}')`, 'source options')
      await pause(420)
      return page.ev(`[...document.querySelectorAll('${options}')].map(b => [b.textContent, b.querySelector('svg').innerHTML])`)
    }
    const finish = async action => {
      await page.click(action, picker + ' header button')
      await page.wait(`!document.querySelector('${picker}')`, 'source sheet closed')
    }
    const selected = () => page.ev(`document.querySelector('${options}[aria-pressed=true]').textContent`)
    await page.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-color-scheme',value:'light'}]})
    await resize(375,667)
    await page.nav('/settings')
    const id = await seed(page, 3)
    await page.ev(`import('/src/db/db.ts').then(({db}) => db.items.update('${id}', {purchasePlatform:'aihuishou'}))`)
    const before = await restoreState(page)
    await page.nav('/items/new')
    const choices = await open()
    assert.deepEqual(choices.map(([name]) => name), ['未填写','京东','淘宝','拼多多','闲鱼','转转','爱回收','其他'])
    assert.equal(await selected(), '未填写')
    await page.click('闲鱼', options)
    await pause(220)
    await page.shot('new-platform')
    await finish('取消')
    await page.nav('/items/' + id + '/edit')
    assert.deepEqual(await open(), choices)
    assert.equal(await selected(), '爱回收')
    await page.click('闲鱼', options)
    await pause(220)
    await page.shot('edit-platform')
    await finish('取消')
    assert.deepEqual(await restoreState(page), before)
    for (const [w,h] of [[320,568],[667,375]]) {
      await resize(w,h)
      await page.send('Emulation.setEmulatedMedia', {features:[{name:'prefers-color-scheme',value:'dark'}]})
      assert.deepEqual(await open(), choices)
      assert.equal(await selected(), '爱回收')
      await page.click('闲鱼', options)
      await pause(230)
      assert.equal(await selected(), '闲鱼')
      assert(await page.ev(`[...document.querySelectorAll('${picker} button')].every(b=>{
        const r=b.getBoundingClientRect()
        return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && r.height>=44 &&
          b.scrollWidth<=b.clientWidth+1 && b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
      })`), 'source buttons reachable at ' + w)
      await page.shot('edit-platform-' + w)
      await finish(w === 320 ? '取消' : '完成')
    }
    await resize(375,667)
    await open()
    assert.equal(await selected(), '闲鱼')
    await page.click('未填写', options)
    await finish('取消')
    assert.deepEqual(await restoreState(page), before)
    await page.click('保存', 'header button')
    await page.wait(`!location.pathname.endsWith('/edit') && document.body.innerText.includes('闲鱼')`, 'source visible in details')
    const saved = await item(page,id)
    const original = before.items.find(record => record.id === id)
    for (const key of ['id','name','quantity','containerPath','categoryId','purchaseDate','purchasePriceCents','iconAssetId']) {
      assert.deepEqual(saved[key],original[key],key)
    }
    assert.equal(saved.purchasePlatform,'xianyu')
    await page.nav('/items/' + id + '/edit')
    await open()
    assert.equal(await selected(), '闲鱼')
    await page.click('未填写', options)
    await finish('完成')
    assert.equal((await item(page,id)).purchasePlatform,'xianyu')
    await page.click('保存', 'header button')
    await page.wait(`!location.pathname.endsWith('/edit')`, 'save cleared source')
    assert.equal((await item(page,id)).purchasePlatform,null)
    return {sameIcons:true,unchangedBeforeSave:true,narrowAndLandscape:true,reopened:true,cleared:true}
  })
  await test('edit uses the creation picker and saves a nested category only on explicit save', async page => {
    await page.send('Emulation.setDeviceMetricsOverride', {width:320, height:568, deviceScaleFactor:1, mobile:true})
    await page.nav('/settings')
    const id = await seed(page, 3)
    const nested = await page.ev(`(async () => {
      const {categoryRepository} = await import('/src/db/repositories/categoryRepository.ts')
      const shoes = (await categoryRepository.listActive()).find(c => c.name === '鞋履')
      return (await categoryRepository.create('跑步鞋', shoes.id)).id
    })()`)
    const picker = 'dialog[open][aria-label="分类"]'
    const trigger = 'button[aria-label="选择分类"]'
    const openPicker = async () => {
      await page.wait(`!!document.querySelector('${trigger}')`, 'category trigger')
      await page.ev(`document.querySelector('${trigger}').click()`)
      await page.wait(`!!document.querySelector('${picker} .category-options img')`, 'category images')
      await pause(400)
    }
    const before = await restoreState(page)
    const original = before.items[0]
    assert.equal(original.quantity, 3)
    await page.nav('/items/new')
    await openPicker()
    const groups = `[...document.querySelectorAll('${picker} .category-option')].map(b => [b.textContent,b.querySelector('img').src])`
    const createOptions = await page.ev(groups)
    assert(createOptions.length > 1)
    await page.click('取消', picker + ' header button')
    await page.wait(`!document.querySelector('${picker}')`, 'closed new item picker')
    await page.nav('/items/' + id + '/edit')
    await openPicker()
    assert.deepEqual(await page.ev(groups), createOptions)
    await page.click('衣物与穿搭', picker + ' .category-option')
    await page.click('鞋履 / 跑步鞋', picker + ' [aria-label="子分类"] button')
    await page.click('完成', picker + ' header button')
    await page.wait(`!document.querySelector('${picker}')`, 'applied category to draft')
    const path = `document.querySelector('${trigger} .detail-select-value').textContent`
    assert.equal(await page.ev(path), '衣物与穿搭 / 鞋履 / 跑步鞋')
    await openPicker()
    assert(await page.ev(`(() => {
      const selected = document.querySelector('${picker} [aria-label="子分类"] button[aria-pressed=true]')
      const r = selected.getBoundingClientRect()
      return selected.textContent === '鞋履 / 跑步鞋' && r.bottom <= innerHeight && r.height >= 44 &&
        selected.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))
    })()`), 'active nested category visible and reachable on reopen')
    await page.shot('edit-category-nested')
    await page.click('数码与电子', picker + ' .category-option')
    await page.click('取消', picker + ' header button')
    await page.wait(`!document.querySelector('${picker}')`, 'cancelled picker')
    assert.equal(await page.ev(path), '衣物与穿搭 / 鞋履 / 跑步鞋')
    assert.deepEqual(await restoreState(page), before)
    await page.click('保存', 'header button')
    await page.wait(`import('/src/db/db.ts').then(async ({db}) => (await db.items.get('${id}')).categoryId === '${nested}')`, 'saved category')
    const saved = await item(page, id)
    for (const key of ['id', 'name', 'purchasePriceCents', 'containerPath', 'quantity', 'iconAssetId']) {
      assert.deepEqual(saved[key], original[key], key)
    }
    return { sharedPicker:true, nested:true, queueUntouchedUntilSave:true, otherFieldsKept:true }
  })
  await verifyJoin({ test, seed, escapeDialog })
  await test('stale preview rejects replaced queue IDs and a write while waiting for the transaction', async page => {
    await offline(page)
    await page.nav('/settings')
    await seed(page)
    await enable(page)
    const before = await restoreState(page)
    assert.equal(before.queue.length, 1)
    const text = await chooseBackup(page, 'changed')
    assert(text.includes('待同步 1 条，其中删除指令 0 条') && !text.includes('旧标签'))
    await page.ev(`(async () => {
      const {db} = await import('/src/db/db.ts')
      const {itemRepository} = await import('/src/db/repositories/itemRepository.ts')
      const [row] = await db.items.toArray()
      await itemRepository.update(row.id, {...row, name:'预览后编辑', tagIds:[]})
    })()`)
    const edit = await restoreState(page)
    assert.equal(edit.items[0].name, '预览后编辑')
    assert.equal(edit.queue.length, 1)
    assert.notEqual(edit.queue[0].id, before.queue[0].id)
    assert.equal(edit.epoch, before.epoch)
    await page.click('恢复', 'dialog button')
    await page.wait(`!${preview} && ${expired}?.innerText.includes('本次未恢复')`, 'stale edit blocked')
    await checkUpdateGuard(page, true)
    assert.deepEqual(await restoreState(page), edit)
    await page.ev(`Promise.all(${expired}.getAnimations({subtree:true}).map(animation => animation.finished)).then(() => true)`)
    await page.shot('restore-preview-expired')

    await holdRestore(page)
    await page.click('重新预览', 'dialog button')
    await page.wait(`!!${preview}`, 'fresh preview after edit')
    assert.deepEqual(await restoreState(page), edit)
    assert.equal(await page.ev('window.restoreCalls'), 0)
    await page.click('恢复', 'dialog button')
    await page.wait('window.restoreCalls === 1', 'waiting for replace transaction')
    await page.ev(`import('/src/db/repositories/syncRepository.ts').then(({syncRepository}) => syncRepository.enqueueDelete('tag','another-tag'))`)
    const queued = await restoreState(page)
    await page.ev('window.releaseRestore()')
    await page.wait(`!${preview} && !!${expired}`, 'change before transaction blocked')
    assert.deepEqual(await restoreState(page), queued)
    await page.click('重新预览', 'dialog button')
    await page.wait(`${preview}?.innerText.includes('待同步 2 条，其中删除指令 1 条')`, 'refreshed counts')
    assert.deepEqual(await restoreState(page), queued)
    assert.equal(await page.ev('window.restoreCalls'), 1)
    await page.click('仍要恢复', 'dialog button')
    await page.wait(`!${preview} && document.body.innerText.includes('已从备份恢复数据')`, 'fresh consent accepted')
    const restored = await restoreState(page)
    assert.equal(restored.items[0].name, '备份中的物品')
    assert.equal(restored.epoch, before.epoch + 1)
    assert(!restored.queue.length && !restored.enabled && !restored.paired)
    return {sameCount:1, replacedIdBlocked:true, queuedBeforeTransactionBlocked:true, staleStatePreserved:true,
      refreshedDeleteCount:1, explicitReconfirmation:true, epochBefore:before.epoch, epochAfter:restored.epoch}
  })
  await test('paired restore keeps pending deletes on cancel and commits a missing-image ZIP once', async page => {
    await offline(page)
    await page.nav('/settings')
    await seed(page)
    await enable(page)
    await page.ev(`import('/src/db/repositories/syncRepository.ts').then(({syncRepository}) => syncRepository.enqueueDelete('tag','removed-tag'))`)
    const before = await restoreState(page)
    assert(before.paired && before.enabled && before.queue.some(row => row.op === 'delete'))
    await holdRestore(page)
    const text = await chooseBackup(page, 'missing')
    assert(text.includes('待同步 2 条，其中删除指令 1 条') && text.includes('请先取消并完成同步') && text.includes('保存恢复码'))
    assert(text.includes('ZIP 不保存删除指令') && text.includes('旧标签可能再次出现'))
    await checkPreviewLayout(page, 320, 568, 'restore-preview-narrow')
    await checkPreviewLayout(page, 568, 246, 'restore-preview-landscape')
    await page.click('取消', 'dialog button')
    await page.wait(`!${preview}`, 'cancelled preview')
    await checkUpdateGuard(page, false)
    assert.equal(await page.ev('window.restoreCalls'), 0)
    assert.deepEqual(await restoreState(page), before)
    await chooseBackup(page, 'missing')
    await page.ev(`(() => {
      const confirm = ${preview}.querySelector('button:last-child')
      confirm.click()
      confirm.click()
    })()`)
    await page.wait(`window.restoreCalls === 1 && ${preview}?.innerText.includes('正在恢复…')`, 'single pending restore')
    await checkUpdateGuard(page, true)
    assert.equal(await page.ev(`${preview}.querySelectorAll('button:disabled').length`), 2)
    await tapButtons(page, 1, 1, 0)
    await page.ev(`${preview}.querySelector('.dialog-scrim').click()`)
    await escapeDialog(page)
    assert(await page.ev(`${preview}?.innerText.includes('正在恢复…')`))
    assert.deepEqual(await restoreState(page), before)
    await page.ev('window.releaseRestore()')
    await page.wait(`!${preview} && document.body.innerText.includes('记录已恢复，缺少 1 张图片')`, 'missing-image result')
    assert.equal(await page.ev('window.restoreCalls'), 1)
    const after = await restoreState(page)
    assert.equal(after.epoch, before.epoch + 1)
    assert(!after.enabled && !after.paired && !after.queue.length)
    assert.equal(after.items[0].name, '备份中的物品')
    return {cancelPreservedQueue:true, pendingCount:2, deleteCount:1, missingImages:1, narrowAndLandscape:true, busyDismissBlocked:true,
      writes:1, epochBefore:before.epoch, epochAfter:after.epoch}
  })
  await test('local-only preview cancels without writes, rolls back a failed restore and allows retry', async page => {
    await page.nav('/settings')
    await seed(page)
    const before = await restoreState(page)
    const text = await chooseBackup(page, 'changed')
    assert(text.includes('本地队列 1 条，其中删除指令 0 条') && text.includes('本机未配对'))
    assert(!text.includes('恢复码') && !text.includes('完成同步') && text.includes('仅保存在本机'))
    await checkPreviewLayout(page, 320, 568, 'restore-preview-local')
    await escapeDialog(page)
    await page.wait(`!${preview}`, 'Escape cancelled preview')
    assert.deepEqual(await restoreState(page), before)
    await chooseBackup(page, 'changed')
    await page.ev(`${preview}.querySelector('.dialog-scrim').click()`)
    await page.wait(`!${preview}`, 'scrim cancelled preview')
    assert.deepEqual(await restoreState(page), before)
    await chooseBackup(page, 'changed')
    // Fail inside the real transaction, after the original records have been cleared.
    await page.ev(`(async () => {
      const {db} = await import('/src/db/db.ts')
      const fail = () => { throw new Error('Synthetic restore failure') }
      db.items.hook('creating', fail)
      window.removeFailure = () => db.items.hook('creating').unsubscribe(fail)
    })()`)
    await page.click('恢复', 'dialog button')
    await page.wait(`!${preview} && document.body.innerText.includes('恢复失败，当前数据未被改动')`, 'restore failure')
    assert.deepEqual(await restoreState(page), before)
    await page.ev('window.removeFailure()')
    await holdRestore(page)
    await chooseBackup(page, 'changed')
    await pause(300)
    await tapButtons(page, 1, 1)
    await page.wait(`window.restoreCalls === 1 && ${preview}?.innerText.includes('正在恢复…')`, 'single touch restore')
    await page.ev('window.releaseRestore()')
    await page.wait(`!${preview} && document.body.innerText.includes('已从备份恢复数据')`, 'retry success')
    assert.equal(await page.ev('window.restoreCalls'), 1)
    assert.equal((await restoreState(page)).items[0].name, '备份中的物品')
    return {localOnlyWarning:true, pendingCount:1, deleteCount:0, escapeCancelled:true, scrimCancelled:true, rollbackPreservedQueue:true,
      retrySucceeded:true, touchWrites:1}
  })
  await test('native tabs follow the committed router, leave sheets uncovered and recover from bridge failure', async page => {
    await captureNativeTabs(page)
    const selected = (id, visible = true) =>
      `window.tabStates.at(-1)?.selected === ${JSON.stringify(id)} && window.tabStates.at(-1)?.visible === ${visible}`
    const press = id => page.ev(`window.pressTab(${JSON.stringify(id)})`)
    const webLabels = `[...document.querySelectorAll('.nav-links a')].map(a => a.textContent.trim())`
    await page.nav('/')
    await page.wait(selected('overview'), 'native overview')
    assert.equal(await page.ev(`!!document.querySelector('.app-nav')`), false)
    await page.ev(`window.searchFocusCount = 0
      document.addEventListener('focusin', event => {
        if (event.target.matches('input[type=search]')) window.searchFocusCount++
      }, true)`)
    for (const [id, path] of [['items', '/items'], ['search', '/search'], ['overview', '/'], ['categories', '/categories']]) {
      await press(id)
      await page.wait(`location.pathname === ${JSON.stringify(path)} && ${selected(id)}`, 'native ' + id)
      if (id === 'search') {
        await page.wait(`!!document.querySelector('main input[type=search]')`, 'native search ready')
        await press('search')
        await pause(450)
        assert(await page.ev(`!window.searchFocusCount && document.querySelector('.search-cancel').inert &&
          !document.activeElement.matches('input') && location.pathname === '/search'`))
      }
    }
    await page.wait(`window.hapticEvents.length === 4`, 'committed selection feedback')
    const historyLength = await page.ev('history.length')
    await press('categories')
    assert.equal(await page.ev('history.length'), historyLength)
    assert.deepEqual(await page.ev('window.hapticEvents'), Array(4).fill('selection'))

    await page.wait(`!!document.querySelector('main button[aria-expanded]')`, 'category disclosure')
    await page.ev(`document.querySelector('main button[aria-expanded]').click()`)
    await page.ev(`document.querySelector('main .category-disclosure[data-open="true"] a').click()`)
    await page.wait(`location.pathname.startsWith('/categories/') && ${selected('categories')}`, 'category child highlight')
    const category = await page.ev('location.pathname')
    await press('add')
    await page.wait(`location.pathname === '/items/new' && !!document.querySelector(${JSON.stringify(field)}) && window.tabStates.at(-1)?.visible === false`, 'add sheet')
    assert.equal(await page.ev('history.state.usr.itemBackground.pathname'), category)
    await press('search')
    assert.equal(await page.ev('location.pathname'), '/items/new')
    await page.ev('history.back()')
    await page.wait(`location.pathname === ${JSON.stringify(category)} && !document.querySelector('body > dialog[open]') && ${selected('categories')}`, 'add sheet dismissal')
    assert.equal(await page.ev('window.tabStates.some(state => state.dialogOpen && state.visible)'), false)

    await page.nav('/calendar')
    await page.wait(selected(null), 'calendar with no selected tab')
    await page.click('＋ 创建事件')
    await page.wait(`!!document.querySelector('body > dialog[open]') && ${selected(null, false)}`, 'web sheet obscures native controls')
    await press('overview')
    assert.equal(await page.ev('location.pathname'), '/calendar')
    await page.send('Input.dispatchKeyEvent', {type:'keyDown', key:'Escape', code:'Escape'})
    await page.send('Input.dispatchKeyEvent', {type:'keyUp', key:'Escape', code:'Escape'})
    await page.wait(`!document.querySelector('body > dialog[open]') && ${selected(null)}`, 'web sheet dismissal')
    assert.equal(await page.ev('window.tabStates.some(state => state.dialogOpen && state.visible)'), false)

    await page.ev('window.rejectNativeTabs = true')
    await press('search')
    await page.wait(`location.pathname === '/search' && !!document.querySelector('.nav-links a[href="/search"][aria-current="page"]')`, 'restored web navigation')
    assert.deepEqual(await page.ev(webLabels), ['概览', '列表', '分类', '搜索'])
    await page.click('列表', '.nav-links a')
    await page.wait(`location.pathname === '/items'`, 'web links remain usable')
    return { tabs:4, selectionFeedback:4, searchFocusEvents:0, categoryChild:true, addReturn:true, dialogSuppression:true, bridgeFallback:true }
  })
  await test('missing detail/edit finish loading and can return', async page => {
    for (const suffix of ['', '/edit']) {
      await page.nav('/items/audit-missing' + suffix)
      await page.wait(`document.body.innerText.includes('物品不存在')`, 'not found')
      assert(!await page.ev(`document.body.innerText.includes('正在载入')`))
      await page.ev(`document.querySelector('header button[aria-label="返回"]').click()`)
      await page.wait(`location.pathname === '/items'`, 'fallback list')
    }
    const id = await seed(page)
    for (const suffix of ['', '/edit']) {
      await page.ev(`import('/src/db/db.ts').then(({db}) => db.items.update(${JSON.stringify(id)}, {deletedAt:null}))`)
      await page.nav('/items/' + id + suffix)
      await page.wait(`document.body.innerText.includes('审计夹具') || !!document.querySelector(${JSON.stringify(field)})`, 'existing item')
      await page.ev(`import('/src/db/repositories/itemRepository.ts').then(({itemRepository}) => itemRepository.softDelete(${JSON.stringify(id)}))`)
      await page.wait(`document.body.innerText.includes('物品不存在')`, 'deleted while viewing')
    }
    await page.shot('01-not-found')
    return { directDetail:true, directEdit:true, returnToList:true, deleteWhileViewing:true, deleteWhileEditing:true }
  })
  await test('edit rejects invalid price and extra cost without changing stored amounts', async page => {
    await captureIosHaptics(page)
    await page.nav('/settings'); const id = await seed(page)
    await page.nav('/items/' + id + '/edit')
    await page.wait(`document.querySelector(${JSON.stringify(field)})?.value === '审计夹具'`, 'edit item')
    for (const raw of ['.5', '12.', '.']) {
      await page.fill(amount, raw)
      await page.click('保存', 'header button')
      await page.wait(`document.body.innerText.includes('购买单价格式不正确')`, 'price error')
      assert((await item(page, id)).purchasePriceCents === 12345)
      assert(await page.ev(`location.pathname.endsWith('/edit') && document.querySelector(${JSON.stringify(amount)}).value === ${JSON.stringify(raw)}`))
    }
    await page.fill(amount, '0.50')
    await page.ev(`document.querySelectorAll(${JSON.stringify(amount)})[1].setAttribute('data-test-extra', '')`)
    await page.fill('[data-test-extra]', '12.')
    await page.click('保存', 'header button')
    await page.wait(`document.body.innerText.includes('附加花费格式不正确')`, 'extra error')
    assert((await item(page, id)).purchasePriceCents === 12345)
    assert.deepEqual(await page.ev('window.hapticEvents'), [])
    await page.fill('[data-test-extra]', '0')
    await page.click('保存', 'header button')
    await page.wait(`!location.pathname.endsWith('/edit')`, 'valid save')
    const saved = await item(page, id)
    assert.deepEqual(await page.ev('window.hapticEvents'), ['success'])
    assert.equal(saved.purchasePriceCents, 50); assert.equal(saved.additionalCostCents, 0)
    return { invalidPriceBlocked:3, invalidExtraBlocked:true, savedPriceCents:50, savedExtraCents:0 }
  })
  await test('conversion validates both prices and accepts zero', async page => {
    await page.nav('/settings'); const id = await seed(page)
    await page.ev(`import('/src/db/db.ts').then(({db}) => db.items.update(${JSON.stringify(id)}, {status:'wishlist', purchasePriceCents:null, purchaseDate:null}))`)
    await page.nav('/items/' + id)
    await page.click('转为持有')
    await page.fill(amount, '.5')
    await page.click('确认购入')
    await page.wait(`document.body.innerText.includes('购买价格格式不正确')`, 'conversion price error')
    assert.equal((await item(page, id)).status, 'wishlist')
    await page.fill(amount, '0')
    await page.ev(`document.querySelectorAll(${JSON.stringify(amount)})[1].setAttribute('data-test-extra', '')`)
    await page.fill('[data-test-extra]', '12.')
    await page.click('确认购入')
    await page.wait(`document.body.innerText.includes('附加花费格式不正确')`, 'conversion extra error')
    assert.equal((await item(page, id)).status, 'wishlist')
    await page.fill('[data-test-extra]', '')
    await page.click('确认购入')
    await page.wait(`!document.querySelector('[role="dialog"][aria-label="转为持有"]')`, 'conversion closes')
    const saved = await item(page, id)
    assert.equal(saved.status, 'owned'); assert.equal(saved.purchasePriceCents, 0); assert.equal(saved.additionalCostCents, null)
    return { invalidPriceBlocked:true, invalidExtraBlocked:true, zeroSaved:true, optionalExtraRemainsNull:true }
  })
  await test('sale validates amount and discarded ignores unused sale input', async page => {
    await page.nav('/settings'); const id = await seed(page)
    await page.nav('/items/' + id); await page.click('变卖物品')
    await page.fill(amount, '12.'); await page.click('确认处置')
    await page.wait(`document.body.innerText.includes('出售金额格式不正确')`, 'sale error')
    assert.equal((await item(page, id)).status, 'owned')
    await page.fill(amount, '0.50'); await page.click('确认处置')
    await page.wait(`document.body.innerText.includes('恢复为持有')`, 'sold')
    assert.equal((await item(page, id)).salePriceCents, 50)
    const otherId = await seed(page)
    await page.nav('/items/' + otherId); await page.click('变卖物品')
    await page.fill(amount, '.5'); await page.click('丢弃'); await page.click('确认处置')
    await page.wait(`document.body.innerText.includes('恢复为持有')`, 'discarded')
    const saved = await item(page, otherId)
    assert.equal(saved.disposalMethod, 'discarded'); assert.equal(saved.salePriceCents, null)
    return { invalidSaleBlocked:true, validSaleCents:50, discardedIgnoresSale:true }
  })
  await test('sync session UI reacts to disable and backup restore without reload', async page => {
    await page.nav('/settings'); const id = await seed(page)
    const queued = await page.ev(`import('/src/db/db.ts').then(({db}) => db.syncQueue.count())`)
    await enable(page)
    await page.wait(`[...document.querySelectorAll('button')].some(el => el.textContent.includes('关闭同步'))`, 'enabled settings without reload')
    await page.click('关闭同步')
    await page.wait(`document.querySelector('dialog[open]')?.innerText.includes('请先保存恢复码')`, 'warn before disconnecting')
    await page.click('取消', 'dialog button')
    assert.deepEqual(await state(page), {enabled:true, credentialsCleared:false})
    await page.click('关闭同步')
    await page.click('确认关闭', 'dialog button')
    await page.wait(`!!document.querySelector('input[placeholder="粘贴恢复码"]') && !document.body.innerText.includes('关闭同步')`, 'disabled settings without reload')
    assert.deepEqual(await state(page), {enabled:false, credentialsCleared:true})
    assert.equal(await page.ev(`import('/src/db/db.ts').then(({db}) => db.syncQueue.count())`), queued)
    await enable(page)
    await page.wait(`document.body.innerText.includes('关闭同步')`, 'reenabled settings')
    const text = await chooseBackup(page)
    assert(text.includes('待同步 1 条，其中删除指令 0 条') && !text.includes('仍要恢复'))
    await page.click('恢复', 'dialog button')
    await page.wait(`document.body.innerText.includes('已从备份恢复数据')`, 'restore success')
    await page.wait(`!!document.querySelector('input[placeholder="粘贴恢复码"]') && !document.body.innerText.includes('关闭同步')`, 'restored disabled UI')
    assert.deepEqual(await state(page), {enabled:false, credentialsCleared:true})
    assert.equal((await item(page, id)).name, '审计夹具')
    await page.shot('02-disabled-sync')
    return { immediateDisableUi:true, credentialsCleared:true, disableKeepsOutbox:true, backupRestoreUi:true, restoredItemPreserved:true }
  })
  for (const panel of [false, true]) await test(`unsaved history and in-app navigation are guarded (${panel ? 'panel' : 'page'})`, async page => {
    await page.nav('/settings'); const id = await seed(page)
    if (panel) {
      await page.nav('/items')
      assert(await page.ev(`(() => { const a = document.querySelector('a[href="/items/${id}"]'); if (!a) return false; a.click(); return true; })()`))
      await page.wait(`!!document.querySelector('dialog[aria-label="物品详情"]')`, 'detail panel')
    }
    else await page.nav('/items/' + id)
    await page.wait(`!!document.querySelector('[data-item-detail]')`, 'detail loaded')
    const scrollBefore = await page.ev(`(() => { const node = document.querySelector('.modal-sheet-panel') ?? document.scrollingElement; node.scrollTop = 120; return node.scrollTop })()`)
    await page.click('编辑物品', '[data-item-detail] button')
    assert.equal(await page.ev(`(document.querySelector('.modal-sheet-panel') ?? document.scrollingElement).scrollTop`), scrollBefore)
    await page.wait(`!!document.querySelector(${JSON.stringify(field)})`, 'edit route')
    await page.fill(field, '尚未保存的草稿')
    for (const back of ['history.back()', `document.querySelector('header button[aria-label="取消编辑"]').click()`]) {
      await page.ev(back)
      await page.wait(`document.body.innerText.includes('放弃此次修改')`, 'back confirmation')
      await page.click('继续编辑')
      assert(await page.ev(`location.search === '?edit=1' && document.querySelector(${JSON.stringify(field)}).value === '尚未保存的草稿'`))
    }
    await page.ev('history.back()')
    await page.wait(`document.body.innerText.includes('放弃此次修改')`, 'discard confirmation')
    await page.shot('03-unsaved-' + (panel ? 'panel' : 'page'))
    await page.click('放弃修改')
    await page.wait(`!location.search.includes('edit=1')`, 'discard returns')
    assert.equal((await item(page, id)).name, '审计夹具')
    await page.ev('history.forward()')
    await page.wait(`document.querySelector(${JSON.stringify(field)})?.value === '审计夹具'`, 'forward after explicit discard')
    await page.fill(field, '确认保存的物品')
    await page.click('保存', 'header button')
    await page.wait(`!location.search.includes('edit=1')`, 'save bypasses blocker')
    assert.equal((await item(page, id)).name, '确认保存的物品')
    return { nativeBackGuard:true, inAppBackGuard:true, continuePreservesDraft:true, explicitDiscard:true, forwardStartsClean:true, saveCompletes:true }
  })
  await test('detail actions adjust quantity, remember sections and edit a component in place', async page => {
    await page.nav('/items')
    const id = await seed(page)
    await page.nav('/items/' + id)
    const menu = async () => {
      await page.ev(`document.querySelector('button[aria-label="更多操作"]').click()`)
      await page.wait(`!!document.querySelector('dialog[aria-label="物品操作"]')`, 'item menu')
    }
    await menu()
    await page.click('显示数量快捷操作')
    await page.ev(`document.querySelector('button[aria-label="增加数量"]').click()`)
    await page.wait(`document.querySelector('[aria-label="快速调整数量"] output')?.textContent === '2'`, 'quantity updated')
    assert.equal((await item(page,id)).quantity, 2)
    await page.wait(`document.querySelector('[data-record-section="purchase"]').textContent.includes('¥246.90')`, 'quantity multiplied cost')
    await menu()
    await page.click('自定义布局')
    await page.ev(`document.querySelector('[data-detail-section="timeline"] input').click()`)
    await page.click('完成', 'dialog[aria-label="自定义详情布局"] button')
    await page.nav('/items/' + id)
    assert(!await page.ev(`!!document.querySelector('[data-record-section="timeline"]')`))
    await menu()
    await page.click('添加组件')
    await page.click('备注','dialog[aria-label="添加组件"] button')
    await page.wait(`!document.querySelector('dialog[aria-label="添加组件"]')`, 'component picker dismissed')
    await page.ev(`const cur = document.querySelector('select[aria-label="货币"]'); cur.value = 'EUR'; cur.dispatchEvent(new Event('change',{bubbles:true}))`)
    await page.fill('textarea[aria-label="备注"]','快取柜')
    assert.equal(await page.ev(`document.querySelector('textarea[aria-label="备注"]').value`), '快取柜')
    await page.click('保存','header button')
    await page.wait(`document.querySelector('[data-record-section="note"]')?.textContent.includes('快取柜')`, 'saved component')
    assert.equal((await item(page,id)).currency, 'EUR')
    assert.equal((await item(page,id)).containerPath, '测试房间/抽屉')
    assert(await page.ev(`document.querySelector('[data-record-section="purchase"]').textContent.includes('€246.90')`))
    await menu()
    await page.click('分享物品卡片','dialog[aria-label="物品操作"] button')
    await page.wait(`document.querySelector('img[alt="分享物品卡片预览"]')?.naturalWidth === 840`, 'local share image')
    await page.click('完成', 'dialog[aria-label="分享物品卡片"] button')
    await page.click('退役物品')
    await page.wait(`!!document.querySelector('dialog[aria-label="处置物品"] button[aria-pressed="true"]')`, 'retirement dialog')
    assert.equal(await page.ev(`document.querySelector('dialog[aria-label="处置物品"] button[aria-pressed="true"]').textContent`), '退役')
    await page.click('确认处置')
    await page.wait(`document.body.innerText.includes('恢复为持有')`, 'retired')
    assert.equal((await item(page,id)).disposalMethod, 'retired')
    return { quantityPersists:true, multipliedTotal:true, layoutPersists:true, inlineComponentSaved:true, currencyPersisted:true, shareCardRendered:true, retirementRecorded:true }
  })
  await test('invalid amount alone is dirty and direct new form has a safe return', async page => {
    await page.nav('/items/new')
    await page.fill(amount, '.5')
    await page.ev(`document.querySelector('header button[aria-label="取消"]').click()`)
    await page.wait(`document.body.innerText.includes('放弃此次修改')`, 'invalid amount dirty')
    await page.click('继续编辑')
    assert.equal(await page.ev(`document.querySelector(${JSON.stringify(amount)}).value`), '.5')
    await page.ev(`document.querySelector('header button[aria-label="取消"]').click()`)
    await page.wait(`document.body.innerText.includes('放弃此次修改')`, 'discard new confirmation')
    await page.click('放弃修改')
    await page.wait(`location.pathname === '/items'`, 'direct new fallback')
    return { invalidAmountCountsAsDraft:true, continuePreservesAmount:true, directNewReturnsToList:true }
  })
  await test('iPhone entry keeps cover and inventory drafts until saved back to the list', async page => {
    await captureIosHaptics(page)
    await page.nav('/')
    assert.deepEqual(await page.ev(`[...document.querySelectorAll('nav .nav-links a')].map(a => a.textContent.trim())`), ['概览', '列表', '分类', '搜索'])
    await page.click('列表', 'nav .nav-links a')
    await page.wait(`location.pathname === '/items' && window.hapticEvents.length === 1`, 'selection feedback')
    await page.ev('history.back()')
    await page.wait(`location.pathname === '/'`, 'back to overview')
    await page.ev('history.forward()')
    await page.wait(`location.pathname === '/items'`, 'forward to list')
    await page.click('列表', 'nav .nav-links a')
    assert.deepEqual(await page.ev('window.hapticEvents'), ['selection'])
    await page.ev(`document.querySelector('a[aria-label="新增物品"]').click()`)
    await page.wait(`!!document.querySelector('input[aria-label="物品名称"]')`, 'creation form')
    await page.fill(field, '测试用耳机')
    await page.ev(`document.querySelector('button[aria-label="更换物品图标"]').click()`)
    await page.click('Emoji', '.cover-sources button')
    await page.ev(`document.querySelector('button[aria-label="使用 🎧"]').click()`)
    await page.wait(`document.querySelector('.form-cover img').src.startsWith('blob:')`, 'local emoji cover')
    assert.equal(await page.ev(`document.querySelector('input[aria-label="物品名称"]').value`), '测试用耳机')
    await page.ev(`document.querySelector('button[aria-label="增加数量"]').click()`)
    await page.fill('input[aria-label="购买单价"]', '10.01')
    await page.wait(`document.body.innerText.includes('20.02')`, 'two unit subtotal')
    await page.click('总价模式', 'label')
    await page.wait(`document.querySelector('input[aria-label="购买总价"]')?.value === '10.01'`, 'exact whole order')
    await page.ev(`document.querySelector('button[aria-label="心愿度 5 分"]').click()`)
    assert.equal(await page.ev(`!!document.querySelector('button[aria-label="选择存放容器"]')`), false)
    const drafts = await page.ev(`import('/src/db/db.ts').then(async ({db}) => [await db.items.count(), await db.assets.where('kind').equals('from_photo').count()])`)
    assert.deepEqual(drafts, [0, 0])
    assert.deepEqual(await page.ev('window.hapticEvents'), ['selection'])
    await page.click('保存', 'header button')
    await page.wait(`location.pathname === '/items' && document.body.innerText.includes('测试用耳机')`, 'saved item list')
    assert.deepEqual(await page.ev('window.hapticEvents'), ['selection', 'success'])
    const saved = await page.ev(`import('/src/db/db.ts').then(async ({db}) => {
      const [row] = await db.items.toArray()
      return {quantity:row.quantity, price:row.purchasePriceCents, totalMode:row.purchasePriceIsTotal, rating:row.wishRating,
        status:row.status, hasContainer:'containerPath' in row, hasCover:(await db.assets.get(row.iconAssetId))?.blob?.size > 0}
    })`)
    assert.deepEqual(saved, {quantity:2, price:1001, totalMode:true, rating:5, status:'owned', hasContainer:false, hasCover:true})
    return { draftsStayedLocalToForm:true, exactTotal:true, ratingAndPriceCoexist:true, savedToList:true }
  })
  await test('whole-document reload and back ask before losing a draft', async page => {
    await page.nav('/settings'); await page.nav('/items/new')
    await page.fill(field, '整页离开前的草稿')
    page.acceptDialog = false
    await page.send('Page.reload')
    for (let i = 0; i < 80 && page.dialogs.length < 1; i++) await pause(50)
    await page.wait(`document.querySelector(${JSON.stringify(field)})?.value === '整页离开前的草稿'`, 'reload cancelled')
    assert.deepEqual(page.dialogs, ['beforeunload'])
    await page.ev('history.back()')
    for (let i = 0; i < 80 && page.dialogs.length < 2; i++) await pause(50)
    assert.deepEqual(page.dialogs, ['beforeunload', 'beforeunload'])
    assert.equal(await page.ev(`document.querySelector(${JSON.stringify(field)})?.value`), '整页离开前的草稿')
    page.acceptDialog = true
    await page.send('Page.reload')
    await page.wait(`document.querySelector(${JSON.stringify(field)})?.value === ''`, 'explicit reload accepted')
    assert.equal(page.dialogs.length, 3)
    return { cancelledReloadKeepsDraft:true, cancelledDocumentBackKeepsDraft:true, explicitLeaveAllowed:true }
  })
  assert.equal(exceptions.length, 0)
  await writeFile(OUT + '/results.json', JSON.stringify({observedAt:new Date().toISOString(), observations, exceptions, interceptedApiPaths: requests, realModelCalls:0, productionDataAccess:false}, null, 2))
} finally { browser.ws.close() }
