/**
 * Phase 2B 全流程浏览器验证（开发工具，不参与应用构建）
 *
 * 在真实无头浏览器里执行 PRD 要求的完整流程：
 *   1. 空数据库首次启动（Empty State）
 *   2. 新增 AirPods Pro 2（音频设备 + #Apple #常用）
 *   3. 刷新后仍存在
 *   4. 编辑：加 #白色 + 备注
 *   5. 搜索 apple 能找到
 *   6. 分类「数码与电子」里能看到
 *   7. 删除后从首页/分类/搜索全部消失
 *   8. 再刷新删除状态保持
 *
 * 前提：vite dev server 在 5173；项目隔离 Edge 在 9222（每次新建临时上下文）。
 */
import { mkdir, writeFile } from 'node:fs/promises'
import { verifiedCdp } from './test-edge.mjs'

const CDP = process.env.VERIFY_CDP ?? 'http://127.0.0.1:' + (process.env.EDGE_TEST_PORT ?? '9222')
const BASE = process.env.DEV_BASE ?? 'http://127.0.0.1:5173'
const OUT = process.env.VERIFY_OUTPUT ?? '.tmp/browser-verification'
let browserWs

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let failures = 0
const results = []
function check(name, ok, detail = '') {
  results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`)
  if (!ok) failures++
}

class Session {
  constructor(ws) {
    this.ws = ws
    this.id = 0
    this.pending = new Map()
    ws.addEventListener('message', (e) => {
      const msg = JSON.parse(e.data)
      if (msg.id && this.pending.has(msg.id)) {
        this.pending.get(msg.id)(msg)
        this.pending.delete(msg.id)
      }
    })
  }
  send(method, params = {}) {
    const id = ++this.id
    return new Promise((resolve) => {
      this.pending.set(id, resolve)
      this.ws.send(JSON.stringify({ id, method, params }))
    }).then((m) => {
      if (m.error) throw new Error(`${method}: ${JSON.stringify(m.error)}`)
      return m.result
    })
  }
  async ev(expression) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    return r.result?.value
  }
  async shot(name) {
    const s = await this.send('Page.captureScreenshot', { format: 'png' })
    await writeFile(`${OUT}/${name}.png`, Buffer.from(s.data, 'base64'))
  }
  async nav(url, waitText = null) {
    await this.send('Page.navigate', { url })
    for (let i = 0; i < 25; i++) {
      await sleep(300)
      const len = await this.ev('document.body.innerText.length')
      if (len > 30 && (!waitText || (await this.ev(`document.body.innerText.includes(${JSON.stringify(waitText)})`)))) return
    }
  }
  async reload(waitText = null) {
    await this.send('Page.reload')
    await sleep(800)
    for (let i = 0; i < 25; i++) {
      await sleep(300)
      const len = await this.ev('document.body.innerText.length')
      if (len > 30 && (!waitText || (await this.ev(`document.body.innerText.includes(${JSON.stringify(waitText)})`)))) return
    }
  }
  async clickText(selector, text) {
    return this.ev(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = els.find(e => e.textContent.replace(/\\s+/g, '').includes(${JSON.stringify(text.replace(/\s+/g, ''))}));
      if (!el) return 'not-found';
      el.click();
      return 'clicked';
    })()`)
  }
  async focusByPlaceholder(ph) {
    return this.ev(`(() => {
      const el = [...document.querySelectorAll('input,textarea')].find(i => (i.placeholder || '').includes(${JSON.stringify(ph)}));
      if (!el) return 'not-found';
      el.focus();
      return 'ok';
    })()`)
  }
  async type(text) {
    await this.send('Input.insertText', { text })
  }
  has(text) {
    return this.ev(`document.body.innerText.includes(${JSON.stringify(text)})`)
  }
}

async function run() {
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(BASE)) throw new Error('Expected a local DEV_BASE')
  await mkdir(OUT, { recursive: true })
  const version = await verifiedCdp(CDP)
  browserWs = new WebSocket(version.webSocketDebuggerUrl)
  await new Promise((resolve) => browserWs.addEventListener('open', resolve, { once: true }))
  const browser = new Session(browserWs)
  // 每次验证使用临时上下文，不清理既有 IndexedDB 或同步队列。
  const { browserContextId } = await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', browserContextId })
  const response = await fetch(`${CDP}/json/list`, { redirect: 'error', signal: AbortSignal.timeout(3000) })
  if (!response.ok) throw new Error('CDP HTTP ' + response.status)
  const target = (await response.json()).find((entry) => entry.id === targetId)
  if (!target) throw new Error('Isolated verification target was not created.')
  if (new URL(target.webSocketDebuggerUrl).origin !== new URL(version.webSocketDebuggerUrl).origin) {
    throw new Error('Unexpected page CDP endpoint')
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  const s = new Session(ws)

  await s.send('Page.enable')
  await s.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true })
  await s.send('Emulation.setFocusEmulationEnabled', { enabled: true })

  /* ---- 1. 空数据库首次启动 ---- */
  await s.nav(`${BASE}/`, '概览')
  const emptyState = await s.has('还没有物品')
  const emptyCount = await s.has('0 件物品')
  const reachableAdd = await s.ev(`(() => {
    const add = document.querySelector('main a[href="/items/new"]')
    if (!add || document.querySelector('[data-item-card]')) return false
    const r = add.getBoundingClientRect()
    return r.height >= 44 && r.top >= 0 && r.bottom <= innerHeight &&
      add.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })()`)
  check('1. 空库只显示一次空状态，无物品卡，首屏可点击新增', emptyState && !emptyCount && reachableAdd)
  await s.shot('01-empty-home')

  /* 用户可见的四个主导航入口，依次确认名称、顺序和页面内容。 */
  const expectedTabs = [
    { label: '概览', path: '/', content: '还没有物品' },
    { label: '列表', path: '/items', content: '物品管理' },
    { label: '分类', path: '/categories', content: '数码与电子' },
    { label: '搜索', path: '/search', content: '新增后，就能按名称或位置查找' },
  ]
  const tabSelector = 'nav[aria-label="主导航"] .nav-links a'
  const tabLabels = await s.ev(`Array.from(document.querySelectorAll(${JSON.stringify(tabSelector)}), a => a.textContent.trim())`)
  check('1b. 底栏依次为概览、列表、分类、搜索', JSON.stringify(tabLabels) === JSON.stringify(expectedTabs.map(tab => tab.label)), tabLabels.join('、'))
  for (const { label, path, content } of expectedTabs) {
    const clicked = await s.clickText(tabSelector, label)
    const pageReady = `location.pathname === ${JSON.stringify(path)}
      && document.querySelector('nav .nav-links a[aria-current="page"]')?.textContent.trim() === ${JSON.stringify(label)}
      && document.querySelector('main')?.innerText.includes(${JSON.stringify(content)})`
    for (let attempt = 0; attempt < 20 && !await s.ev(pageReady); attempt++) await sleep(100)
    check(`1c. 点击「${label}」打开对应页面`, clicked === 'clicked' && await s.ev(pageReady))
    if (path === '/search') {
      check('1d. 空库搜索可浏览分类，未进入编辑', await s.ev(`!!document.querySelector('main a[href="/categories"]')
        && !!document.querySelector('.search-control[data-focused=false] input[type=search]')
        && !document.activeElement.matches('input') && document.querySelector('.search-cancel').inert`))
    }
  }

  /* ---- 2. 新增 AirPods Pro 2 ---- */
  await s.nav(`${BASE}/items/new`, '新增物品')
  await s.ev(`document.querySelector('button[aria-label="更换物品图标"]').click()`)
  await s.clickText('button', '图标库')
  await sleep(300)
  await s.clickText('[role="dialog"] button', '数码')
  await sleep(200)
  await s.clickText('[role="dialog"] button', '无线耳机')
  for (let i = 0; i < 15 && await s.ev(`!!document.querySelector('[data-sheet="picker"]')`); i++) await sleep(100)
  await s.ev(`document.querySelector('input[aria-label="物品名称"]').focus()`)
  await s.type('AirPods Pro 2')
  await s.ev(`document.querySelector('button[aria-label="选择分类"]').click()`)
  await s.clickText('button', '数码与电子')
  await sleep(200)
  await s.clickText('button', '音频设备')
  await s.ev(`document.querySelector('dialog[aria-label="分类"] header button').click()`)
  await sleep(400)
  await s.clickText('button', '请选择标签')
  // 新建标签 #Apple #常用（空库中没有现成标签）
  await s.focusByPlaceholder('新建标签')
  await s.type('Apple')
  await s.ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '添加')?.click()`)
  await sleep(300)
  await s.focusByPlaceholder('新建标签')
  await s.type('常用')
  await s.ev(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '添加')?.click()`)
  await sleep(300)
  await s.clickText('header button', '保存')
  await sleep(1200)
  const onList = await s.ev("location.pathname === '/items'")
  check('2. 保存后回到列表并出现新物品', onList && await s.has('AirPods Pro 2'))
  await s.shot('02-created-list')
  await s.clickText('a[href^="/items/"]', 'AirPods Pro 2')
  await sleep(700)
  const itemUrl = await s.ev('location.origin + location.pathname')
  check('2b. 点选新物品打开详情', /\/items\/[^/]+$/.test(itemUrl) && await s.has('物品详情'))

  /* ---- 3. 刷新后仍存在 ---- */
  await s.reload('AirPods Pro 2')
  check('3. 刷新后物品仍存在（详情页）', await s.has('AirPods Pro 2'))
  await s.nav(`${BASE}/`, '1 件物品')
  check('3b. 首页显示真实数量（1 件物品）与卡片', (await s.has('1 件物品')) && (await s.has('AirPods Pro 2')))
  check('3c. 概览没有容器入口', !await s.ev(`!!document.querySelector('main a[href^="/containers"]') || document.querySelector('main').innerText.includes('容器')`))
  await s.shot('03-home-after-create')

  /* ---- 4. 编辑：加 #白色 + 备注 ---- */
  await s.nav(`${itemUrl}/edit`, '编辑物品')
  await sleep(500)
  await s.focusByPlaceholder('新建标签')
  await s.type('白色')
  await s.ev(`[...document.querySelectorAll('[data-record-section="tags"] button')].find(b => b.textContent.trim() === '添加')?.click()`)
  for (let retry = 0; retry < 30 && !await s.has('白色'); retry++) await sleep(100)
  await sleep(300)
  await s.focusByPlaceholder('可选')
  await s.type('通勤降噪用')
  await s.ev(`document.querySelector('button[aria-label="保存"]').click()`)
  await sleep(1200)
  const edited = (await s.has('白色')) && (await s.has('通勤降噪用'))
  check('4. 编辑后详情页显示 #白色 与备注', edited)
  await s.shot('04-edited-detail')

  /* ---- 5. 搜索 apple ---- */
  await s.nav(`${BASE}/search`)
  await sleep(500)
  check('5a. 有物品时先浏览常用标签与最近添加', await s.ev(`!!document.querySelector('[aria-label=常用标签] button')
    && document.querySelector('[aria-label=最近添加]')?.innerText.includes('AirPods Pro 2')
    && !document.activeElement.matches('input')`))
  await s.ev(`(() => { const el = document.querySelector('input[type="search"]'); if (el) el.focus(); return !!el })()`)
  await s.type('apple')
  await sleep(700)
  const found = await s.has('AirPods Pro 2') && await s.ev(`document.querySelector('main a[href^="/items/"]')?.innerText.includes('标签 #Apple')`)
  check('5. 搜索 apple 能找到该物品（经标签命中）', found)
  await s.shot('05-search-apple')

  /* ---- 6. 分类「数码与电子」里能看到 ---- */
  await s.nav(`${BASE}/categories`, '分类')
  const parentLink = await s.clickText('main section > div:first-child > a', '数码与电子')
  check('6a. 点击大类名称直达该分类', parentLink === 'clicked')
  await sleep(800)
  const inCategory = await s.has('AirPods Pro 2')
  check('6. 分类详情页显示该物品', inCategory)
  await s.shot('06-category-digital')

  /* ---- 7. 删除：确认后从首页/分类/搜索全部消失 ---- */
  await s.nav(itemUrl, '删除物品')
  await s.clickText('button', '删除物品')
  await sleep(400)
  await s.shot('07-delete-confirm')
  await s.clickText('dialog[open][aria-label="删除此物品？"] button', '删除')
  await sleep(1000)
  await s.nav(`${BASE}/`, '概览')
  const goneHome = !(await s.has('AirPods Pro 2'))
  await s.nav(`${BASE}/categories`)
  const goneCategory = !(await s.has('AirPods Pro 2'))
  await s.nav(`${BASE}/search`)
  await sleep(400)
  await s.ev(`(() => { const el = document.querySelector('input[type="search"]'); if (el) el.focus(); return !!el })()`)
  await s.type('apple')
  await sleep(700)
  const goneSearch = await s.has('没有找到')
  check('7. 删除后从首页 / 分类 / 搜索全部消失', goneHome && goneCategory && goneSearch,
    `home=${goneHome} cat=${goneCategory} search=${goneSearch}`)
  await s.shot('08-after-delete-home')

  /* ---- 8. 刷新后删除状态保持 ---- */
  await s.nav(`${BASE}/`, '概览')
  await s.reload('概览')
  check('8. 刷新后删除状态保持（回到 Empty State）', await s.has('还没有物品'))

  /* 日历事件刷新后可用，也不会增加物品数量。 */
  await s.ev(`document.querySelector('main a[aria-label="查看日历"]').click()`)
  for (let i = 0; i < 20 && !(await s.has('创建事件')); i++) await sleep(100)
  check('8b. 空库也能从概览打开日历', await s.ev(`location.pathname === '/calendar'`) && await s.has('创建事件'))
  await s.clickText('button', '创建事件')
  await s.focusByPlaceholder('事件名称')
  await s.type('更换滤芯')
  await s.clickText('dialog button', '保存事件')
  await sleep(450)
  await s.reload('更换滤芯')
  await s.clickText('button', '时间线')
  check('9. 新事件在日历与月时间线均可见', await s.has('更换滤芯'))
  await s.clickText(tabSelector, '概览')
  await sleep(400)
  check('10. 独立日历事件不会算作物品', await s.has('还没有物品'))

  console.log(results.join('\n'))
  console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`)
  ws.close()
  browserWs.close()
  process.exit(failures === 0 ? 0 : 1)
}

run().catch((e) => {
  console.error('VERIFY SCRIPT ERROR:', e.message)
  browserWs?.close()
  process.exit(2)
})
