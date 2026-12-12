// Vite + npm run browser:start, with DEV_BASE / EDGE_TEST_PORT for other local ports.
// Only the fixture creation writes through the repository. All later changes use the UI.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { setDateDraft } from './date-picker.mjs'

const base = process.env.DEV_BASE ?? 'http://127.0.0.1:5173'
const port = Number(process.env.EDGE_TEST_PORT ?? 9222)
const out = resolve(process.env.VERIFY_OUTPUT ?? '.tmp/inventory-flow')
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(out.startsWith(resolve('.tmp') + sep))
const record = JSON.parse(await readFile(`.tmp/edge-test-${port}.pid.json`, 'utf8'))
assert.equal(record.port, port)
assert.equal(record.profile, resolve(`.tmp/edge-test-profile-${port}`))
await mkdir(out, { recursive: true })

const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
assert.equal(new URL(webSocketDebuggerUrl).origin, `ws://127.0.0.1:${port}`)
assert.ok(record.args.includes('--user-data-dir=' + record.profile) && record.args.includes('--disable-sync'))
const ws = new WebSocket(webSocketDebuggerUrl)
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail })
const pending = new Map(), passed = [], errors = []
let sequence = 0, sessionId
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++sequence
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(method)) }, 15000)
    pending.set(id, msg => {
      clearTimeout(timer)
      pending.delete(id)
      if (msg.error) reject(new Error(msg.error.message))
      else resolve(msg.result)
    })
    ws.send(JSON.stringify({ id, method, params, sessionId }))
  })
}
ws.onmessage = event => {
  const msg = JSON.parse(event.data)
  pending.get(msg.id)?.(msg)
  if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails.text)
  if (msg.method === 'Fetch.requestPaused') {
    const { requestId, request } = msg.params
    const url = new URL(request.url)
    if (url.origin === base && !url.pathname.startsWith('/api/')) void send('Fetch.continueRequest', { requestId })
    else {
      errors.push('Blocked non-local or API request')
      void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' })
    }
  }
}
async function ev(expression) {
  const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.exception?.description)
  return reply.result.value
}
async function wait(test) {
  for (let n = 0; n < 90; n++) {
    if (await ev(test)) return
    await sleep(65)
  }
  throw new Error('Not ready: ' + test)
}
const target = (selector, text = '') =>
  `[...document.querySelectorAll(${JSON.stringify(selector)})].find(el => el.textContent.includes(${JSON.stringify(text)}))`
async function tap(selector, text) {
  const el = target(selector, text)
  await wait(`!!(${el})`)
  await ev(`(${el}).scrollIntoView({block:'center',behavior:'instant'})`)
  await sleep(100)
  const point = await ev(`(() => {
    const el = ${el}, r = el.getBoundingClientRect()
    const x = r.left + r.width / 2, y = r.top + r.height / 2
    return { x, y, ok: !el.disabled && el.contains(document.elementFromPoint(x,y)) }
  })()`)
  assert.ok(point.ok, `Unreachable: ${el} at ${point.x},${point.y}`)
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: point.x, y: point.y }] })
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await sleep(180)
}
async function fill(selector, value) {
  const field = target(selector)
  await tap(selector)
  await wait(`document.activeElement === (${field})`)
  await ev(`(${field}).select()`)
  if (value) await send('Input.insertText', { text: value })
  else for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 })
  }
  await wait(`(${field}).value === ${JSON.stringify(value)}`)
}
async function shot(label) {
  const { data } = await send('Page.captureScreenshot', { format: 'png' })
  await writeFile(resolve(out, label + '.png'), Buffer.from(data, 'base64'))
}
function pass(label) {
  passed.push(label)
  console.log('PASS', label)
}

const detail = '[data-item-detail][data-editing="false"]'
const editing = '[data-item-detail][data-editing="true"]'
const field = editing + ' input[aria-label="存放位置"]'
const convert = 'dialog[aria-label="转为持有"]'
const sell = 'dialog[aria-label="处置物品"]'
const restore = 'dialog[aria-label="恢复为持有？"]'
const picker = '[data-date-picker]'
const waitText = (selector, text) => wait(`!!(${target(selector, text)})`)

async function run(totalMode) {
  const mode = totalMode ? 'total' : 'unit'
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true })
  const { targetId } = await send('Target.createTarget', { browserContextId, url: 'about:blank' })
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
  await send('Runtime.enable')
  await send('Fetch.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 667, deviceScaleFactor: 1, mobile: true })
  await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await send('Page.navigate', { url: base + '/items' })
  await waitText('button[role="radio"]', '心愿')
  const initial = await ev(`(async () => {
    const { itemRepository } = await import('/src/db/repositories/itemRepository.ts')
    const { categoryRepository } = await import('/src/db/repositories/categoryRepository.ts')
    const category = (await categoryRepository.listActive()).find(c => c.parentId)
    return itemRepository.create({
      name:'测试用收纳袋', categoryId:category.id, iconAssetId:'preset-other', status:'wishlist',
      note:'库存流程合成物品', tagIds:[], containerPath:'书房/上层', quantity:3,
      purchaseDate:'2024-02-10', purchasePriceCents:1245, purchasePriceIsTotal:${totalMode},
      additionalCostCents:155, purchasePlatform:'jd', warrantyExpiresAt:'2025-02-10',
      disposedAt:null, disposalMethod:null, salePriceCents:null, disposalNote:null,
    })
  })()`)
  const row = () => ev(`import('/src/db/repositories/itemRepository.ts').then(({ itemRepository }) => itemRepository.getActive('${initial.id}'))`)
  async function checkRow(expected) {
    const item = await row()
    for (const [key, value] of Object.entries({ ...initial, ...expected })) {
      if (key !== 'updatedAt') assert.deepEqual(item[key], value, mode + ' ' + key)
    }
  }

  await tap('button[role="radio"]', '心愿')
  await wait(`!!document.querySelector('a[href="/items/${initial.id}"]')`)
  await sleep(400)
  await tap(`a[href="/items/${initial.id}"]`)
  await waitText(detail, '书房/上层')
  await sleep(350)
  await shot(mode + '-detail')
  let path = initial.containerPath
  for (const next of totalMode ? ['客厅/柜子'] : ['客厅/柜子', '', '书房/抽屉']) {
    await tap(detail + ' button', '存放位置')
    await wait(`(${target(field)})?.value === ${JSON.stringify(path)}`)
    await sleep(450)
    await shot(mode + '-location')
    await fill(field, next)
    await tap(editing + ' button[aria-label="保存"]')
    path = next
    await waitText(detail, path || '添加位置')
    await sleep(400)
    await checkRow({ containerPath: path })
  }
  pass(mode + ' location edit and save' + (!totalMode ? ', clear and re-add' : ''))

  const price = convert + ' input[aria-label="购买' + (totalMode ? '总价' : '单价') + '"]'
  const gross = totalMode ? '14.00' : '38.90'
  for (const cancel of [true, false]) {
    await tap(detail + ' button', '转为持有')
    await waitText(convert, '总投入 ¥' + gross)
    assert.equal(await ev(`(${target(price)}).value`), '12.45')
    assert.equal(await ev(`document.querySelector('${convert} input[aria-label="附加花费"]').value`), '1.55')
    assert.equal(await ev(`document.querySelector('${convert} [data-date-field="购买日期"]').dataset.dateValue`), initial.purchaseDate)
    assert.equal(await ev(`document.querySelector('${convert} [data-date-field="保修到期日"]').dataset.dateValue`), initial.warrantyExpiresAt)
    assert.ok(await ev(`!!(${target(convert + ' button[aria-pressed="true"]','京东')})`))
    await sleep(300)
    if (cancel) {
      await shot(mode + '-convert')
      await fill(price, '99')
      await tap(convert + ' button', '取消')
      await checkRow({ containerPath: path })
    } else {
      await tap(convert + ' button', '确认购入')
    }
    await wait(`!document.querySelector('${convert}')`)
  }
  await waitText(detail, '变卖物品')
  const owned = { status:'owned', containerPath:path }
  await checkRow(owned)
  await waitText(detail, '¥' + gross)
  pass(mode + ' purchase draft, cancellation, original amounts, warranty and quantity')

  await tap(detail + ' button', '变卖物品')
  await waitText(sell, '全部 3 件')
  await sleep(350)
  await tap(sell + ' [data-date-field="处置日期"]')
  await wait(`!!document.querySelector('${picker}')`)
  await setDateDraft({ev}, '2024-06-20')
  await sleep(350)
  await tap(picker + ' button', '确定')
  await wait(`!document.querySelector('${picker}')`)
  await fill(sell + ' input[aria-label="出售总额"]', '31.20')
  await waitText(sell, '实际持有成本 ' + (totalMode ? '-¥17.20' : '¥7.70'))
  await shot(mode + '-sale')
  await tap(sell + ' button', '确认处置')
  await waitText(detail, '恢复为持有')
  const disposed = { ...owned, status:'disposed', disposalMethod:'sold', salePriceCents:3120, disposedAt:'2024-06-20' }
  await checkRow(disposed)
  pass(mode + ' entire sale counted once, net shown, disposal date saved')

  await tap(detail + ' button', '编辑物品')
  await waitText(editing, '购买日期')
  await sleep(400)
  await tap(editing + ' [data-date-field="购买日期"]')
  await wait(`!!document.querySelector('${picker}')`)
  await setDateDraft({ev}, '2024-06-21')
  await waitText(picker + ' [role="alert"]', '不能晚于2024年6月20日')
  assert.ok(await ev(`(${target(picker + ' button', '确定')}).disabled`))
  await sleep(350)
  await shot(mode + '-date-limit')
  await setDateDraft({ev}, '2024-06-20')
  assert.equal(await ev(`(${target(picker + ' button', '确定')}).disabled`), false)
  await tap(picker + ' button', '取消')
  await wait(`!document.querySelector('${picker}')`)
  await tap(editing + ' button[aria-label="取消编辑"]')
  await waitText(detail, '恢复为持有')
  await sleep(350)
  await checkRow(disposed)
  pass(mode + ' purchase date capped at sale date')

  for (const action of ['取消', '确认恢复']) {
    await tap(detail + ' button', '恢复为持有')
    await waitText(restore, '出售金额 ¥31.20')
    await sleep(250)
    if (action === '取消') await shot(mode + '-restore')
    await tap(restore + ' button', action)
    await wait(`!document.querySelector('${restore}')`)
    await waitText(detail, action === '取消' ? '恢复为持有' : '变卖物品')
    await checkRow(action === '取消' ? disposed : owned)
  }
  pass(mode + ' cancelled restore kept sale, confirmed restore kept purchase and cleared sale')
  sessionId = undefined
  await send('Target.disposeBrowserContext', { browserContextId })
}

try {
  await run(false)
  await run(true)
  assert.deepEqual(errors, [])
  await writeFile(resolve(out, 'results.json'), JSON.stringify({ passed, errors }, null, 2))
} catch (e) {
  if (sessionId) await shot('failure').catch(() => {})
  throw e
} finally {
  ws.close()
}
