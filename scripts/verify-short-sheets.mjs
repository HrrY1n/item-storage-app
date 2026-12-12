// Start Vite and the project's browser:start first. Run with DEV_BASE and EDGE_TEST_PORT.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const base = process.env.DEV_BASE ?? 'http://127.0.0.1:5173'
const port = Number(process.env.EDGE_TEST_PORT ?? 9222)
const out = resolve(process.env.VERIFY_OUTPUT ?? '.tmp/short-sheets')
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/)
assert.ok(out.startsWith(resolve('.tmp') + sep))
const record = JSON.parse(await readFile(`.tmp/edge-test-${port}.pid.json`, 'utf8'))
assert.equal(record.port, port)
assert.equal(record.profile, resolve(`.tmp/edge-test-profile-${port}`))
await mkdir(out, { recursive: true })

const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()
const ws = new WebSocket(webSocketDebuggerUrl)
await new Promise((ok, fail) => { ws.onopen = ok; ws.onerror = fail })
const pending = new Map(), results = [], errors = []
let id = 0, sessionId
function send(method, params = {}) {
  return new Promise((ok, fail) => {
    const key = ++id
    const timer = setTimeout(() => fail(new Error('Timeout: ' + method)), 15000)
    pending.set(key, msg => {
      clearTimeout(timer)
      pending.delete(key)
      if (msg.error) fail(new Error(msg.error.message))
      else ok(msg.result)
    })
    ws.send(JSON.stringify({ id: key, method, params, sessionId }))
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
async function evaluate(expression) {
  const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.exception?.description)
  return reply.result.value
}
async function wait(expression) {
  for (let i = 0; i < 100; i++) {
    if (await evaluate(expression)) return
    await sleep(60)
  }
  throw new Error('Not ready: ' + expression)
}
async function shot(name, clip) {
  const { data } = await send('Page.captureScreenshot', { format: 'png', clip })
  await writeFile(`${out}/${name}.png`, Buffer.from(data, 'base64'))
}
const touch = (type, x, y) => send('Input.dispatchTouchEvent', {
  type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }],
})
// Inside the sheets, only use touch gestures. scrollIntoView could move an
// overflow:hidden parent that a user cannot scroll.
async function measure(selector, text = '', outside = false) {
  return evaluate(`(() => {
    const el = [...document.querySelectorAll(${JSON.stringify(selector)})]
      .find(el => !${JSON.stringify(text)} || el.textContent.trim() === ${JSON.stringify(text)})
    if (!el) throw new Error('Missing target')
    if (${outside}) el.scrollIntoView({block:'center',behavior:'instant'})
    const r = el.getBoundingClientRect(), x = r.left + r.width/2, y = r.top + r.height/2
    // A list card can be taller than the viewport. Check its tap point only.
    const samples = el.matches('a') ? [y] : [r.top+1,y,r.bottom-1]
    const viewport = window.visualViewport
    const hit = samples.every(py => py >= viewport.offsetTop && py < viewport.offsetTop + viewport.height &&
      el.contains(document.elementFromPoint(x,py)))
    return {x,y,top:r.top,bottom:r.bottom,hit,disabled:!!el.disabled}
  })()`)
}
async function tap(point) {
  assert.ok(point.hit && !point.disabled, 'Cannot tap ' + JSON.stringify(point))
  await touch('touchStart', point.x, point.y)
  await touch('touchEnd')
  await sleep(100)
}
async function reveal(selector, text, panel) {
  let point = await measure(selector, text)
  for (let i = 0; !point.hit && i < 6; i++) {
    const x = panel.left + 14, y = Math.min(panel.bottom, panel.viewportHeight) - 24
    const dy = Math.min(100, (panel.bottom - panel.top) / 2)
    await touch('touchStart', x, y)
    for (let j = 1; j <= 6; j++) {
      await touch('touchMove', x, y - dy*j/6)
      await sleep(22)
    }
    await sleep(120)
    await touch('touchEnd')
    await sleep(120)
    const next = await measure(selector, text)
    if (next.y === point.y) break
    point = next
  }
  return point
}

// Keep the real VisualViewport object and its listeners. WebKit can pan it
// without changing either its height or the layout viewport after focus.
async function keyboard(event) {
  const metrics = await evaluate(`(() => {
    const v = visualViewport
    const event = '${event}'
    if (event === 'restore') {
      delete v.height
      delete v.offsetTop
    } else if (event === 'resize') {
      Object.defineProperty(v, 'height', { configurable: true, value: 340 })
    } else {
      Object.defineProperty(v, 'offsetTop', { configurable: true, value: 160 })
    }
    v.dispatchEvent(new Event(event === 'scroll' ? 'scroll' : 'resize'))
    return [innerWidth,innerHeight,v.height,v.offsetTop]
  })()`)
  assert.deepEqual(metrics, [375, 667, event === 'restore' ? 667 : 340, event === 'scroll' ? 160 : 0])
  await sleep(150)
}

async function keyboardCase({ dialog, label, sale, itemId, openSheet, result }) {
  const input = dialog + ' input', buttons = dialog + ' button'
  const value = sale ? '72.50' : '模拟键盘测试'
  const focus = async () => {
    await tap(await measure(input))
    await send('Input.insertText', { text: value })
    await wait(`document.activeElement === document.querySelector('${input}') && document.activeElement.value === '${value}'`)
  }
  try {
    await focus()
    for (const event of ['resize', 'scroll']) {
      await keyboard(event)
      const top = event === 'scroll' ? 160 : 0
      const panel = await panelBounds(dialog)
      const state = result[event] = { panel }
      if (sale) await reveal(buttons, label, panel)
      state.input = await measure(input)
      state.action = await measure(buttons, label)
      state.cancel = await measure(buttons, '取消')
      if (!sale) state.date = await measure(dialog + ' button[data-date-field]')
      await shot(result.name + '-' + event, {
        x: 0, y: await evaluate('scrollY + visualViewport.offsetTop'), width: 375, height: 340, scale: 1,
      })
      assert.ok(panel.top >= top && panel.bottom <= top + 340, 'Panel outside visual viewport on ' + event)
      for (const key of sale ? ['input','action','cancel'] : ['input','date','action','cancel']) {
        const p = state[key]
        assert.ok(p.hit && !p.disabled && p.top >= top && p.bottom <= top + 340, key + ' unreachable on ' + event)
      }
    }
    await tap(result.scroll.cancel)
    await wait(`!document.querySelector('${dialog}')`)
    assert.ok(await evaluate(`(async () => {
      const { db } = await import('/src/db/db.ts')
      return ${sale ? `(await db.items.get('${itemId}')).status === 'owned'`
        : `!(await db.items.toArray()).some(x => x.name === '${value}')`}
    })()`), 'Cancel wrote the draft')
    result.cancelled = true
    if (!sale) {
      await keyboard('restore')
      await openSheet()
      await focus()
      await keyboard('resize')
      await tap(await measure(dialog + ' button[data-date-field]'))
      const picker = 'dialog[aria-label="事件日期"]'
      await wait(`!!document.querySelector('${picker}')`)
      await keyboard('restore')
      await sleep(300)
      await tap(await measure(picker + ' button', '确定'))
      await wait(`!document.querySelector('${picker}')`)
      await tap(await measure(input))
      await keyboard('resize')
      await keyboard('scroll')
      await tap(await measure(buttons, label))
      await wait(`!document.querySelector('${dialog}') && document.querySelector('main').textContent.includes('${value}')`)
      result.savedAfterDatePicker = true
    }
  } finally {
    await keyboard('restore')
    result.restored = true
  }
}

function panelBounds(dialog) {
  return evaluate(`(() => {
    const h = document.querySelector('${dialog} h2')
    const r = (h.closest('.modal-sheet-panel') || h.parentElement).getBoundingClientRect()
    return {left:r.left, top:r.top, bottom:r.bottom, right:r.right, viewportHeight:visualViewport.offsetTop + visualViewport.height}
  })()`)
}

async function check(width, height, sale, result, withKeyboard) {
  const route = sale ? '/items' : '/calendar'
  const dialog = sale ? 'dialog[aria-label="处置物品"]' : 'dialog[aria-label="创建事件"]'
  const label = sale ? '确认处置' : '保存事件'
  const name = result.name
  await send('Emulation.setDeviceMetricsOverride', { width, height, mobile: true, deviceScaleFactor: 1 })
  await send('Page.navigate', { url: base + route })
  await wait(`location.pathname === '${route}' && !!document.querySelector('main')`)
  const itemId = sale && await evaluate(`(async () => {
    const { db } = await import('/src/db/db.ts')
    const { itemRepository } = await import('/src/db/repositories/itemRepository.ts')
    const cat = (await db.categories.toArray()).find(c => c.parentId && !c.deletedAt)
    return (await itemRepository.create({
      name:'横屏测试样品', categoryId:cat.id, iconAssetId:'preset-other', status:'owned',
      note:'', tagIds:[], purchaseDate:'2024-01-01', purchasePriceCents:19000,
      additionalCostCents:null, purchasePlatform:null, warrantyExpiresAt:null,
      disposedAt:null, disposalMethod:null, salePriceCents:null, disposalNote:null,
    })).id
  })()`)
  if (sale) {
    const link = `a[href="/items/${itemId}"]`
    await wait(`!!document.querySelector('${link}')`)
    await tap(await measure(link, '', true))
    await wait(`!!document.querySelector('.record-sell')`)
    await sleep(500)
  }
  async function openSheet() {
    await tap(await measure(sale ? '.record-sell' : 'main button', sale ? '变卖物品' : '＋ 创建事件', true))
    await wait(`!!document.querySelector('${dialog} input')`)
    await sleep(450)
  }
  await openSheet()
  if (withKeyboard) return keyboardCase({ dialog, label, sale, itemId, openSheet, result })
  const panel = result.panel = await panelBounds(dialog)
  result.title = await measure(dialog + ' h2')
  result.initialAction = await measure(dialog + ' button', label)
  await shot(name + '-open')
  if (sale) assert.ok((await measure(dialog + ' button[aria-pressed="true"]', '出售')).hit, 'Sale method clipped')
  if (width === 667 && height === 375) {
    const picker = sale ? '处置日期' : '事件日期'
    const nested = `dialog[aria-label="${picker}"]`
    await tap(await measure(dialog + ' button[data-date-field]'))
    await wait(`!!document.querySelector('${nested}')`)
    await sleep(350)
    await tap(await measure(nested + ' button', '确定'))
    await wait(`!document.querySelector('${nested}')`)
    result.datePickerReturned = true
    if (sale) {
      await tap(await reveal(dialog + ' button', '取消', panel))
      await wait(`!document.querySelector('${dialog}')`)
      assert.equal(await evaluate(`(async () => {
        const { db } = await import('/src/db/db.ts')
        return (await db.items.get('${itemId}')).status
      })()`), 'owned')
      result.cancelKeptOwned = true
      await openSheet()
    }
  }
  result.input = await reveal(dialog + ' input', '', panel)
  await tap(result.input)
  const value = sale ? '88.66' : '短屏测试' + width + '×' + height
  await send('Input.insertText', { text: value })
  await wait(`document.querySelector('${dialog} input').value === '${value}'`)
  result.action = await reveal(dialog + ' button', label, panel)
  await shot(name + '-action')
  assert.ok(panel.top >= 0 && panel.bottom <= height && panel.left >= 0 && panel.right <= width, 'Panel outside viewport')
  assert.ok(result.title.hit, 'Title clipped')
  if (sale) assert.ok((await measure(dialog + ' button', '取消')).hit, 'Cancel clipped')
  await tap(result.action)
  await wait(`!document.querySelector('${dialog}')`)
  await wait(`(async () => {
    const { db } = await import('/src/db/db.ts')
    return ${sale ? `(await db.items.get('${itemId}')).salePriceCents === 8866`
      : `(await db.items.toArray()).some(x => x.recordKind === 'calendarEvent' && x.name === '${value}')`}
  })()`)
}

try {
  const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true })
  const { targetId } = await send('Target.createTarget', { browserContextId, url: 'about:blank' })
  sessionId = (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId
  await send('Runtime.enable')
  await send('Fetch.enable')
  await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  if (process.argv.includes('--calendar')) {
    const { verifyCalendar } = await import('./calendar-cases.mjs')
    try {
      await verifyCalendar({ base, send, evaluate, wait, shot, measure, tap, touch, results })
    } catch (error) {
      await shot('calendar-failed')
      throw error
    } finally {
      await writeFile(out + '/calendar-results.json', JSON.stringify({ results, errors }, null, 2))
    }
  } else {
    for (const [width, height, withKeyboard] of [[667,375], [568,320], [375,667], [667,220], [375,667,true]]) {
      for (const sale of [true, false]) {
        const result = { name: (sale ? 'sale' : 'event') + '-' + width + 'x' + height + (withKeyboard ? '-keyboard' : '') }
        try { await check(width, height, sale, result, withKeyboard); result.pass = true }
        catch (e) { result.error = e.message; await shot(result.name + '-failed') }
        results.push(result)
        console.log(result.name, result.error ?? 'PASS')
        await writeFile(out + '/results.json', JSON.stringify({ results, errors }, null, 2))
      }
    }
  }
  assert.deepEqual(errors, [])
  assert.ok(results.every(r => r.pass), 'See ' + out + '/results.json')
} finally {
  ws.close()
}
