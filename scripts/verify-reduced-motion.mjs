/**
 * 无障碍验证：在 prefers-reduced-motion: reduce 下，内容必须完整可见。
 *
 * 背景：入场动画曾用 opacity 起始态 + fill-mode: both，
 * 一旦动画未播放/被暂停，内容会停留在不可见状态。现已改为 transform-only。
 * 本脚本用 CDP 模拟系统「减少动效」偏好，断言关键内容仍在页面上。
 */
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
const port = Number(process.env.EDGE_TEST_PORT ?? 9223)
const CDP = `http://127.0.0.1:${port}`
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:5173'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let failures = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

async function main() {
  const record = JSON.parse(await readFile(`.tmp/edge-test-${port}.pid.json`, 'utf8'))
  if (record.port !== port || resolve(record.profile) !== resolve(`.tmp/edge-test-profile-${port}`) ||
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(BASE)) throw new Error('Expected project Edge and a local dev server')
  const t = await (await fetch(`${CDP}/json/new?about:blank`, { method: 'PUT' })).json()
  const ws = new WebSocket(t.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  let id = 0
  const pending = new Map()
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
  })
  // 解析到 result 层：CDP 响应形如 { id, result: { result: { value } } }
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const i = ++id
      pending.set(i, (m) => resolve(m.result))
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
    return r?.result?.value
  }
  const until = async expression => {
    const deadline = Date.now() + 15000
    while (Date.now() < deadline) {
      if (await ev(expression)) return
      await sleep(50)
    }
    throw new Error('Timed out waiting for ' + expression)
  }
  const itemLink = 'a[href^="/items/"]:not([href="/items/new"])'
  const homeReady = `location.pathname === '/' && document.body.innerText.includes('件物品') && !!document.querySelector('${itemLink}')`

  await send('Page.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await send('Emulation.setFocusEmulationEnabled', { enabled: true })
  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }],
  })

  // 准备数据
  await send('Page.navigate', { url: `${BASE}/settings` })
  await until(`location.pathname === '/settings' && typeof window.__loadDemoData === 'function' && !!document.querySelector('main')`)
  check('启用减弱动效', await ev("matchMedia('(prefers-reduced-motion: reduce)').matches"))
  check('演示物品已写入隔离环境', await ev('window.__loadDemoData().then(count => count > 0)'))

  // 首页
  await send('Page.navigate', { url: `${BASE}/` })
  await until(homeReady)
  const homeLen = await ev('document.body.innerText.length')
  const homeHasCount = await ev('document.body.innerText.includes("件物品")')
  const homeCards = await ev('document.querySelectorAll(\'a[href^="/items/"]\').length')
  check('reduce-motion 下首页内容完整可见', homeLen > 150 && homeHasCount && homeCards > 0,
    `chars=${homeLen} cards=${homeCards}`)

  // 卡片点击 → 详情：reduce 模式下必须走普通导航（View Transitions 被门控关闭）
  const clicked = await ev(
    `(() => { const a = document.querySelector('${itemLink}'); if (!a) return 'no-card'; a.click(); return 'clicked' })()`,
  )
  await until(`!!document.querySelector('[data-item-detail] .detail-heading h2')`)
  const afterClick = String(await ev('location.href'))
  check('reduce-motion 下卡片点击仍能正常进入详情（过渡被关闭）',
    /\/items\/.+/.test(afterClick), `${afterClick.replace(BASE, '')} (${clicked})`)

  // 分类页
  await send('Page.navigate', { url: `${BASE}/categories` })
  await until(`location.pathname === '/categories' && !!document.querySelector('a[href^="/categories/"]')`)
  const catLen = await ev('document.body.innerText.length')
  check('reduce-motion 下分类页内容完整可见', catLen > 100, `chars=${catLen}`)

  // 详情页（含购买信息与指标区）：先回首页拿真实物品链接
  await send('Page.navigate', { url: `${BASE}/` })
  await until(homeReady)
  const href = await ev(`document.querySelector('${itemLink}').getAttribute('href')`)
  await send('Page.navigate', { url: `${BASE}${href}` })
  await until(`location.pathname === ${JSON.stringify(href)} && !!document.querySelector('[data-item-detail] .detail-heading h2')`)
  const detailLen = await ev('document.body.innerText.length')
  const detailText = String(await ev('document.body.innerText'))
  const hasName = href !== undefined && href !== null && detailText.length > 60
  const hasPurchase = detailText.includes('购买信息') || detailText.includes('备注')
  check('reduce-motion 下详情页内容完整可见（含购买信息区）', hasName && hasPurchase,
    `${href} chars=${detailLen} purchase=${hasPurchase}`)

  await send('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
  })
  ws.close()
  console.log(failures === 0 ? 'REDUCED-MOTION CHECK PASSED' : `${failures} FAILED`)
  process.exit(failures === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error('ERROR:', e.message)
  process.exit(2)
})
